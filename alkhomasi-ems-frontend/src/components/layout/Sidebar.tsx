import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useOverlayLayer } from '../hooks/useOverlayLayer';
import { envConfig } from '../../config/env.config';
import { generatedAvatar } from '../../utils/avatar';
import { NavLink, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  Briefcase,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,

  Moon,
  Sun,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { getDynamicNavigation, NavItem, NavSubItem } from '../../config/navigation';
import { cn } from '../../lib/utils';
import { Badge } from '../ui/Badge';
import { getSystemSettingsSync, SETTINGS_UPDATED_EVENT } from '../../services/settings.service';
import type { SystemSettingsData } from '../../types/settings';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { activeChildPath, isWithin } from './navMatch';

// Reflects the actual build mode instead of always claiming "Production".
const buildEnvironmentLabel =
  import.meta.env.MODE === 'production'
    ? 'Production'
    : import.meta.env.MODE.charAt(0).toUpperCase() + import.meta.env.MODE.slice(1);

interface SidebarProps {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  isCollapsed,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile,
}) => {
  const { currentUser } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();

  const [orgSettings, setOrgSettings] = useState(() => getSystemSettingsSync().organization);

  useEffect(() => {
    const handleSettingsUpdate = (event: Event) => {
      const e = event as CustomEvent<Partial<Pick<SystemSettingsData, 'organization'>> | null>;
      if (e.detail?.organization) {
        setOrgSettings(e.detail.organization);
      }
    };
    window.addEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdate);
    return () => window.removeEventListener(SETTINGS_UPDATED_EVENT, handleSettingsUpdate);
  }, []);

  // A single real organisation; there is no multi-workspace backend to switch between.
  const brandName = orgSettings.companyName?.trim() || envConfig.appTitle;

  // User Menu Popover in Bottom Footer
  const [showUserMenu, setShowUserMenu] = useState(false);

  // Submenu Expansion States
  const [openSubMenus, setOpenSubMenus] = useState<Record<string, boolean>>({});

  // Navigation Filter Query
  const [searchQuery, setSearchQuery] = useState('');

  // Dynamic Navigation items based on current role
  /*
   * The server's answer for this user, not the compiled-in matrix. Without it
   * the sidebar fell back to `getRolePermissionsMatrix()` and rendered by the
   * defaults regardless of what the stored matrix said.
   */
  const navGroups = useMemo(
    () => getDynamicNavigation(currentUser?.role, currentUser?.permissions),
    [currentUser?.role, currentUser?.permissions]
  );
  const navItems = useMemo(() => navGroups[0]?.items || [], [navGroups]);

  // Automatically open parent submenu if child route is active
  useEffect(() => {
    navItems.forEach((item: NavItem) => {
      if (item.children && item.children.length > 0) {
        const isChildActive = activeChildPath(item.children, location.pathname) !== null;
        if (isChildActive) {
          setOpenSubMenus((prev) => ({
            ...prev,
            [item.id]: true,
          }));
        }
      }
    });
  }, [location.pathname, navItems]);

  // Keyboard shortcut (⌘[ or Ctrl+[ to toggle sidebar collapse)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea') return;

      if ((e.metaKey || e.ctrlKey) && e.key === '[') {
        e.preventDefault();
        onToggleCollapse();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onToggleCollapse]);

  // Close mobile navigation drawer on route change only (handler read via ref,
  // so a new onCloseMobile identity never closes the drawer by itself).
  const onCloseMobileRef = useRef(onCloseMobile);
  useLayoutEffect(() => {
    onCloseMobileRef.current = onCloseMobile;
  });
  useEffect(() => {
    onCloseMobileRef.current();
  }, [location.pathname]);

  // Mobile drawer is a modal layer: Escape closes, focus moves in and back.
  const mobilePanelRef = useRef<HTMLDivElement>(null);
  useOverlayLayer(isMobileOpen, onCloseMobile, mobilePanelRef);
  useEscapeKey(showUserMenu, () => setShowUserMenu(false));

  // Toggle sub menu manually
  const toggleSubMenu = (itemId: string, e?: React.MouseEvent, collapsed = false) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    // A collapsed rail has no room for a submenu: expand it and open the group,
    // rather than toggling a list nobody can see.
    if (collapsed) {
      onToggleCollapse();
      setOpenSubMenus((prev) => ({ ...prev, [itemId]: true }));
      return;
    }
    setOpenSubMenus((prev) => ({
      ...prev,
      [itemId]: !prev[itemId],
    }));
  };

  // Filter items if user searches in sidebar
  const filteredNavItems = navItems.filter((item: NavItem) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const parentMatches =
      item.name.toLowerCase().includes(q) || item.description?.toLowerCase().includes(q);
    const childMatches = item.children?.some((child: NavSubItem) => child.name.toLowerCase().includes(q));
    return parentMatches || childMatches;
  });

  const renderSidebarContent = (isMobile = false) => {
    const collapsed = isMobile ? false : isCollapsed;

    return (
      <div className="flex flex-col h-full bg-card text-card-foreground border-r border-border select-none relative transition-colors duration-200">
        {/* 1. Brand Header */}
        <div className="h-16 px-3 flex items-center justify-between border-b border-border/80 shrink-0 gap-2 bg-muted/20">
          {!collapsed ? (
            <div className="flex-1 min-w-0 flex items-center gap-2.5 p-1.5">
              <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-indigo-600 via-indigo-700 to-violet-800 text-white flex items-center justify-center font-bold text-xs shadow-xs shrink-0 ring-1 ring-white/20">
                <Briefcase className="h-4 w-4 text-white" />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="font-bold text-xs text-foreground truncate tracking-tight" title={brandName}>
                  {brandName}
                </span>
                <span className="text-[10px] text-muted-foreground font-medium truncate">
                  {brandName === envConfig.appTitle ? buildEnvironmentLabel : `${envConfig.appTitle} · ${buildEnvironmentLabel}`}
                </span>
              </div>
            </div>
          ) : (
            /* Collapsed Brand Icon */
            <div className="flex items-center justify-center w-full">
              <div
                className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-600 via-indigo-700 to-violet-800 text-white flex items-center justify-center font-bold text-xs shadow-xs cursor-pointer hover:scale-105 transition-transform ring-1 ring-white/20"
                onClick={onToggleCollapse}
                title="Expand sidebar"
              >
                <Briefcase className="h-5 w-5 text-white" />
              </div>
            </div>
          )}

          {/* Sidebar Collapse Trigger */}
          {isMobile ? (
            <button
              onClick={onCloseMobile}
              className="p-1.5 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
              aria-label="Close mobile menu"
            >
              <X className="h-5 w-5" />
            </button>
          ) : (
            !collapsed && (
              <button
                onClick={onToggleCollapse}
                className="p-1.5 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer shrink-0"
                title="Collapse Sidebar (⌘[)"
                aria-label="Collapse Sidebar"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            )
          )}
        </div>

        {/* 2. Search Navigation Filter */}
        {!collapsed && (
          <div className="px-3 pt-3 pb-1 shrink-0">
            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                placeholder="Search navigation..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-muted/40 border border-input/60 rounded-xl pl-8 pr-7 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary focus:bg-background transition-all placeholder:text-muted-foreground/70"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                  aria-label="Clear navigation search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* 3. Enterprise Navigation Menu */}
        <nav aria-label="Main Navigation" className="flex-1 overflow-y-auto px-2 py-3 space-y-1.5 scrollbar-thin scrollbar-thumb-border">
          {filteredNavItems.map((item: NavItem) => {
            const hasChildren = item.children && item.children.length > 0;

            const activeChild = hasChildren ? activeChildPath(item.children, location.pathname) : null;
            const isChildActive = activeChild !== null;

            const isDirectActive = item.path ? isWithin(location.pathname, item.path) : false;

            const isParentActive = isDirectActive || isChildActive;
            const isSubOpen = !!openSubMenus[item.id] || isChildActive;

            const IconComponent = item.icon;

            return (
              <div key={item.id} className="relative group">
                {/* Single Item with direct path (e.g., Dashboard, Profile) */}
                {!hasChildren && item.path ? (
                  <NavLink
                    to={item.path}
                    end={item.path === '/'}
                    aria-label={collapsed ? item.name : undefined}
                    aria-current={isDirectActive ? 'page' : undefined}
                    onClick={() => {
                      if (isMobile) onCloseMobile();
                    }}
                    className={() =>
                      cn(
                        'flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all duration-150 relative cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isDirectActive
                          ? 'bg-primary/10 text-primary dark:bg-primary/20 dark:text-primary-foreground font-bold shadow-2xs'
                          : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground'
                      )
                    }
                  >
                    {isDirectActive && (
                      <motion.span
                        layoutId="activeNavIndicator"
                        className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-primary shadow-xs"
                        transition={{ type: 'spring', stiffness: 350, damping: 30 }}
                      />
                    )}

                    <IconComponent
                      className={cn(
                        'h-4 w-4 shrink-0 transition-transform duration-200',
                        isDirectActive
                          ? 'text-primary dark:text-primary-foreground scale-110'
                          : 'text-muted-foreground group-hover:text-foreground'
                      )}
                    />

                    {!collapsed && <span className="truncate flex-1">{item.name}</span>}
                  </NavLink>
                ) : (
                  /* Nested Expandable Item (Employees, Trainees, Certificates, Appraisals, Administration) */
                  <div className="space-y-0.5">
                    <button
                      onClick={(e) => toggleSubMenu(item.id, e, collapsed)}
                      aria-expanded={collapsed ? false : isSubOpen}
                      aria-label={`${item.name} menu`}
                      className={cn(
                        'w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition-all duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isParentActive
                          ? 'bg-primary/10 text-primary font-bold dark:bg-primary/20 dark:text-primary-foreground'
                          : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground'
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <IconComponent
                          className={cn(
                            'h-4 w-4 shrink-0 transition-transform duration-200',
                            isParentActive
                              ? 'text-primary dark:text-primary-foreground scale-110'
                              : 'text-muted-foreground group-hover:text-foreground'
                          )}
                        />
                        {!collapsed && <span className="truncate">{item.name}</span>}
                      </div>

                      {!collapsed && (
                        <ChevronDown
                          className={cn(
                            'h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 shrink-0 ml-1',
                            isSubOpen && 'rotate-180 text-primary font-bold'
                          )}
                        />
                      )}
                    </button>

                    {/* Submenu Children Items */}
                    {!collapsed && (
                      <AnimatePresence initial={false}>
                        {isSubOpen && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.2, ease: 'easeInOut' }}
                            className="overflow-hidden pl-7 pr-1 space-y-1 my-1 border-l-2 border-border/70 ml-4"
                          >
                            {item.children?.map((child: NavSubItem) => {
                              const isSubActive = activeChild === child.path;
                              const SubIcon = child.icon;

                              return (
                                <NavLink
                                  key={child.id}
                                  to={child.path}
                                  aria-current={isSubActive ? 'page' : undefined}
                                  onClick={() => {
                                    if (isMobile) onCloseMobile();
                                  }}
                                  className={cn(
                                    'flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all truncate cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    isSubActive
                                      ? 'text-primary font-bold bg-primary/15 dark:bg-primary/25 shadow-2xs'
                                      : 'text-muted-foreground hover:text-foreground hover:bg-accent/60'
                                  )}
                                >
                                  {SubIcon && (
                                    <SubIcon
                                      className={cn(
                                        'h-3.5 w-3.5 shrink-0',
                                        isSubActive ? 'text-primary' : 'text-muted-foreground'
                                      )}
                                    />
                                  )}
                                  <span className="truncate">{child.name}</span>
                                </NavLink>
                              );
                            })}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    )}
                  </div>
                )}

                {/* Collapsed Tooltip */}
                {collapsed && (
                  <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2 px-3 py-2 bg-popover text-popover-foreground border border-border shadow-2xl rounded-xl text-xs whitespace-nowrap z-50 pointer-events-none hidden group-hover:flex flex-col gap-1 animate-in fade-in zoom-in-95">
                    <span className="font-bold text-foreground">{item.name}</span>
                    {hasChildren && (
                      <div className="border-t border-border pt-1 space-y-0.5">
                        {item.children?.map((c: NavSubItem) => (
                          <p key={c.id} className="text-[10px] text-muted-foreground">
                            • {c.name}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* 4. Bottom Footer with Active User Profile & Quick Theme/Role Selector */}
        <div className="p-2.5 border-t border-border/80 bg-muted/20 shrink-0 space-y-2">
          {collapsed && (
            <button
              onClick={onToggleCollapse}
              className="w-full flex items-center justify-center p-2 rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
              title="Expand Sidebar (⌘[)"
              aria-label="Expand Sidebar"
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
          )}

          <div className="relative">
            <button
              onClick={() => setShowUserMenu(!showUserMenu)}
              aria-label={collapsed ? 'Your account' : undefined}
              aria-haspopup="menu"
              aria-expanded={showUserMenu}
              className={cn(
                'w-full flex items-center gap-2.5 p-1.5 rounded-xl transition-all cursor-pointer text-left group hover:bg-accent/80',
                showUserMenu && 'bg-accent'
              )}
            >
              <div className="relative shrink-0">
                <img
                  src={generatedAvatar(currentUser?.name)}
                  alt=""
                  className="h-8 w-8 rounded-full object-cover border border-border/80 shadow-2xs group-hover:scale-105 transition-transform"
                />
                <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-card" />
              </div>

              {!collapsed && (
                <div className="flex-1 min-w-0 flex items-center justify-between">
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-bold text-foreground truncate leading-tight">
                      {currentUser?.name || '—'}
                    </span>
                    <span className="text-[10px] text-muted-foreground truncate">
                      {currentUser?.email || ''}
                    </span>
                  </div>
                  {currentUser?.role && (
                    <Badge variant="outline" className="text-[9px] px-1.5 py-0 font-semibold shrink-0 ml-1">
                      {currentUser.role}
                    </Badge>
                  )}
                </div>
              )}
            </button>

            {/* User Controls Popover */}
            {showUserMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowUserMenu(false)} />
                <div className="absolute bottom-full left-0 mb-2 w-64 rounded-2xl border border-border bg-popover p-2 shadow-2xl z-50 animate-in fade-in zoom-in-95">
                  <div className="px-2.5 py-2 border-b border-border mb-1">
                    <p className="text-xs font-extrabold text-popover-foreground">{currentUser?.name || '—'}</p>
                    <p className="text-[10px] text-muted-foreground">{currentUser?.email || ''}</p>
                  </div>

                  {/*
                    The role-context switcher was removed here too. It listed
                    every role including Super Admin to any signed-in user and
                    did nothing when selected.
                  */}

                  <div className="border-t border-border pt-1.5 mt-1">
                    <button
                      onClick={() => {
                        toggleTheme();
                        setShowUserMenu(false);
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 text-xs text-popover-foreground hover:bg-accent rounded-xl transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        {theme === 'dark' ? (
                          <Sun className="h-3.5 w-3.5 text-amber-400" />
                        ) : (
                          <Moon className="h-3.5 w-3.5 text-slate-700" />
                        )}
                        <span>{theme === 'dark' ? 'Light Theme' : 'Dark Theme'}</span>
                      </div>
                      <span className="text-[10px] text-muted-foreground capitalize">{theme}</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden lg:block fixed left-0 top-0 bottom-0 z-30 transition-all duration-300 ease-in-out',
          isCollapsed ? 'w-16' : 'w-64'
        )}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {isMobileOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
              onClick={onCloseMobile}
              aria-hidden="true"
            />

            <motion.div
              ref={mobilePanelRef}
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              tabIndex={-1}
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 250 }}
              className="relative w-72 max-w-[85vw] h-full shadow-2xl z-10 focus:outline-none"
            >
              {renderSidebarContent(true)}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
});

Sidebar.displayName = 'Sidebar';
