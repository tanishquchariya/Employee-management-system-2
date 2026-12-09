import React, { useState, useMemo, useCallback } from 'react';
import {
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  Search,
  Filter,
  Columns,
  Download,
  X,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  Inbox,
  SlidersHorizontal,
} from 'lucide-react';
import { Button, type ButtonProps } from './Button';
import { Badge } from './Badge';
import { Skeleton } from './Skeleton';
import { EmptyState } from './EmptyState';
import { cn } from '../../lib/utils';
import { exportToExcel, exportToPDF } from '../../utils/exportUtils';
import { useEscapeKey } from '../hooks/useEscapeKey';

/** What a cell renderer receives. `value` is the column's accessor result. */
export interface CellInfo<T, V = unknown> {
  row: T;
  value: V;
  index: number;
}

/** A filter dropdown option. Compared with the row value as a string. */
export interface ColumnFilterOption {
  label: string;
  value: string | number | boolean;
}

interface ColumnBase<T> {
  /** Unique column identifier */
  id: string;
  /** Header label or render function */
  header: React.ReactNode | ((props: { column: ColumnDef<T>; data: T[] }) => React.ReactNode);
  /** Is column sortable? Default: true */
  sortable?: boolean;
  /** Custom sort comparator */
  sortFn?: (a: T, b: T, dir: 'asc' | 'desc') => number;
  /** Is column filterable? Default: false */
  filterable?: boolean;
  /** Filter control type */
  filterType?: 'text' | 'select' | 'boolean';
  /** Select options for filterType: 'select' */
  filterOptions?: ColumnFilterOption[];
  /** Custom filter predicate. The filter controls always yield a string. */
  filterFn?: (row: T, filterValue: string) => boolean;
  /** Visibility state. Default: true */
  defaultVisible?: boolean;
  /** Can user hide/show column? Default: true */
  hideable?: boolean;
  /** Text alignment */
  align?: 'left' | 'center' | 'right';
  /** Explicit width CSS class or style */
  width?: string;
  /** Minimum width */
  minWidth?: string;
}

/**
 * A column read straight off a row property: `cell` gets that property's type.
 * One union member per key, so `accessorKey: 'joinDate'` types `value` as
 * `T['joinDate']`.
 */
type KeyedColumn<T> = {
  [K in keyof T & string]: ColumnBase<T> & {
    /** Property key on row object */
    accessorKey: K;
    accessorFn?: undefined;
    /** Custom cell render function */
    cell?: (info: CellInfo<T, T[K]>) => React.ReactNode;
  };
}[keyof T & string];

/** A column computed from the row, or with no value at all (e.g. actions). */
interface DerivedColumn<T> extends ColumnBase<T> {
  accessorKey?: undefined;
  /** Function to extract cell value */
  accessorFn?: (row: T) => unknown;
  /** Custom cell render function */
  cell?: (info: CellInfo<T>) => React.ReactNode;
}

export type ColumnDef<T> = KeyedColumn<T> | DerivedColumn<T>;

/* Every member's `cell` accepts the value its own accessor produces; the table
 * only ever passes it that value, so it can call any of them through this. */
type AnyCellRenderer<T> = (info: CellInfo<T>) => React.ReactNode;

export interface BulkAction<T> {
  id: string;
  label: string;
  icon?: React.ReactNode;
  variant?: 'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'danger' | 'success';
  onClick: (selectedRows: T[], selectedIds: (string | number)[]) => void;
}

/*
 * Bulk actions name two variants Button does not have. 'danger' is its
 * 'destructive'; 'success' has no Button counterpart, and passing it through
 * (as the previous `as any` did) rendered the button with no variant styling
 * at all, so it falls back to 'default'.
 */
function bulkButtonVariant(variant: BulkAction<unknown>['variant']): ButtonProps['variant'] {
  if (variant === 'danger') return 'destructive';
  if (variant === 'success') return 'default';
  return variant || 'outline';
}

export interface EnterpriseDataTableProps<T> {
  /** Array of row data */
  data: T[];
  /** Column definitions */
  columns: ColumnDef<T>[];
  /** Unique ID resolver for each row. Defaults to row.id || index */
  getRowId?: (row: T, index: number) => string | number;
  
  /** Table Title displayed in header toolbar */
  title?: string;
  /** Table Subtitle / Description */
  description?: string;
  
  /** Enable Global Search bar. Default: true */
  searchable?: boolean;
  /** Global Search placeholder */
  searchPlaceholder?: string;
  /** Fields to include in global search. Default: all accessor keys */
  searchFields?: (keyof T | string)[];
  /**
   * CONTROLLED SEARCH, for tables whose data is a server-filtered subset.
   * Supplying `onSearchChange` hands the query to the caller (which re-queries)
   * and skips in-memory search, as `onSortChange` does for sorting.
   */
  searchValue?: string;
  onSearchChange?: (query: string) => void;
  
