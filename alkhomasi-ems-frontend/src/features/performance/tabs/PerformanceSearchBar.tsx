import React from 'react';
import { Search } from 'lucide-react';
import { Input } from '../../../components/ui/Input';

interface PerformanceSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  /** Tab-specific filters and actions, shown on the right. */
  children?: React.ReactNode;
}

/** The search row shared by the list tabs; the query itself is page state. */
export const PerformanceSearchBar: React.FC<PerformanceSearchBarProps> = ({ value, onChange, children }) => (
  <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-card p-3 border rounded-xl">
    <div className="relative w-full sm:w-72">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Search"
        placeholder="Search name, team or title…"
        className="pl-9 h-9 text-xs"
      />
    </div>

    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:justify-end">{children}</div>
  </div>
);
