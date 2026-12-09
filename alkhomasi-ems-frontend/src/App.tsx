import { lazy, Suspense, type ComponentType } from 'react';
import { envConfig } from './config/env.config';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/queryClient';

import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ConfirmProvider } from './context/ConfirmContext';
import { NotificationProvider } from './context/NotificationContext';
import { StoreProvider } from './store/StoreProvider';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { ErrorBoundary, GlobalErrorListener } from './components/common';

import { LoadingPage } from './features/pages/LoadingPage';


// Helper function for safe lazy loading with automatic retry on chunk loading errors
function lazyWithRetry(
  factory: () => Promise<Record<string, unknown>>,
  exportName: string
) {
  return lazy(async () => {
    const key = `retry_import_${exportName}`;
    try {
      const module = await factory();
      // Loaded: a later deploy may need its own one-time reload.
      try { sessionStorage.removeItem(key); } catch { /* storage unavailable */ }
      return { default: (module[exportName] || module.default) as ComponentType };
    } catch (error) {
      let hasRetried = false;
      try { hasRetried = sessionStorage.getItem(key) === 'true'; } catch { /* storage unavailable */ }
      if (!hasRetried) {
        try { sessionStorage.setItem(key, 'true'); } catch { /* storage unavailable */ }
        window.location.reload();
      }
      throw error;
    }
  });
}

// Lazy-loaded page components for optimal code-splitting and performance
// The shell is lazy too: it (and the animation library it uses) is not needed to sign in.
const MainLayout = lazyWithRetry(() => import('./components/layout/MainLayout'), 'MainLayout');
const DashboardPage = lazyWithRetry(() => import('./features/dashboard/DashboardPage'), 'DashboardPage');
const DashboardPreviewPage = lazyWithRetry(() => import('./features/dashboard/DashboardPreviewPage'), 'default');
const EmployeeListPage = lazyWithRetry(() => import('./features/employees/EmployeeListPage'), 'EmployeeListPage');
const DepartmentListPage = lazyWithRetry(() => import('./features/departments/DepartmentListPage'), 'DepartmentListPage');
const DesignationsPage = lazyWithRetry(() => import('./features/employees/DesignationsPage'), 'DesignationsPage');

const TraineeRegistrationPage = lazyWithRetry(() => import('./features/trainees/TraineeRegistrationPage'), 'TraineeRegistrationPage');
const TraineeBatchesPage = lazyWithRetry(() => import('./features/trainees/TraineeBatchesPage'), 'TraineeBatchesPage');

const CertificateTemplatesPage = lazyWithRetry(() => import('./features/certificates/CertificateTemplatesPage'), 'CertificateTemplatesPage');
const CertificateGeneratePage = lazyWithRetry(() => import('./features/certificates/CertificateGeneratePage'), 'CertificateGeneratePage');
const CertificateHistoryPage = lazyWithRetry(() => import('./features/certificates/CertificateHistoryPage'), 'CertificateHistoryPage');

const AppraisalCyclesPage = lazyWithRetry(() => import('./features/appraisals/AppraisalCyclesPage'), 'AppraisalCyclesPage');

