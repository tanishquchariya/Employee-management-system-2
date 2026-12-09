import React, { useState, useEffect } from 'react';
import { envConfig } from '../../config/env.config';
import { BrandMark } from '../ui/BrandMark';
import { Link, useLocation } from 'react-router-dom';
import {

  ShieldCheck,
  Sun,
  Moon,
  ArrowLeft,
  Lock,
  CheckCircle2,
  HelpCircle,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { Button } from '../ui/Button';
import { getSystemSettingsSync, SETTINGS_UPDATED_EVENT } from '../../services/settings.service';
import type { SystemSettingsData } from '../../types/settings';

interface AuthLayoutProps {
  children: React.ReactNode;
  title: string;
  subtitle: string;
  badge?: string;
}

export const AuthLayout: React.FC<AuthLayoutProps> = ({
  children,
  title,
  subtitle,
  badge,
}) => {
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();

  const [org, setOrg] = useState(() => getSystemSettingsSync().organization);

  useEffect(() => {
    const handleSettingsUpdate = (event: Event) => {
      const e = event as CustomEvent<Partial<Pick<SystemSettingsData, 'organization'>> | null>;
      if (e.detail?.organization) {
        setOrg(e.detail.organization);
      }
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdate);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdate);
  }, []);

  const badgeText = badge || `${org.companyName || envConfig.appTitle} Security Portal`;

  const { isAuthenticated, currentUser, mustChangePassword } = useAuth();
  const signedIn = isAuthenticated && !!currentUser;
  // Only pages that make sense from here: reset needs the emailed link, change needs a session.
  const authNavLinks = signedIn
    ? []
    : [
        { name: 'Sign In', path: '/login' },
        { name: 'Forgot Password', path: '/forgot-password' },
      ].filter((link) => link.path !== location.pathname);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col justify-between transition-colors relative overflow-hidden font-sans">
      {/* Subtle Background Glows */}
      <div className="absolute top-0 left-1/4 w-96 h-96 bg-primary/10 rounded-full blur-3xl pointer-events-none -z-10" />
      <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-violet-500/10 rounded-full blur-3xl pointer-events-none -z-10" />

      {/* Header Bar */}
      <header className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between border-b border-border/50">
        <Link to="/" className="flex items-center gap-2.5 group">
          <div>
            <div className="flex items-center gap-1.5">
              <BrandMark />
            </div>
            <p className="text-[10px] text-muted-foreground">Enterprise Workforce Identity</p>
          </div>
        </Link>

        {/* Quick Nav & Theme Toggle */}
        <div className="flex items-center gap-2">
          {/* A forced password change has nowhere to go back to. */}
          {signedIn && !mustChangePassword && (
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Back to Dashboard</span>
              <span className="sr-only sm:hidden">Back to Dashboard</span>
            </Link>
          )}

          <Button
            variant="outline"
            size="icon"
            onClick={toggleTheme}
            className="h-8 w-8 rounded-xl"
            aria-label="Toggle Theme"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-slate-700" />
            )}
          </Button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 flex items-center justify-center">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          {/* Left / Top Form Card */}
          <div
            className="ems-rise-in lg:col-span-7 bg-card text-card-foreground border border-border rounded-3xl p-6 sm:p-8 shadow-2xl relative"
          >
            {/* Top Security Badge */}
            <div className="flex items-center justify-between mb-6">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-primary/10 text-primary border border-primary/20">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{badgeText}</span>
              </div>
            </div>

            {/* Page Title & Subtitle */}
            <div className="space-y-1.5 mb-6">
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
                {title}
              </h1>
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                {subtitle}
              </p>
            </div>

            {/* Form Children */}
            {children}

            {/* Other sign-in pages */}
            {authNavLinks.length > 0 && (
            <div className="mt-8 pt-6 border-t border-border/80 text-center">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-3">
                Other options
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs">
                {authNavLinks.map((link) => {
                  const isActive = location.pathname === link.path;
                  return (
                    <Link
                      key={link.path}
                      to={link.path}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                        isActive
                          ? 'bg-primary text-primary-foreground shadow-xs font-bold'
                          : 'bg-muted/60 hover:bg-accent text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {link.name}
                    </Link>
                  );
                })}
              </div>
            </div>
            )}
          </div>

          {/* Right Showcase Panel (Desktop) */}
          <div className="hidden lg:block lg:col-span-5 space-y-6">
            <div className="p-6 rounded-3xl bg-gradient-to-br from-indigo-900/90 via-slate-900 to-violet-950 text-white border border-indigo-500/20 shadow-xl space-y-5 relative overflow-hidden">
              <div className="h-12 w-12 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 flex items-center justify-center text-indigo-300">
                <Lock className="h-6 w-6" />
              </div>

              <div className="space-y-2">
                <h3 className="text-xl font-extrabold tracking-tight">
                  Your account, protected
                </h3>
                <p className="text-xs text-indigo-200 leading-relaxed">
                  {envConfig.appTitle} protects organisational records with signed, revocable sessions, role-based permissions and an audit trail.
                </p>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-white/10 text-xs">
                <div className="flex items-center gap-2 text-indigo-100">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Sessions can be signed out from every device</span>
                </div>
                <div className="flex items-center gap-2 text-indigo-100">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Password strength is checked as you type</span>
                </div>
                <div className="flex items-center gap-2 text-indigo-100">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Every sign-in and change is recorded in the audit trail</span>
                </div>
              </div>

              {/* Decorative Accent */}
              <div className="absolute -right-6 -bottom-6 w-32 h-32 bg-primary/20 rounded-full blur-2xl pointer-events-none" />
            </div>

            {/* Support Note */}
            <div className="p-4 rounded-2xl border border-border bg-card/60 flex items-start gap-3 text-xs">
              <HelpCircle className="h-4 w-4 text-primary shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-foreground">Need Identity Assistance?</p>
                <p className="text-muted-foreground mt-0.5">
                  Contact HR Operations or IT Support
                  {/* Only the configured address; never a made-up one. */}
                  {org.primaryEmail ? <> at <span className="text-primary font-mono font-semibold">{org.primaryEmail}</span></> : '.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="w-full max-w-7xl mx-auto px-4 sm:px-6 py-4 border-t border-border/50 text-center text-xs text-muted-foreground flex flex-col sm:flex-row items-center justify-between gap-2">
        <p>© {new Date().getFullYear()} {org.legalName || org.companyName || envConfig.appTitle}. All rights reserved.</p>
        {/* Footer links removed: they looked clickable and led nowhere. */}
      </footer>
    </div>
  );
};
