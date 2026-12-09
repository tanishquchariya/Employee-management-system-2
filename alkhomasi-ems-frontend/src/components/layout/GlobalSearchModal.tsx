import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { dashboardService } from '../../services/dashboard.service';
import {
  Search,
  Users,
  Building2,
  CalendarDays,
  IndianRupee,
  Award,
  ShieldCheck,
  Settings,
  LayoutDashboard,
  Clock,
  Plus,
  ArrowRight,
  X,
  User,

} from 'lucide-react';
import { Dialog } from '../ui/Dialog';
import { Badge } from '../ui/Badge';
import { searchShortcutLabel } from './shortcut';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { useDebouncedValue } from '../hooks/useDebouncedValue';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface SearchResult {
  id: string;
  category: 'Navigation' | 'Employees' | 'Departments' | 'Quick Actions';
  title: string;
  subtitle?: string;
  path?: string;
  icon: React.ComponentType<{ className?: string }>;
  action?: () => void;
  badge?: string;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const { canAccessRoute, hasPermission } = useAuth();
  const [query, setQuery] = useState('');

  const handleClose = () => {
    setQuery('');
    onClose();
  };

  // The directory is queried once typing pauses, not on every keystroke.
  const term = useDebouncedValue(query.trim(), 250);
  const { data: remote, isLoading: isSearching, isError: searchFailed } = useQuery({
    queryKey: ['global-search', term],
    queryFn: () => dashboardService.search(term),
    enabled: isOpen && term.length >= 2,
    staleTime: 15_000,
  });

  const employeeResults: SearchResult[] = ((remote?.employees ?? []) as Array<{
    id: string; fullName: string; email: string; employeeCode: string; designation?: string;
  }>).map((e) => ({
    id: `employee-${e.id}`,
    category: 'Employees' as const,
    title: e.fullName,
    subtitle: [e.designation, e.employeeCode, e.email].filter(Boolean).join(' • '),
    // The directory has no per-person URL; it opens filtered to this name.
    path: `/employees?search=${encodeURIComponent(e.fullName)}`,
    icon: User,
  }));

  const departmentResults: SearchResult[] = ((remote?.departments ?? []) as Array<{
    id: string; name: string; code: string; employeeCount?: number;
  }>).map((d) => ({
    id: `department-${d.id}`,
    category: 'Departments' as const,
    title: d.name,
    subtitle: [d.code, typeof d.employeeCount === 'number' ? `${d.employeeCount} employee(s)` : null]
      .filter(Boolean)
      .join(' • '),
    path: '/departments',
    icon: Building2,
  }));

  const allItems: SearchResult[] = ([
    // Navigation items
    {
      id: 'nav-dashboard',
      category: 'Navigation',
      title: 'Dashboard',
      subtitle: 'Overview analytics, metrics & system metrics',
      path: '/',
      icon: LayoutDashboard,
    },
    {
      id: 'nav-employees',
      category: 'Navigation',
      title: 'Employee Directory',
      subtitle: 'Staff profiles, onboarding & personnel records',
      path: '/employees',
      icon: Users,
    },
    {
      id: 'nav-departments',
      category: 'Navigation',
      title: 'Departments & Divisions',
      subtitle: 'Organizational units and headcounts',
      path: '/departments',
      icon: Building2,
    },
    {
      id: 'nav-attendance',
      category: 'Navigation',
      title: 'Attendance Tracking',
      subtitle: 'Work logs, clock-in records & overtime',
      path: '/attendance',
      icon: Clock,
    },
    {
      id: 'nav-leave',
      category: 'Navigation',
      title: 'Leave Management',
      subtitle: 'Leave requests, balances & approvals',
      path: '/leave',
      icon: CalendarDays,
    },
    {
      id: 'nav-payroll',
      category: 'Navigation',
      title: 'Payroll & Compensation',
      subtitle: 'Salary disbursements, tax deductions & pay slips',
      path: '/payroll',
      icon: IndianRupee,
    },
    {
      id: 'nav-performance',
      category: 'Navigation',
      title: 'Performance Reviews',
      subtitle: 'Quarterly appraisals, OKRs & feedback',
      path: '/performance',
      icon: Award,
    },
    {
      id: 'nav-roles',
      category: 'Navigation',
      title: 'Roles & Access Matrix',
      subtitle: 'Permissions, security roles & RBAC rules',
      path: '/roles',
      icon: ShieldCheck,
    },
    {
      id: 'nav-settings',
      category: 'Navigation',
      title: 'System Settings',
      subtitle: 'Organization config, integrations & security logs',
      path: '/settings',
      icon: Settings,
    },
    ...employeeResults,
    ...departmentResults,

    // Quick System Actions
    {
      id: 'action-add-emp',
      category: 'Quick Actions',
      title: 'Add New Employee',
      subtitle: 'Launch employee onboarding wizard',
      path: '/employees',
      icon: Plus,
    },
    {
      id: 'action-request-leave',
      category: 'Quick Actions',
      title: 'Apply for Leave',
      subtitle: 'Submit a new leave application',
      path: '/leave',
      icon: CalendarDays,
    },
  ] as SearchResult[]).filter((item) => {
    // Only pages and actions this account can open; the rest led to 403.
    if (item.path && !canAccessRoute(item.path.split('?')[0])) return false;
    if (item.id === 'action-add-emp') return hasPermission(PERMISSIONS.EMPLOYEES_CREATE);
    if (item.id === 'action-request-leave') return hasPermission(PERMISSIONS.LEAVE_APPLY);
    return true;
  });

  /*
   * ─────────────────────────────────────────────────────────────────────────
   * GLOBAL SEARCH USED TO RETURN FOUR PEOPLE WHO DO NOT EXIST.
   *
   * Under a comment reading `// Sample Employee Records`, this array carried
   * Eleanor Vance, Marcus Sterling, David Kim and Elena Rostova, each with a
   * title and a department, each rendered by the live filter and each
   * navigating to /employees. They sat OUTSIDE the
   * `envConfig.showDemoCredentials` ternary above them, so they shipped: an HR
   * user searching for a colleague was offered invented ones.
   *
   * `GET /dashboard/search` already existed, already searched employees and
   * departments by name, email and code, and already checked
   * `employees.view` / `departments.view` per caller — so a Guest gets nothing
   * back rather than a hidden directory. `dashboardService.search` already
   * wrapped it. Neither had ever been called from anywhere.
   *
   * Two characters is the server's own floor (it returns empty below that), so
   * the query is not enabled until the input reaches it.
   * ─────────────────────────────────────────────────────────────────────────
   */
  const needle = query.trim().toLowerCase();
  const filteredResults = allItems.filter(
    (item) =>
      // People and departments were matched by the server (name, code, email); keep them.
      item.category === 'Employees' ||
      item.category === 'Departments' ||
      item.title.toLowerCase().includes(needle) ||
      item.subtitle?.toLowerCase().includes(needle) ||
      item.category.toLowerCase().includes(needle)
  );

  const categories = ['Navigation', 'Employees', 'Departments', 'Quick Actions'] as const;

  const handleSelect = (item: SearchResult) => {
    handleClose();
    if (item.action) {
      item.action();
    } else if (item.path) {
      navigate(item.path);
    }
  };

  return (
    <Dialog isOpen={isOpen} onClose={handleClose} size="lg" title="" ariaLabel="Global search" className="p-0 overflow-hidden">
      <div className="flex flex-col max-h-[80vh]">
        {/* Search Header */}
        <div className="p-4 border-b border-border flex items-center gap-3 bg-card sticky top-0 z-10">
          <Search className="h-5 w-5 text-primary shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people, departments, pages and actions"
            aria-label="Search"
            className="w-full bg-transparent text-sm font-medium text-foreground placeholder:text-muted-foreground focus:outline-none"
            autoFocus
          />
          {query && (
            <button aria-label="Clear search"
              onClick={() => setQuery('')}
              className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <kbd className="hidden sm:inline-block text-[10px] font-mono bg-muted px-1.5 py-0.5 rounded border border-border text-muted-foreground">
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {searchFailed ? (
            /* A failed search must not read as an empty directory. */
            <div className="text-center py-10 space-y-2">
              <p className="text-sm font-bold text-foreground">Search is unavailable</p>
              <p className="text-xs text-muted-foreground">
                The directory could not be reached. Pages and actions below still work.
              </p>
            </div>
          ) : filteredResults.length === 0 ? (
            <div className="text-center py-10 space-y-2">
              <p className="text-sm font-bold text-foreground">
                {isSearching ? 'Searching\u2026' : 'No matching records found'}
              </p>
              <p className="text-xs text-muted-foreground">
                {term.length > 0 && term.length < 2
                  ? 'Type at least two characters to search people and departments.'
                  : 'Try a name, an employee code, a department, or a page such as Payroll or Leave.'}
              </p>
            </div>
          ) : (
            categories.map((cat) => {
              const catItems = filteredResults.filter((i) => i.category === cat);
              if (catItems.length === 0) return null;

              return (
                <div key={cat} className="space-y-2">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground px-2">
                    {cat} ({catItems.length})
                  </div>
                  <div className="space-y-1">
                    {catItems.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          onClick={() => handleSelect(item)}
                          className="w-full text-left p-2.5 rounded-xl border border-transparent hover:border-primary/20 hover:bg-accent/80 transition-all flex items-center justify-between group cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="h-8 w-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                              <Icon className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-foreground group-hover:text-primary transition-colors truncate">
                                  {item.title}
                                </span>
                                {item.badge && (
                                  <Badge variant="outline" className="text-[9px] px-1.5 py-0">
                                    {item.badge}
                                  </Badge>
                                )}
                              </div>
                              {item.subtitle && (
                                <p className="text-[11px] text-muted-foreground truncate">
                                  {item.subtitle}
                                </p>
                              )}
                            </div>
                          </div>
                          <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary opacity-0 group-hover:opacity-100 transition-all -translate-x-2 group-hover:translate-x-0 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer info */}
        <div className="p-3 border-t border-border bg-muted/40 text-[11px] text-muted-foreground flex items-center justify-between px-4">
          <span>
            Tip: Press <kbd className="font-mono bg-muted px-1 rounded border">{searchShortcutLabel}</kbd> anywhere to open search
          </span>
          <span className="font-medium text-foreground">{filteredResults.length} {filteredResults.length === 1 ? "result" : "results"}</span>
        </div>
      </div>
    </Dialog>
  );
};