const AttendancePage = lazyWithRetry(() => import('./features/attendance/AttendancePage'), 'AttendancePage');
const LeaveManagementPage = lazyWithRetry(() => import('./features/leave/LeaveManagementPage'), 'LeaveManagementPage');
const PayrollPage = lazyWithRetry(() => import('./features/payroll/PayrollPage'), 'PayrollPage');
const FnfPage = lazyWithRetry(() => import('./features/payroll/fnf/FnfPage'), 'FnfPage');
const ProjectListPage = lazyWithRetry(() => import('./features/projects/ProjectListPage'), 'ProjectListPage');
const ProjectDetailPage = lazyWithRetry(() => import('./features/projects/ProjectDetailPage'), 'ProjectDetailPage');
const ClientListPage = lazyWithRetry(() => import('./features/projects/ClientListPage'), 'ClientListPage');
const TimesheetPage = lazyWithRetry(() => import('./features/projects/TimesheetPage'), 'TimesheetPage');
const TimesheetApprovalsPage = lazyWithRetry(() => import('./features/projects/TimesheetApprovalsPage'), 'TimesheetApprovalsPage');
const InvoiceListPage = lazyWithRetry(() => import('./features/invoices/InvoiceListPage'), 'InvoiceListPage');
const InvoiceDetailPage = lazyWithRetry(() => import('./features/invoices/InvoiceDetailPage'), 'InvoiceDetailPage');
const NewInvoicePage = lazyWithRetry(() => import('./features/invoices/NewInvoicePage'), 'NewInvoicePage');
const CreditNoteListPage = lazyWithRetry(() => import('./features/invoices/CreditNoteListPage'), 'CreditNoteListPage');
const ReceivablesPage = lazyWithRetry(() => import('./features/invoices/ReceivablesPage'), 'ReceivablesPage');
const PerformancePage = lazyWithRetry(() => import('./features/performance/PerformancePage'), 'PerformancePage');
const RolesPage = lazyWithRetry(() => import('./features/roles/RolesPage'), 'RolesPage');
const PermissionsPage = lazyWithRetry(() => import('./features/roles/PermissionsPage'), 'PermissionsPage');
const SettingsPage = lazyWithRetry(() => import('./features/settings/SettingsPage'), 'SettingsPage');
const ReportsPage = lazyWithRetry(() => import('./features/reports/ReportsPage'), 'ReportsPage');
const UsersPage = lazyWithRetry(() => import('./features/users/UsersPage'), 'UsersPage');
const AuditLogsPage = lazyWithRetry(() => import('./features/audit-logs/AuditLogsPage'), 'AuditLogsPage');
const TeamPage = lazyWithRetry(() => import('./features/team/TeamPage'), 'TeamPage');
const ProfilePage = lazyWithRetry(() => import('./features/profile/ProfilePage'), 'ProfilePage');
const NotificationPage = lazyWithRetry(() => import('./features/notifications/NotificationPage'), 'NotificationPage');
const DesignSystemPage = lazyWithRetry(() => import('./features/design-system/DesignSystemPage'), 'DesignSystemPage');

const LoginPage = lazyWithRetry(() => import('./features/auth/LoginPage'), 'LoginPage');
const ForgotPasswordPage = lazyWithRetry(() => import('./features/auth/ForgotPasswordPage'), 'ForgotPasswordPage');
const ResetPasswordPage = lazyWithRetry(() => import('./features/auth/ResetPasswordPage'), 'ResetPasswordPage');
const ChangePasswordPage = lazyWithRetry(() => import('./features/auth/ChangePasswordPage'), 'ChangePasswordPage');

/* Public, standalone, outside the application shell. See the page's own note. */
const VerifyCredentialPage = lazyWithRetry(() => import('./features/certificates/VerifyCredentialPage'), 'VerifyCredentialPage');