  /** Enable Row Selection. Default: false */
  selectable?: boolean;
  /** Currently selected row IDs (controlled) */
  selectedRowIds?: (string | number)[];
  /** Selection change handler */
  onSelectionChange?: (selectedIds: (string | number)[], selectedRows: T[]) => void;
  /** Custom bulk action buttons */
  bulkActions?: BulkAction<T>[];
  
  /**
   * CONTROLLED SORT, for tables whose data is a single server page.
   *
   * ─────────────────────────────────────────────────────────────────────────
   * WHY THIS EXISTS.
   *
   * This table sorts the `data` array it is handed. That is correct when it
   * holds the whole set, and a lie when it holds one page: the employee
   * directory passes ten server-selected rows with `paginated={false}` and
   * declared seven columns `sortable`, so clicking a header reordered ten rows
   * while appearing to sort a directory of forty-five.
   *
   * Supplying `onSortChange` hands sorting to the caller: internal sorting is
   * skipped, the header reflects `sortState`, and a click reports upward so the
   * caller can re-query. Omitting it leaves every existing consumer exactly as
   * it was.
   * ─────────────────────────────────────────────────────────────────────────
   */
  sortState?: { columnId: string; direction: 'asc' | 'desc' } | null;
  onSortChange?: (next: { columnId: string; direction: 'asc' | 'desc' } | null) => void;

  /** Enable Pagination. Default: true */
  paginated?: boolean;
  /** Initial page size. Default: 10 */
  defaultPageSize?: number;
  /** Page size options. Default: [5, 10, 25, 50, 100] */
  pageSizeOptions?: number[];
  
  /** Sticky Header. Default: true */
  stickyHeader?: boolean;
  /** Enable Export (CSV/Excel, PDF). Default: true */
  exportable?: boolean;
  /** Export filename prefix */
  exportFileName?: string;
  /** Custom title for exported PDF report */
  exportTitle?: string;
  
  /** Loading state */
  loading?: boolean;
  /**
   * The data could not be loaded. Shown in place of the rows, so a failure
   * never reads as "No records available". Optional; omit to keep the old behaviour.
   */
  error?: string | null;
  /** Retry handler offered with `error`. */
  onRetry?: () => void;
  /** Skeleton row count when loading */
  skeletonRows?: number;
  
  /** Custom Empty state configuration */
  emptyState?: {
    icon?: React.ComponentType<{ className?: string }>;
    title?: string;
    description?: string;
    actionLabel?: string;
    onAction?: () => void;
  };
  
  /** Row click callback */
  onRowClick?: (row: T, index: number) => void;
  /** Enable Virtualization for large datasets. Default: false (auto if > 100 rows without pagination) */
  virtualized?: boolean;
  /** Height per row in pixels for virtualized window calculation */
  virtualRowHeight?: number;
  /** Max height for table scroll container when virtualized */
  maxHeight?: string | number;
  /** Custom row CSS class resolver */
  rowClassName?: (row: T, index: number) => string;
  /** Actions header toolbar extra content */
  headerActions?: React.ReactNode;
  /** Additional container CSS classes */
  className?: string;
  /** Density option: 'compact' | 'comfortable' | 'spacious' */
  density?: 'compact' | 'comfortable' | 'spacious';
}

