import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { envConfig } from '../../config/env.config';
import { Outlet, useLocation } from 'react-router-dom';
import { motion, AnimatePresence, MotionConfig } from 'motion/react';
import { useTheme } from '../../context/ThemeContext';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { PageSkeleton } from '../common/PageSkeleton';
import { FeatureErrorBoundary } from '../common/ErrorBoundary';
import { ApiCompatibilityBanner } from './ApiCompatibilityBanner';

import { cn } from '../../lib/utils';
import { getSystemSettingsSync, SETTINGS_UPDATED_EVENT } from '../../services/settings.service';
import { AlertTriangle } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import {
  selectIsSidebarCollapsed,
  selectIsMobileSidebarOpen,
  toggleSidebar,
  setMobileSidebarOpen,
} from '../../store/slices/sidebarSlice';

/*
 * Page names only — the product name is appended once, from configuration.
 *
 * Every entry carried a hardcoded "| WorkPulse EMS" suffix, 36 of them, so
 * rebranding meant editing each line and any one missed would keep showing the
 * old name in the browser tab and in bookmarks.
 */
const PAGE_TITLE_MAP: Record<string, string> = {
  '/': 'Dashboard ',
  '/dashboard': 'Dashboard ',
  '/employees': 'Employees ',
  '/departments': 'Departments ',
  '/designations': 'Designations ',
  '/employees/designations': 'Designations ',
  '/attendance': 'Attendance & Time Tracking ',
  '/leave': 'Leave Management ',
  '/payroll': 'Payroll & Compensation ',
  '/payroll/fnf': 'Full & Final Settlement ',
  '/projects': 'Projects ',
  '/projects/clients': 'Clients ',
  '/projects/timesheets': 'Timesheets ',
  '/projects/approvals': 'Timesheet Approvals ',
  '/billing/invoices/new': 'New Invoice ',
  '/billing/invoices': 'Invoices ',
  '/billing/credit-notes': 'Credit Notes ',
  '/billing/receivables': 'Receivables ',
  '/performance': 'Performance & OKRs ',
  '/appraisals': 'Appraisals ',
  '/appraisals/cycles': 'Appraisal Cycles ',
  '/appraisals/reviews': 'Appraisal Reviews ',
  '/appraisals/reports': 'Appraisal Reports ',
  '/trainees': 'Trainee Registration ',
  '/trainees/registration': 'Trainee Registration ',
  '/trainees/batches': 'Trainee Batches ',
  '/certificates': 'Certificate Templates ',
  '/certificates/templates': 'Certificate Templates ',
  '/certificates/generate': 'Certificate Generation ',
  '/certificates/history': 'Certificate History ',
  '/reports': 'Reports & Analytics ',
  '/users': 'User Management ',
  '/roles': 'Roles & Security ',
  '/roles/permissions': 'Permissions Matrix ',
  '/permissions': 'Permissions Matrix ',
  '/audit-logs': 'Audit Logs & Governance ',
  '/team': 'My Team ',
  '/profile': 'User Profile ',
  '/settings': 'System Settings ',
  '/notifications': 'Notifications ',
  '/design-system': 'Design System ',
  '/403': 'Access Forbidden ',
  '/forbidden': 'Access Forbidden ',
};

export const MainLayout: React.FC = () => {
  const { themeSettings } = useTheme();
  const dispatch = useAppDispatch();
  const isSidebarCollapsed = useAppSelector(selectIsSidebarCollapsed);
  const isMobileNavOpen = useAppSelector(selectIsMobileSidebarOpen);

  // Stable handlers so memoised Sidebar/Header do not see new props each render.
  const handleToggleCollapse = useCallback(() => dispatch(toggleSidebar()), [dispatch]);
  const handleCloseMobileNav = useCallback(() => dispatch(setMobileSidebarOpen(false)), [dispatch]);
  const handleOpenMobileNav = useCallback(() => dispatch(setMobileSidebarOpen(true)), [dispatch]);

  const [generalConfig, setGeneralConfig] = useState(() => getSystemSettingsSync().general);
  const location = useLocation();

  useEffect(() => {
    const cleanPath = location.pathname.split('?')[0].replace(/\/$/, '') || '/';
    let title = PAGE_TITLE_MAP[cleanPath];
    if (!title) {
      // The longest matching section, so /billing/invoices/:id is "Invoices".
      const matchingKey = Object.keys(PAGE_TITLE_MAP)
        .filter((key) => key !== '/' && cleanPath.startsWith(`${key}/`))
        .sort((a, b) => b.length - a.length)[0];
      title = matchingKey ? PAGE_TITLE_MAP[matchingKey] : '';
    }
    // The product name is appended once, from configuration, so a rebrand is
    // one value rather than 36 string edits.
    document.title = title ? `${title} | ${envConfig.appTitle}` : envConfig.appTitle;
  }, [location.pathname]);

  useEffect(() => {
    const handleSettingsUpdate = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail?.general) {
        setGeneralConfig(customEvent.detail.general);
      }
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdate);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdate);
  }, []);

  return (
    /* Motion honours the OS reduced-motion setting, and the Settings switch (moved here from ThemeProvider so sign-in does not load motion). */
    <MotionConfig reducedMotion={themeSettings.enableAnimations === false ? 'always' : 'user'}>
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans antialiased selection:bg-primary/20">
      {/* Accessible Skip to Main Content Link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:px-4 focus:py-2 focus:bg-primary focus:text-primary-foreground focus:rounded-md focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>

      {/* Sidebar Navigation */}
      <Sidebar
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={handleToggleCollapse}
        isMobileOpen={isMobileNavOpen}
        onCloseMobile={handleCloseMobileNav}
      />

      {/* Main Content Wrap */}
      <div
        className={cn(
          'flex-1 flex flex-col transition-all duration-300 ease-in-out min-w-0',
          isSidebarCollapsed ? 'lg:ml-16' : 'lg:ml-64'
        )}
      >
        {/* Notices sit in the content column so the fixed sidebar never covers them. */}
        <ApiCompatibilityBanner />

        {/* Maintenance Mode Alert Banner */}
        {generalConfig?.maintenanceMode && (
          <div
            role="region"
            aria-label="System Maintenance Notice"
            className="bg-amber-500/15 border-b border-amber-500/30 text-amber-800 dark:text-amber-300 px-4 py-2 text-xs font-semibold flex items-center justify-center gap-2 text-center shrink-0 animate-pulse"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>
              <strong>System Notice:</strong> {generalConfig.maintenanceMessage || 'Platform maintenance is active.'}
            </span>
          </div>
        )}

        {/* Top Header */}
        <Header onOpenMobileNav={handleOpenMobileNav} />

        {/* Page Content Container with Professional Animated Transitions */}
        <main
          id="main-content"
          tabIndex={-1}
          aria-label="Main Content"
          className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto overflow-y-auto focus:outline-none"
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
            >
              <Suspense fallback={<PageSkeleton />}>
                <FeatureErrorBoundary
                  key={location.pathname}
                  title="Page Error"
                  description="An issue occurred while rendering this view. You can retry loading or navigate to another page."
                  variant="card"
                >
                  <Outlet />
                </FeatureErrorBoundary>
              </Suspense>

            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
    </MotionConfig>
  );
};