const NotFoundPage = lazyWithRetry(() => import('./features/pages/NotFoundPage'), 'NotFoundPage');
const ForbiddenPage = lazyWithRetry(() => import('./features/pages/ForbiddenPage'), 'ForbiddenPage');

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <StoreProvider>
          <ThemeProvider>
            <AuthProvider>
              <ToastProvider>
                <ConfirmProvider>
                  <GlobalErrorListener />
                  <NotificationProvider>

                <BrowserRouter>
                  <Suspense fallback={<LoadingPage />}>
                    <Routes>
                      {/* Standalone Public Auth Routes */}
                      <Route path="/login" element={<LoginPage />} />
                      {import.meta.env.DEV && <Route path="/preview/dashboard" element={<DashboardPreviewPage />} />}
                      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                      <Route path="/reset-password" element={<ResetPasswordPage />} />
                      <Route
                        path="/change-password"
                        element={
                          <ProtectedRoute sessionOnly>
                            <ChangePasswordPage />
                          </ProtectedRoute>
                        }
                      />

                      {/*
                        * Credential verification. NOT inside ProtectedRoute and
                        * not inside MainLayout: whoever follows the QR code on a
                        * certificate has no account, and bouncing them to a
                        * sign-in screen would make the credential unverifiable
                        * by the only people who need to verify it.
                        */}
                      <Route path="/verify/:token" element={<VerifyCredentialPage />} />

                      {/* Protected Application Shell Routes */}
                      <Route
                        path="/"
                        element={
                          <ProtectedRoute>
                            <MainLayout />
                          </ProtectedRoute>
                        }
                      >
                        <Route index element={<DashboardPage />} />
                        <Route path="dashboard" element={<DashboardPage />} />

                        {/* Employees Subroutes */}
                        <Route path="employees" element={<EmployeeListPage />} />
                        <Route path="departments" element={<DepartmentListPage />} />
                        <Route path="designations" element={<DesignationsPage />} />
                        <Route path="employees/designations" element={<DesignationsPage />} />

                        {/* Trainees Subroutes */}
                        <Route path="trainees" element={<Navigate to="/trainees/registration" replace />} />
                        <Route path="trainees/registration" element={<TraineeRegistrationPage />} />
                        <Route path="trainees/batches" element={<TraineeBatchesPage />} />

                        {/* Certificates Subroutes */}
                        <Route path="certificates" element={<Navigate to="/certificates/templates" replace />} />
                        <Route path="certificates/templates" element={<CertificateTemplatesPage />} />
                        <Route path="certificates/generate" element={<CertificateGeneratePage />} />
                        <Route path="certificates/history" element={<CertificateHistoryPage />} />

                        {/* Appraisals Subroutes */}
                        <Route path="appraisals" element={<Navigate to="/appraisals/reviews" replace />} />
                        <Route path="appraisals/cycles" element={<AppraisalCyclesPage />} />
                        <Route path="appraisals/reviews" element={<PerformancePage />} />
                        <Route path="appraisals/reports" element={<ReportsPage />} />

                        {/* Administration Subroutes */}
                        <Route path="administration" element={<Navigate to="/users" replace />} />
                        <Route path="users" element={<UsersPage />} />
                        <Route path="roles" element={<RolesPage />} />
                        <Route path="permissions" element={<PermissionsPage />} />
                        <Route path="roles/permissions" element={<PermissionsPage />} />
                        <Route path="audit-logs" element={<AuditLogsPage />} />

                        {/* Profile & Secondary Pages */}
                        <Route path="profile" element={<ProfilePage />} />
                        <Route path="attendance" element={<AttendancePage />} />
                        <Route path="leave" element={<LeaveManagementPage />} />
                        <Route path="payroll" element={<PayrollPage />} />
                        <Route path="payroll/fnf" element={<FnfPage />} />
                        {/* Projects: the fixed sub-pages before the project detail route. */}
                        <Route path="projects" element={<ProjectListPage />} />
                        <Route path="projects/clients" element={<ClientListPage />} />
                        <Route path="projects/timesheets" element={<TimesheetPage />} />
                        <Route path="projects/approvals" element={<TimesheetApprovalsPage />} />
                        <Route path="projects/:id" element={<ProjectDetailPage />} />
                        {/* Billing: the wizard before the invoice detail route. */}
                        <Route path="billing/invoices" element={<InvoiceListPage />} />
                        <Route path="billing/invoices/new" element={<NewInvoicePage />} />
                        <Route path="billing/invoices/:id" element={<InvoiceDetailPage />} />
                        <Route path="billing/credit-notes" element={<CreditNoteListPage />} />
                        <Route path="billing/receivables" element={<ReceivablesPage />} />
                        <Route path="performance" element={<PerformancePage />} />
                        <Route path="reports" element={<ReportsPage />} />
                        <Route path="team" element={<TeamPage />} />
                        <Route path="settings" element={<SettingsPage />} />
                        <Route path="notifications" element={<NotificationPage />} />
                        {/*
                          A component gallery is a development surface, not a
                          product page. It was in the production route table and
                          reachable by URL; I had earlier exempted it from the
                          fabricated-defaults guard, which silenced the symptom
                          without asking why it was routed at all.
                        */}
                        {envConfig.showDemoCredentials && (
                          <Route path="design-system" element={<DesignSystemPage />} />
                        )}
                        <Route path="403" element={<ForbiddenPage />} />
                        <Route path="forbidden" element={<ForbiddenPage />} />
                        <Route path="loading" element={<LoadingPage />} />
                        <Route path="*" element={<NotFoundPage />} />
                      </Route>
                    </Routes>
                  </Suspense>
                </BrowserRouter>
              </NotificationProvider>
            </ConfirmProvider>
          </ToastProvider>
          </AuthProvider>
        </ThemeProvider>
      </StoreProvider>
    </QueryClientProvider>
  </ErrorBoundary>
  );
}
