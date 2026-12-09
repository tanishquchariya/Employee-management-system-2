import React, { useState, useEffect } from 'react';
import { envConfig } from '../../config/env.config';
import { generatedAvatar } from '../../utils/avatar';
import { useNavigate } from 'react-router-dom';
import {
  Menu,
  Sun,
  Moon,
  Monitor,
  Bell,
  Search,
  UserCheck,
  AlertTriangle,
  Settings,
  User,
  KeyRound,
  LogOut,
  ChevronDown,
  Check,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useNotifications } from '../../context/NotificationContext';
import { toggleGlobalErrorState, isGlobalErrorStateActive } from '../../services/api/config';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { searchShortcutLabel } from './shortcut';
import { QuickActionsMenu } from './QuickActionsMenu';
import { GlobalSearchModal } from './GlobalSearchModal';
import { NotificationDropdown } from './NotificationDropdown';
import { useEscapeKey, isTypingTarget } from '../hooks/useEscapeKey';

interface HeaderProps {
  onOpenMobileNav: () => void;
}

export const Header: React.FC<HeaderProps> = React.memo(({ onOpenMobileNav }) => {
  const navigate = useNavigate();
  const { theme, themeMode, setThemeMode } = useTheme();
  const { currentUser, logout, canAccessRoute } = useAuth();
  const { unreadCount } = useNotifications();

  const [showThemeDropdown, setShowThemeDropdown] = useState(false);
  const [showProfileDropdown, setShowProfileDropdown] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const [isErrorMode, setIsErrorMode] = useState(isGlobalErrorStateActive());
  const [isSigningOut, setIsSigningOut] = useState(false);

  // Escape closes whichever menu is open.
  useEscapeKey(showThemeDropdown || showProfileDropdown || showNotifications, () => {
    setShowThemeDropdown(false);
    setShowProfileDropdown(false);
    setShowNotifications(false);
  });

  const handleToggleErrorMode = () => {
    const active = toggleGlobalErrorState();
    setIsErrorMode(active);
    window.dispatchEvent(new CustomEvent('ems-error-mode-toggled', { detail: active }));
  };

  // Keyboard shortcut listener for ⌘K or / to open Global Search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(document.activeElement)) return;

      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsSearchModalOpen(true);
      } else if (e.key === '/') {
        e.preventDefault();
        setIsSearchModalOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <>
      <header className="h-16 border-b border-border bg-card/85 backdrop-blur-md sticky top-0 z-20 px-4 lg:px-6 flex items-center justify-between gap-3 shadow-2xs">
        {/* Left section: Mobile menu trigger & Global Search Bar */}
        <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0 max-w-md">
          <Button
            variant="ghost"
            size="icon"
            onClick={onOpenMobileNav}
            className="lg:hidden h-9 w-9 shrink-0"
            aria-label="Open sidebar"
          >
            <Menu className="h-5 w-5" />
          </Button>

          {/* Search Trigger Button */}
          <button
            onClick={() => setIsSearchModalOpen(true)}
            className="w-full min-w-0 flex items-center justify-between bg-muted/50 hover:bg-muted/80 border border-input/80 rounded-full pl-3.5 pr-2.5 py-1.5 text-xs text-muted-foreground transition-all cursor-pointer group shadow-2xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Search className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
              <span className="truncate font-medium hidden sm:inline">Search employees, departments, records...</span>
              <span className="truncate font-medium sm:hidden">Search...</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <kbd className="hidden sm:inline-block text-[10px] font-mono bg-card px-1.5 py-0.5 rounded border border-border text-muted-foreground">
                {searchShortcutLabel}
              </kbd>
            </div>
          </button>
        </div>

        {/* Right section: Quick Controls, Notifications, Profile */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Quick Actions Dropdown */}
          <QuickActionsMenu />

          {/*
            Error-simulation toggle — a DEVELOPMENT aid.

            This shipped in the production header, so any user could switch the
            application into a state that forces failures, and would then see
            errors with no way to understand why. It is the reason a Reports CSV
            export surfaced a bare "QA Error" toast during testing.

            Gated behind the same flag as the demo credentials: hidden unless
            explicitly enabled, and ignored entirely in a production build.
          */}
          {envConfig.showDemoCredentials && (
          <button
            onClick={handleToggleErrorMode}
            className={`hidden xl:flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-full border transition-all cursor-pointer ${
              isErrorMode
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30 animate-pulse'
                : 'bg-muted/60 text-muted-foreground border-border hover:bg-accent'
            }`}
            title="Toggle simulated error state for testing error handling"
          >
            <AlertTriangle className="h-3.5 w-3.5" />
            <span>{isErrorMode ? 'Simulated errors: ON' : 'Simulate errors'}</span>
          </button>
          )}

          {/* Current role (display only; authorisation comes from the server). On phones the account menu shows it. */}
          {currentUser?.role && (
            <div
              className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-input bg-card text-xs font-medium shadow-2xs"
              title={`Signed in as ${currentUser.role}`}
            >
              <UserCheck className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
              <span className="text-muted-foreground">Role:</span>
              <strong className="font-bold text-foreground truncate max-w-[100px]">
                {currentUser.role}
              </strong>
            </div>
          )}

          {/* Theme Dropdown */}
          <div className="relative">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setShowThemeDropdown(!showThemeDropdown);
                setShowProfileDropdown(false);
                setShowNotifications(false);
              }}
              aria-label="Select Theme Mode"
              aria-haspopup="menu"
              aria-expanded={showThemeDropdown}
              className="rounded-full h-9 w-9 focus-visible:ring-2 focus-visible:ring-ring"
            >
              {themeMode === 'system' ? (
                <Monitor className="h-4 w-4 text-primary" />
              ) : theme === 'dark' ? (
                <Moon className="h-4 w-4 text-indigo-400" />
              ) : (
                <Sun className="h-4 w-4 text-amber-500" />
              )}
            </Button>

            {showThemeDropdown && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowThemeDropdown(false)} />
                <div className="absolute right-0 mt-2 w-44 rounded-2xl border border-border bg-popover p-1.5 shadow-2xl z-50 animate-in fade-in zoom-in-95">
                  <div className="px-3 py-1.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider border-b border-border/80 mb-1">
                    Theme Preference
                  </div>
                  {([
                    { mode: 'light', label: 'Light', icon: Sun, color: 'text-amber-500' },
                    { mode: 'dark', label: 'Dark', icon: Moon, color: 'text-indigo-400' },
                    { mode: 'system', label: 'System', icon: Monitor, color: 'text-sky-500' },
                  ] as const).map((item) => {
                    const IconComp = item.icon;
                    const isActive = themeMode === item.mode;
                    return (
                      <button
                        key={item.mode}
                        onClick={() => {
                          setThemeMode(item.mode);
                          setShowThemeDropdown(false);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium transition-colors flex items-center justify-between cursor-pointer ${
                          isActive
                            ? 'bg-primary/10 text-primary font-bold'
                            : 'hover:bg-accent text-popover-foreground'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <IconComp className={`h-4 w-4 ${item.color}`} />
                          <span>{item.label}</span>
                        </div>
                        {isActive && <Check className="h-3.5 w-3.5 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {/* Notifications Dropdown */}
          <div className="relative">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setShowNotifications(!showNotifications);
                setShowProfileDropdown(false);
              }}
              className="relative rounded-full h-9 w-9 cursor-pointer"
              aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
              aria-haspopup="dialog"
              aria-expanded={showNotifications}
            >
              <Bell className="h-4 w-4 text-foreground" />
              {unreadCount > 0 && (
                <>
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-500 motion-safe:animate-ping" />
                  <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-500" />
                </>
              )}
            </Button>

            <NotificationDropdown
              isOpen={showNotifications}
              onClose={() => setShowNotifications(false)}
            />
          </div>

          {/* Profile Dropdown */}
          <div className="relative">
            <button
              onClick={() => {
                setShowProfileDropdown(!showProfileDropdown);
                setShowNotifications(false);
                setShowThemeDropdown(false);
              }}
              aria-label="Account menu"
              aria-haspopup="menu"
              aria-expanded={showProfileDropdown}
              className="shrink-0 flex items-center gap-2 p-1 rounded-full hover:bg-accent transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <img
                src={generatedAvatar(currentUser?.name)}
                alt=""
                className="h-8 w-8 shrink-0 rounded-full object-cover border border-border shadow-2xs"
              />
              <ChevronDown className="h-3 w-3 text-muted-foreground hidden sm:inline-block" />
            </button>

            {showProfileDropdown && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowProfileDropdown(false)} />
                <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-border bg-popover p-2 shadow-2xl z-50 animate-in fade-in zoom-in-95">
                  {/* User Profile Card Summary */}
                  <div className="p-3 bg-muted/40 rounded-xl border border-border/60 mb-2 space-y-1">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={generatedAvatar(currentUser?.name)}
                        alt=""
                        className="h-9 w-9 rounded-full object-cover border border-border"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-foreground truncate">
                          {currentUser?.name || '—'}
                        </p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          {currentUser?.email || ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-2 border-t border-border/50 text-[10px]">
                      <span className="text-muted-foreground font-medium">Role:</span>
                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 font-bold">
                        {currentUser?.role || '—'}
                      </Badge>
                    </div>
                  </div>

                  {/* Menu Links */}
                  <div className="space-y-0.5 text-xs font-medium">
                    <button
                      onClick={() => {
                        setShowProfileDropdown(false);
                        navigate('/profile');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-popover-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                    >
                      <User className="h-4 w-4 text-muted-foreground" />
                      <span>My Profile</span>
                    </button>

                    {/* Only for those who may open it; offered to everyone, it led most roles to 403. */}
                    {canAccessRoute('/settings') && (
                      <button
                        onClick={() => {
                          setShowProfileDropdown(false);
                          navigate('/settings');
                        }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-popover-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                      >
                        <Settings className="h-4 w-4 text-muted-foreground" />
                        <span>System Settings</span>
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setShowProfileDropdown(false);
                        navigate('/change-password');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-popover-foreground hover:bg-accent transition-colors cursor-pointer text-left"
                    >
                      <KeyRound className="h-4 w-4 text-muted-foreground" />
                      <span>Change Password</span>
                    </button>

                  </div>

                  {/* Sign Out Action */}
                  <div className="border-t border-border mt-2 pt-1.5">
                    <button
                      disabled={isSigningOut}
                      onClick={async () => {
                        if (isSigningOut) return;
                        setIsSigningOut(true);
                        setShowProfileDropdown(false);
                        try {
                          await logout();
                        } finally {
                          setIsSigningOut(false);
                        }
                        navigate('/login');
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer text-left font-bold"
                    >
                      <LogOut className="h-4 w-4" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Global Search Command Modal */}
      <GlobalSearchModal
        isOpen={isSearchModalOpen}
        onClose={() => setIsSearchModalOpen(false)}
      />
    </>
  );
});

Header.displayName = 'Header';
