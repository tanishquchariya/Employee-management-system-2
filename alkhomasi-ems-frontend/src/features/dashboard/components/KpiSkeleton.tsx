import React from 'react';

/** Placeholder for a KPI figure while the dashboard loads, so "—" means "missing", never "not loaded yet". */
export const KpiSkeleton: React.FC = () => (
  <span className="inline-block h-7 w-24 animate-pulse rounded-md bg-muted/60 dark:bg-muted/40 align-middle" aria-label="Loading" role="status" />
);