export function EnterpriseDataTable<T extends object>({
  data = [],
  columns: initialColumns,
  getRowId,
  title,
  description,
  searchable = true,
  searchPlaceholder = 'Search records...',
  searchFields,
  searchValue,
  onSearchChange,
  selectable = false,
  selectedRowIds: controlledSelectedIds,
  onSelectionChange,
  bulkActions = [],
  paginated = true,
  defaultPageSize = 10,
  pageSizeOptions = [5, 10, 25, 50, 100],
  stickyHeader = true,
  exportable = true,
  exportFileName = 'data_export',
  exportTitle = 'Enterprise Audit Report',
  loading = false,
  error = null,
  onRetry,
  skeletonRows = 5,
  emptyState,
  virtualized = false,
  virtualRowHeight,
  maxHeight = '520px',
  onRowClick,
  rowClassName,
  headerActions,
  className,
  density: initialDensity = 'comfortable',
  sortState,
  onSortChange,
}: EnterpriseDataTableProps<T>) {
  // State
  const [internalSearch, setInternalSearch] = useState('');
  const isSearchControlled = typeof onSearchChange === 'function';
  const globalSearch = isSearchControlled ? searchValue ?? '' : internalSearch;
  const setGlobalSearch = (q: string) => (isSearchControlled ? onSearchChange!(q) : setInternalSearch(q));
  const [internalSortConfig, setInternalSortConfig] = useState<{ columnId: string; direction: 'asc' | 'desc' } | null>(null);
  /* Controlled when the caller sorts server-side; internal otherwise. */
  const isSortControlled = typeof onSortChange === 'function';
  const sortConfig = isSortControlled ? sortState ?? null : internalSortConfig;
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const defaultVisibleIds = () =>
    new Set(initialColumns.filter((col) => col.defaultVisible !== false).map((col) => col.id));
  const [visibleColumnIds, setVisibleColumnIds] = useState<Set<string>>(defaultVisibleIds);
  /* A different column set (e.g. switching report domain) starts from its own
   * defaults; keeping the old set showed only the ids the two had in common. */
  const columnsKey = initialColumns.map((col) => col.id).join('|');
  const [visibleColumnsFor, setVisibleColumnsFor] = useState(columnsKey);
  if (visibleColumnsFor !== columnsKey) {
    setVisibleColumnsFor(columnsKey);
    setVisibleColumnIds(defaultVisibleIds());
  }
  
  const [internalSelectedIds, setInternalSelectedIds] = useState<(string | number)[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [density, setDensity] = useState<'compact' | 'comfortable' | 'spacious'>(initialDensity);
  
  // Virtual Scroll State
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [containerHeight, setContainerHeight] = useState(480);

  // Auto detect row height if not provided
  const computedRowHeight = virtualRowHeight || (density === 'compact' ? 36 : density === 'spacious' ? 56 : 44);

  const handleContainerScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  React.useEffect(() => {
    if (containerRef.current) {
      setContainerHeight(containerRef.current.clientHeight || 480);
    }
  }, []);
  
  // Menus / Popovers state
  const [showColumnToggle, setShowColumnToggle] = useState(false);
  const [showFilterDrawer, setShowFilterDrawer] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  useEscapeKey(showColumnToggle || showFilterDrawer || showExportMenu, () => {
    setShowColumnToggle(false);
    setShowFilterDrawer(false);
    setShowExportMenu(false);
  });
  const filterIdPrefix = React.useId();

  // Controlled vs Uncontrolled Selection
  const isSelectedControlled = controlledSelectedIds !== undefined;
  const selectedIds = isSelectedControlled ? controlledSelectedIds : internalSelectedIds;

  // Resolve ID for a given row
  const resolveRowId = useCallback((row: T, index: number): string | number => {
    if (getRowId) return getRowId(row, index);
    const ids = row as { id?: string | number | null; _id?: string | number | null };
    if (row && (ids.id !== undefined && ids.id !== null)) return ids.id;
    if (row && (ids._id !== undefined && ids._id !== null)) return ids._id;
    return index;
  }, [getRowId]);

  /*
   * One id per row, keyed on its position in `data`, used everywhere: the
   * per-page select-all, selectedRows and rendering used to pass three
   * different indices (page, data, window), so id-less rows selected the
   * wrong records across pages.
   */
  const rowIds = useMemo(() => {
    const map = new Map<T, string | number>();
    data.forEach((row, i) => map.set(row, resolveRowId(row, i)));
    return map;
  }, [data, resolveRowId]);
  const idOf = useCallback(
    (row: T): string | number => rowIds.get(row) ?? resolveRowId(row, data.indexOf(row)),
    [rowIds, resolveRowId, data]
  );

  // Selection is cleared when the set of rows changes (a refetch of the same
  // rows keeps it).
  const rowIdsKey = useMemo(() => Array.from(rowIds.values()).join('\u0001'), [rowIds]);
  const [prevRowIdsKey, setPrevRowIdsKey] = useState(rowIdsKey);
  if (rowIdsKey !== prevRowIdsKey) {
    setPrevRowIdsKey(rowIdsKey);
    if (!isSelectedControlled && internalSelectedIds.length) setInternalSelectedIds([]);
  }
  const onSelectionChangeRef = React.useRef(onSelectionChange);
  React.useLayoutEffect(() => {
    onSelectionChangeRef.current = onSelectionChange;
  });
  const isFirstIdsKey = React.useRef(true);
  React.useEffect(() => {
    if (isFirstIdsKey.current) {
      isFirstIdsKey.current = false;
      return;
    }
    if (isSelectedControlled) onSelectionChangeRef.current?.([], []);
  }, [rowIdsKey, isSelectedControlled]);

  // Helper to extract nested values
  const getCellValue = useCallback((row: T, col: ColumnDef<T>): unknown => {
    if (col.accessorFn) return col.accessorFn(row);
    if (col.accessorKey) {
      return row[col.accessorKey];
    }
    return '';
  }, []);

  // 1. Filtering & Global Search
  const filteredData = useMemo(() => {
    return data.filter((row) => {
      // Global Search Filter (the caller filters when search is controlled)
      if (!isSearchControlled && globalSearch.trim() !== '') {
        const query = globalSearch.toLowerCase().trim();
        const searchMatches = initialColumns.some((col) => {
          if (searchFields && searchFields.length > 0 && col.accessorKey) {
            if (!searchFields.includes(col.accessorKey)) return false;
          }
          const val = getCellValue(row, col);
          if (val === null || val === undefined) return false;
          return String(val).toLowerCase().includes(query);
        });
        if (!searchMatches) return false;
      }

      // Column Specific Filters
      for (const [colId, filterVal] of Object.entries(columnFilters)) {
        if (filterVal === undefined || filterVal === null || filterVal === '') continue;
        const col = initialColumns.find((c) => c.id === colId);
        if (!col) continue;

        if (col.filterFn) {
          if (!col.filterFn(row, filterVal)) return false;
        } else {
          const val = getCellValue(row, col);
          if (col.filterType === 'select' || col.filterType === 'boolean') {
            if (String(val) !== String(filterVal)) return false;
          } else {
            if (!String(val ?? '').toLowerCase().includes(String(filterVal).toLowerCase())) return false;
          }
        }
      }

      return true;
    });
  }, [data, globalSearch, isSearchControlled, columnFilters, initialColumns, searchFields, getCellValue]);

  // 2. Sorting
  const sortedData = useMemo(() => {
    /*
     * When the caller sorts, this must not sort again. Re-sorting the page in
     * memory on top of a server-ordered result is how ten rows get reordered
     * under a header that claims to have sorted the whole directory.
     */
    if (isSortControlled) return filteredData;
    if (!sortConfig) return filteredData;
    const col = initialColumns.find((c) => c.id === sortConfig.columnId);
    if (!col) return filteredData;

    return [...filteredData].sort((a, b) => {
      if (col.sortFn) {
        return col.sortFn(a, b, sortConfig.direction);
      }
      const valA = getCellValue(a, col);
      const valB = getCellValue(b, col);

      if (valA === valB) return 0;
      if (valA === null || valA === undefined) return 1;
      if (valB === null || valB === undefined) return -1;

      let comparison = 0;
      if (typeof valA === 'number' && typeof valB === 'number') {
        comparison = valA - valB;
      } else if (valA instanceof Date && valB instanceof Date) {
        comparison = valA.getTime() - valB.getTime();
      } else {
        comparison = String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
      }

      return sortConfig.direction === 'asc' ? comparison : -comparison;
    });
  }, [filteredData, sortConfig, initialColumns, getCellValue, isSortControlled]);

  // 3. Pagination
  const totalPages = Math.ceil(sortedData.length / pageSize) || 1;
  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  const paginatedData = useMemo(() => {
    if (!paginated) return sortedData;
    const startIndex = (safePage - 1) * pageSize;
    return sortedData.slice(startIndex, startIndex + pageSize);
  }, [sortedData, paginated, safePage, pageSize]);

  // Reset pagination on search / filter / page size changes during render
  const [prevFilterKey, setPrevFilterKey] = useState('');
  const currentFilterKey = `${globalSearch}_${JSON.stringify(columnFilters)}_${pageSize}`;
  if (currentFilterKey !== prevFilterKey) {
    setPrevFilterKey(currentFilterKey);
    if (currentPage !== 1) {
      setCurrentPage(1);
    }
  }

  // Handle Sort Toggle
  const handleSort = (columnId: string) => {
    const col = initialColumns.find((c) => c.id === columnId);
    if (col && col.sortable === false) return;

    const advance = (prev: { columnId: string; direction: 'asc' | 'desc' } | null) => {
      if (prev?.columnId === columnId) {
        if (prev.direction === 'asc') return { columnId, direction: 'desc' as const };
        return null; // toggle off
      }
      return { columnId, direction: 'asc' as const };
    };

    if (isSortControlled) {
      onSortChange!(advance(sortConfig));
      return;
    }
    setInternalSortConfig(advance);
  };

  // Selection Logic
  const handleSelectAllOnPage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const isChecked = e.target.checked;
    const currentPageIds = paginatedData.map((row) => idOf(row));

    let updatedIds: (string | number)[];
    if (isChecked) {
      const set = new Set([...selectedIds, ...currentPageIds]);
      updatedIds = Array.from(set);
    } else {
      updatedIds = selectedIds.filter((id) => !currentPageIds.includes(id));
    }

    if (!isSelectedControlled) setInternalSelectedIds(updatedIds);
    if (onSelectionChange) {
      const selectedRows = data.filter((row) => updatedIds.includes(idOf(row)));
      onSelectionChange(updatedIds, selectedRows);
    }
  };

  const handleSelectRow = (row: T, e: React.SyntheticEvent) => {
    e.stopPropagation();
    const id = idOf(row);
    let updatedIds: (string | number)[];

    if (selectedIds.includes(id)) {
      updatedIds = selectedIds.filter((item) => item !== id);
    } else {
      updatedIds = [...selectedIds, id];
    }

    if (!isSelectedControlled) setInternalSelectedIds(updatedIds);
    if (onSelectionChange) {
      const selectedRows = data.filter((r) => updatedIds.includes(idOf(r)));
      onSelectionChange(updatedIds, selectedRows);
    }
  };

  const isAllPageSelected =
    paginatedData.length > 0 &&
    paginatedData.every((row) => selectedIds.includes(idOf(row)));

  const isSomePageSelected =
    !isAllPageSelected &&
    paginatedData.some((row) => selectedIds.includes(idOf(row)));

  // Selected rows objects
  const selectedRows = useMemo(() => {
    return data.filter((row) => selectedIds.includes(idOf(row)));
  }, [data, selectedIds, idOf]);

  // Visible Columns
  const visibleColumns = useMemo(() => {
    return initialColumns.filter((col) => visibleColumnIds.has(col.id));
  }, [initialColumns, visibleColumnIds]);

  // Virtual Window Calculation
  const isVirtualActive = virtualized || (!paginated && sortedData.length > 80);
  const totalRowsToRender = paginatedData.length;
  
  const bufferCount = 5;
  const startIndex = isVirtualActive
    ? Math.max(0, Math.floor(scrollTop / computedRowHeight) - bufferCount)
    : 0;
  const endIndex = isVirtualActive
    ? Math.min(totalRowsToRender, Math.ceil((scrollTop + containerHeight) / computedRowHeight) + bufferCount)
    : totalRowsToRender;

  const topPadding = isVirtualActive ? startIndex * computedRowHeight : 0;
  const bottomPadding = isVirtualActive ? (totalRowsToRender - endIndex) * computedRowHeight : 0;

  const visibleRows = isVirtualActive ? paginatedData.slice(startIndex, endIndex) : paginatedData;

  // Export handlers
  const handleExportCSV = () => {
    const rowsToExport = selectedRows.length > 0 ? selectedRows : sortedData;
    const exportData = rowsToExport.map((row) => {
      const mapped: Record<string, unknown> = {};
      visibleColumns.forEach((col) => {
        const headerText = typeof col.header === 'string' ? col.header : col.id;
        mapped[headerText] = getCellValue(row, col);
      });
      return mapped;
    });

    exportToExcel(exportTitle, exportData, exportFileName);
    setShowExportMenu(false);
  };

  const handleExportPDF = () => {
    const rowsToExport = selectedRows.length > 0 ? selectedRows : sortedData;
    const pdfCols = visibleColumns.map((col) => ({
      key: col.id,
      label: typeof col.header === 'string' ? col.header : col.id,
    }));

    const pdfRows = rowsToExport.map((row) => {
      const mapped: Record<string, unknown> = {};
      visibleColumns.forEach((col) => {
        mapped[col.id] = getCellValue(row, col);
      });
      return mapped;
    });

    exportToPDF(
      exportTitle,
      `Exported ${rowsToExport.length} items`,
      [
        { label: 'Total Records', value: String(rowsToExport.length) },
        { label: 'Columns Visible', value: String(visibleColumns.length) },
      ],
      pdfCols,
      pdfRows
    );
    setShowExportMenu(false);
  };

  // Density padding classes
  const pyClass =
    density === 'compact' ? 'py-1.5 px-3 text-xs' : density === 'spacious' ? 'py-4 px-5 text-sm' : 'py-2.5 px-4 text-xs';

  const activeFilterCount = Object.values(columnFilters).filter(
    (val) => val !== undefined && val !== null && val !== ''
  ).length;

  return (
    <div className={cn('w-full flex flex-col space-y-3 bg-card rounded-xl border border-border shadow-xs overflow-hidden', className)}>
      {/* 1. Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-muted/20 border-b border-border">
        {/* Title & Description */}
        <div>
          {title && <h3 className="text-base font-bold text-foreground tracking-tight">{title}</h3>}
          {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
        </div>

        {/* Toolbar Controls */}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {/* Search Bar */}
          {searchable && (
            <div className="relative w-full sm:w-auto min-w-[140px] sm:min-w-[200px] max-w-xs flex-1">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                className="w-full bg-background border border-input rounded-lg pl-8 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary transition-all"
              />
              {globalSearch && (
                <button
                  onClick={() => setGlobalSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label="Clear search"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          {/* Filter Toggle Button */}
          <div className="relative">
            <Button
              variant={activeFilterCount > 0 ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => setShowFilterDrawer(!showFilterDrawer)}
              aria-expanded={showFilterDrawer}
              className="text-xs gap-1.5"
            >
              <Filter className="h-3.5 w-3.5" />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <Badge variant="default" className="ml-1 px-1.5 py-0 text-[10px] rounded-full">
                  {activeFilterCount}
                </Badge>
              )}
            </Button>
          </div>

          {/* Column Visibility Toggle */}
          <div className="relative">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowColumnToggle(!showColumnToggle)}
              aria-label="Columns"
              aria-haspopup="true"
              aria-expanded={showColumnToggle}
              className="text-xs gap-1.5"
            >
              <Columns className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Columns</span>
            </Button>

            {showColumnToggle && (
              <div className="absolute right-0 top-full mt-1.5 w-56 z-50 bg-popover text-popover-foreground border border-border rounded-lg shadow-lg p-2 animate-in fade-in-50 zoom-in-95">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-border px-1">
                  <span className="text-xs font-semibold">Toggle Columns</span>
                  <button
                    onClick={() => {
                      const all = new Set(initialColumns.map((c) => c.id));
                      setVisibleColumnIds(all);
                    }}
                    className="text-[10px] text-primary hover:underline font-medium"
                  >
                    Select All
                  </button>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1">
                  {initialColumns.map((col) => {
                    if (col.hideable === false) return null;
                    const isChecked = visibleColumnIds.has(col.id);
                    return (
                      <label
                        key={col.id}
                        className="flex items-center gap-2 px-2 py-1 rounded hover:bg-muted text-xs cursor-pointer select-none"
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={isChecked && visibleColumnIds.size === 1}
                          onChange={(e) => {
                            const next = new Set(visibleColumnIds);
                            if (e.target.checked) next.add(col.id);
                            else next.delete(col.id);
                            setVisibleColumnIds(next);
                          }}
                          className="rounded text-primary focus:ring-primary h-3.5 w-3.5"
                        />
                        <span className="truncate">{typeof col.header === 'string' ? col.header : col.id}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Export Dropdown */}
          {exportable && (
            <div className="relative">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowExportMenu(!showExportMenu)}
                aria-label="Export"
                aria-haspopup="menu"
                aria-expanded={showExportMenu}
                className="text-xs gap-1.5"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Export</span>
              </Button>

              {showExportMenu && (
                <div className="absolute right-0 top-full mt-1.5 w-44 z-50 bg-popover text-popover-foreground border border-border rounded-lg shadow-lg p-1 animate-in fade-in-50 zoom-in-95">
                  <button
                    onClick={handleExportCSV}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-muted rounded flex items-center gap-2 text-foreground"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    <span>Export to Excel/CSV</span>
                  </button>
                  <button
                    onClick={handleExportPDF}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-muted rounded flex items-center gap-2 text-foreground"
                  >
                    <FileText className="h-4 w-4 text-red-600" />
                    <span>Export to PDF</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Density Toggle */}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (density === 'comfortable') setDensity('compact');
              else if (density === 'compact') setDensity('spacious');
              else setDensity('comfortable');
            }}
            title={`Density: ${density}`}
            aria-label={`Change row density (currently ${density})`}
            className="text-xs p-1.5 h-8 w-8 text-muted-foreground hover:text-foreground"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </Button>

          {headerActions}
        </div>
      </div>

      {/* 2. Advanced Column Filter Panel */}
      {showFilterDrawer && (
        <div className="px-4 py-3 bg-muted/30 border-b border-border text-xs animate-in slide-in-from-top-2 duration-150">
          <div className="flex items-center justify-between mb-2">
            <span className="font-semibold text-foreground flex items-center gap-1.5">
              <Filter className="h-3.5 w-3.5 text-primary" /> Column Filters
            </span>
            {activeFilterCount > 0 && (
              <button
                onClick={() => setColumnFilters({})}
                className="text-primary hover:underline flex items-center gap-1 text-[11px]"
              >
                <RotateCcw className="h-3 w-3" /> Clear All Filters
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            {initialColumns
              .filter((c) => c.filterable !== false)
              .map((col) => {
                const filterVal = columnFilters[col.id] ?? '';
                const colLabel = typeof col.header === 'string' ? col.header : col.id;
                const controlId = `${filterIdPrefix}-filter-${col.id}`;

                return (
                  <div key={col.id} className="flex flex-col space-y-1">
                    <label htmlFor={controlId} className="text-[11px] font-medium text-muted-foreground">{colLabel}</label>
                    {col.filterType === 'select' && col.filterOptions ? (
                      <select
                        id={controlId}
                        value={filterVal}
                        onChange={(e) => setColumnFilters((prev) => ({ ...prev, [col.id]: e.target.value }))}
                        className="bg-background border border-input rounded px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                      >
                        <option value="">All</option>
                        {col.filterOptions.map((opt) => (
                          <option key={String(opt.value)} value={String(opt.value)}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    ) : col.filterType === 'boolean' ? (
                      <select
                        id={controlId}
                        value={filterVal}
                        onChange={(e) => setColumnFilters((prev) => ({ ...prev, [col.id]: e.target.value }))}
                        className="bg-background border border-input rounded px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                      >
                        <option value="">All</option>
                        <option value="true">Yes / True</option>
                        <option value="false">No / False</option>
                      </select>
                    ) : (
                      <input
                        id={controlId}
                        type="text"
                        placeholder={`Filter ${colLabel}...`}
                        value={filterVal}
                        onChange={(e) => setColumnFilters((prev) => ({ ...prev, [col.id]: e.target.value }))}
                        className="bg-background border border-input rounded px-2 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* 3. Bulk Actions Floating Bar */}
      {selectable && selectedIds.length > 0 && (
        <div className="mx-2 sm:mx-4 my-1 px-3 sm:px-4 py-2.5 bg-primary/10 border border-primary/20 rounded-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs animate-in fade-in-50 duration-150">
          <div className="flex items-center gap-2 text-foreground font-medium">
            <Badge variant="default" className="px-2 py-0.5 rounded-full font-bold">
              {selectedIds.length}
            </Badge>
            <span>row{selectedIds.length > 1 ? 's' : ''} selected</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {bulkActions.map((action) => (
              <Button
                key={action.id}
                size="sm"
                variant={bulkButtonVariant(action.variant)}
                onClick={() => action.onClick(selectedRows, selectedIds)}
                className="text-xs h-7 gap-1"
              >
                {action.icon}
                <span>{action.label}</span>
              </Button>
            ))}

            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (!isSelectedControlled) setInternalSelectedIds([]);
                if (onSelectionChange) onSelectionChange([], []);
              }}
              className="text-xs h-7 text-muted-foreground hover:text-foreground"
            >
              Clear Selection
            </Button>
          </div>
        </div>
      )}

      {/* 4. Table Body Container with Responsive Scroll */}
      <div
        ref={containerRef}
        onScroll={handleContainerScroll}
        /*
         * A sticky header sticks to its scroll container, and this one scrolled
         * only sideways — so on a long page the header scrolled away. Long
         * tables now scroll inside a bounded box, where the header stays put.
         */
        style={
          isVirtualActive
            ? { maxHeight, overflowY: 'auto' }
            : stickyHeader && paginatedData.length > 15
              ? { maxHeight: '70vh', overflowY: 'auto' }
              : undefined
        }
        className="w-full overflow-x-auto relative min-h-[220px]"
      >
        <table className="w-full text-left border-collapse text-xs">
          {/* Table Header */}
          <thead
            className={cn(
              'bg-muted/60 text-muted-foreground font-semibold uppercase tracking-wider border-b border-border select-none',
              stickyHeader && 'sticky top-0 z-10 backdrop-blur-md'
            )}
          >
            <tr>
              {/* Checkbox Column */}
              {selectable && (
                <th className={cn('w-10 px-3 py-3 text-center border-b border-border bg-muted/60')}>
                  <input
                    type="checkbox"
                    checked={isAllPageSelected}
                    ref={(input) => {
                      if (input) input.indeterminate = isSomePageSelected;
                    }}
                    onChange={handleSelectAllOnPage}
                    aria-label="Select all rows on this page"
                    className="rounded text-primary focus:ring-primary h-3.5 w-3.5 cursor-pointer"
                  />
                </th>
              )}

              {/* Data Columns */}
              {visibleColumns.map((col) => {
                const isSortable = col.sortable !== false;
                const isSorted = sortConfig?.columnId === col.id;
                const sortDir = isSorted ? sortConfig.direction : null;

                const justify =
                  col.align === 'center' ? 'justify-center' : col.align === 'right' ? 'justify-end' : 'justify-start';
                const headerContent = (
                  <>
                    <span>
                      {typeof col.header === 'function'
                        ? col.header({ column: col, data: sortedData })
                        : col.header}
                    </span>

                    {isSortable && (
                      <span className="text-muted-foreground inline-flex" aria-hidden="true">
                        {sortDir === 'asc' ? (
                          <ChevronUp className="h-3.5 w-3.5 text-primary font-bold" />
                        ) : sortDir === 'desc' ? (
                          <ChevronDown className="h-3.5 w-3.5 text-primary font-bold" />
                        ) : (
                          <ArrowUpDown className="h-3 w-3 opacity-40 hover:opacity-100" />
                        )}
                      </span>
                    )}
                  </>
                );

                return (
                  <th
                    key={col.id}
                    scope="col"
                    aria-sort={
                      isSortable ? (sortDir === 'asc' ? 'ascending' : sortDir === 'desc' ? 'descending' : 'none') : undefined
                    }
                    className={cn(
                      'px-4 py-3 border-b border-border transition-colors font-bold text-[11px]',
                      col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left',
                      isSortable && 'cursor-pointer hover:bg-muted/80 hover:text-foreground',
                      col.width,
                      col.minWidth
                    )}
                  >
                    {isSortable ? (
                      /* A real button, so sorting is reachable by keyboard. */
                      <button
                        type="button"
                        onClick={() => handleSort(col.id)}
                        className={cn(
                          'flex w-full items-center gap-1.5 bg-transparent p-0 border-0 font-bold uppercase tracking-wider text-[11px] text-inherit cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          justify
                        )}
                      >
                        {headerContent}
                      </button>
                    ) : (
                      <div className={cn('flex items-center gap-1.5', justify)}>{headerContent}</div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          {/* Table Body */}
          <tbody className="divide-y divide-border bg-card">
            {loading ? (
              // Loading Skeleton State
              Array.from({ length: skeletonRows }).map((_, rIdx) => (
                <tr key={rIdx} className="animate-pulse">
                  {selectable && (
                    <td className="px-3 py-3 text-center">
                      <Skeleton className="h-4 w-4 rounded mx-auto" />
                    </td>
                  )}
                  {visibleColumns.map((col) => (
                    <td key={col.id} className={cn(pyClass, 'px-4')}>
                      <Skeleton className="h-4 w-3/4 rounded" />
                    </td>
                  ))}
                </tr>
              ))
            ) : error ? (
              <tr>
                <td colSpan={visibleColumns.length + (selectable ? 1 : 0)} className="py-12 px-4 text-center" role="alert">
                  <EmptyState
                    icon={Inbox}
                    title="Could not load this data"
                    description={error}
                    actionLabel={onRetry ? 'Retry' : undefined}
                    onAction={onRetry}
                    compact
                  />
                </td>
              </tr>
            ) : paginatedData.length === 0 ? (
              // Empty State
              <tr>
                <td colSpan={visibleColumns.length + (selectable ? 1 : 0)} className="py-12 px-4 text-center">
                  <EmptyState
                    icon={emptyState?.icon || Inbox}
                    title={emptyState?.title || (globalSearch || activeFilterCount > 0 ? 'No matching records found' : 'No records available')}
                    description={
                      emptyState?.description ||
                      (globalSearch || activeFilterCount > 0
                        ? 'Try adjusting your search query or filter criteria.'
                        : 'There is no data to display at this time.')
                    }
                    actionLabel={
                      emptyState?.actionLabel || (globalSearch || activeFilterCount > 0 ? 'Clear Filters' : undefined)
                    }
                    onAction={
                      emptyState?.onAction ||
                      (globalSearch || activeFilterCount > 0
                        ? () => {
                            setGlobalSearch('');
                            setColumnFilters({});
                          }
                        : undefined)
                    }
                    compact
                  />
                </td>
              </tr>
            ) : (
              // Data Rows
              <>
                {topPadding > 0 && (
                  <tr>
                    <td
                      colSpan={visibleColumns.length + (selectable ? 1 : 0)}
                      style={{ height: `${topPadding}px`, padding: 0, border: 'none' }}
                    />
                  </tr>
                )}
                {visibleRows.map((row, vIdx) => {
                  const rIdx = startIndex + vIdx;
                  const rowId = idOf(row);
                  const isSelected = selectedIds.includes(rowId);
                  const customRowClass = rowClassName ? rowClassName(row, rIdx) : '';

                  return (
                    <tr
                      key={String(rowId)}
                      onClick={() => onRowClick && onRowClick(row, rIdx)}
                      tabIndex={onRowClick ? 0 : undefined}
                      onKeyDown={
                        onRowClick
                          ? (e) => {
                              // Only when the row itself has focus, not a control inside it.
                              if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row, rIdx);
                            }
                          : undefined
                      }
                      className={cn(
                        'transition-colors hover:bg-muted/40 text-foreground',
                        isSelected && 'bg-primary/5 hover:bg-primary/10',
                        onRowClick && 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                        customRowClass
                      )}
                    >
                      {/* Checkbox Cell */}
                      {selectable && (
                        <td className="w-10 px-3 py-2.5 text-center" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) => handleSelectRow(row, e)}
                            aria-label={`Select row ${rIdx + 1}`}
                            className="rounded text-primary focus:ring-primary h-3.5 w-3.5 cursor-pointer"
                          />
                        </td>
                      )}

                      {/* Columns Cells */}
                      {visibleColumns.map((col) => {
                        const value = getCellValue(row, col);
                        return (
                          <td
                            key={col.id}
                            className={cn(
                              pyClass,
                              col.align === 'center' ? 'text-center' : col.align === 'right' ? 'text-right' : 'text-left',
                              'align-middle'
                            )}
                          >
                            {col.cell ? (col.cell as AnyCellRenderer<T>)({ row, value, index: rIdx }) : ((value ?? '—') as React.ReactNode)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {bottomPadding > 0 && (
                  <tr>
                    <td
                      colSpan={visibleColumns.length + (selectable ? 1 : 0)}
                      style={{ height: `${bottomPadding}px`, padding: 0, border: 'none' }}
                    />
                  </tr>
                )}
              </>
            )}
          </tbody>
        </table>
      </div>

      {/* 5. Pagination Footer */}
      {paginated && !loading && !error && sortedData.length > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 bg-muted/20 border-t border-border text-xs text-muted-foreground">
          {/* Item Counters & Page Size Selector */}
          <div className="flex items-center gap-3">
            <span>
              Showing <strong className="text-foreground">{sortedData.length === 0 ? 0 : (safePage - 1) * pageSize + 1}</strong> to{' '}
              <strong className="text-foreground">{Math.min(safePage * pageSize, sortedData.length)}</strong> of{' '}
              <strong className="text-foreground">{sortedData.length}</strong> entries
            </span>

            <div className="flex items-center gap-1.5 ml-2">
              <span>Show:</span>
              <select
                value={pageSize}
                aria-label="Rows per page"
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="bg-background border border-input rounded-md px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
              >
                {pageSizeOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Page Controls */}
          <div className="flex items-center space-x-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              aria-label="Previous page"
              className="h-8 px-2.5"
            >
              <ChevronLeft className="h-4 w-4 mr-1" />
              Prev
            </Button>

            <span className="px-3 font-medium text-foreground">
              Page {safePage} of {totalPages}
            </span>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              aria-label="Next page"
              className="h-8 px-2.5"
            >
              Next
              <ChevronRight className="h-4 w-4 ml-1" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
