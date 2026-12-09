import React from 'react';
import { ChevronRight, Home } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

export interface BreadcrumbsProps {
  items?: BreadcrumbItem[];
}

const PATH_NAME_MAP: Record<string, string> = {
  dashboard: 'Dashboard',
  employees: 'Employees',
  departments: 'Departments',
  designations: 'Designations',
  attendance: 'Attendance',
  leave: 'Leave Management',
  payroll: 'Payroll',
  performance: 'Performance & OKRs',
  appraisals: 'Appraisals',
  cycles: 'Cycles',
  reviews: 'Reviews',
  trainees: 'Trainees',
  registration: 'Registration',
  batches: 'Batches',
  certificates: 'Certificates',
  templates: 'Templates',
  generate: 'Generate',
  history: 'History',
  reports: 'Reports',
  users: 'Users',
  roles: 'Roles',
  permissions: 'Permissions',
  'audit-logs': 'Audit Logs',
  team: 'My Team',
  profile: 'Profile',
  settings: 'Settings',
  notifications: 'Notifications',
  'design-system': 'Design System',
  auth: 'Auth Hub',
  administration: 'Administration',
  forbidden: 'Access Forbidden',
  '403': 'Access Forbidden',
  loading: 'Loading',
  projects: 'Projects',
  clients: 'Clients',
  timesheets: 'Timesheets',
  approvals: 'Approvals',
  billing: 'Billing',
  invoices: 'Invoices',
  'credit-notes': 'Credit Notes',
  receivables: 'Receivables',
  fnf: 'Full & Final',
  new: 'New',
};

/* Section segments with no page of their own: shown as text, not as a link to a 404. */
const NON_PAGE_SEGMENTS = new Set(['billing']);

/** A record id in the URL (Mongo ObjectId or UUID) reads as "Details", not as the raw id. */
const isRecordId = (segment: string) => /^[0-9a-f]{24}$/i.test(segment) || /^[0-9a-f-]{36}$/i.test(segment);

export const Breadcrumbs: React.FC<BreadcrumbsProps> = React.memo(({ items: propItems }) => {
  const location = useLocation();

  let breadcrumbItems: BreadcrumbItem[] = [];

  if (propItems && propItems.length > 0) {
    breadcrumbItems = propItems;
  } else {
    const pathSegments = location.pathname.split('/').filter(Boolean);

    breadcrumbItems = pathSegments.map((segment, index) => {
      const currentPath = `/${pathSegments.slice(0, index + 1).join('/')}`;
      const mapped = PATH_NAME_MAP[segment.toLowerCase()];
      const label = mapped
        || (isRecordId(segment) ? 'Details' : segment.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
      return {
        label,
        href: NON_PAGE_SEGMENTS.has(segment.toLowerCase()) ? undefined : currentPath,
      };
    });
  }

  if (breadcrumbItems.length === 0) return null;

  return (
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground mb-4 min-w-0">
      <Link
        to="/"
        className="flex items-center hover:text-foreground transition-colors p-1 rounded-md hover:bg-muted"
        aria-label="Home"
      >
        <Home className="h-3.5 w-3.5" />
      </Link>
      {breadcrumbItems.map((item, idx) => {
        const isLast = idx === breadcrumbItems.length - 1;
        return (
          <React.Fragment key={idx}>
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/50 shrink-0" />
            {item.href && !isLast ? (
              <Link
                to={item.href}
                className="hover:text-foreground transition-colors font-medium hover:underline"
              >
                {item.label}
              </Link>
            ) : (
              <span className="font-semibold text-foreground truncate max-w-[200px]" aria-current={isLast ? 'page' : undefined}>
                {item.label}
              </span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
});

Breadcrumbs.displayName = 'Breadcrumbs';

