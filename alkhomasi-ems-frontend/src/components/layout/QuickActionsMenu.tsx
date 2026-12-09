import React, { useState } from 'react';
import { envConfig } from '../../config/env.config';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  UserPlus,
  CalendarPlus,
  Clock,
  IndianRupee,
  Award,
  ChevronDown,
  Sparkles,
} from 'lucide-react';
import { Button } from '../ui/Button';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { useEscapeKey } from '../hooks/useEscapeKey';

export const QuickActionsMenu: React.FC = () => {
  const navigate = useNavigate();
  const { hasPermission, canAccessRoute } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  useEscapeKey(isOpen, () => setIsOpen(false));

  /*
   * Each action is offered only to someone who can carry it out. They were
   * shown to every role, so an Employee was offered "Add Employee" and
   * "Process Payroll" and landed on a page that refused them.
   */
  const actions = [
    {
      label: 'Add Employee',
      icon: UserPlus,
      path: '/employees',
      desc: 'Onboard a new staff member',
      permission: PERMISSIONS.EMPLOYEES_CREATE,
    },
    {
      label: 'Apply for Leave',
      icon: CalendarPlus,
      path: '/leave',
      desc: 'Submit a leave application',
      permission: PERMISSIONS.LEAVE_APPLY,
    },
    {
      label: 'Log Attendance',
      icon: Clock,
      path: '/attendance',
      desc: 'Clock in or out, or claim overtime',
      permission: PERMISSIONS.ATTENDANCE_CLOCK,
    },
    {
      label: 'Process Payroll',
      icon: IndianRupee,
      path: '/payroll',
      desc: 'Generate and process the monthly run',
      permission: PERMISSIONS.PAYROLL_MANAGE,
    },
    {
      label: 'New Review Cycle',
      icon: Award,
      path: '/appraisals/cycles',
      desc: 'Start a staff evaluation cycle',
      permission: PERMISSIONS.PERFORMANCE_MANAGE,
    },
  ].filter((act) => (!act.permission || hasPermission(act.permission)) && canAccessRoute(act.path));

  if (actions.length === 0) return null;

  const handleAction = (path: string) => {
    setIsOpen(false);
    navigate(path);
  };

  return (
    <div className="relative">
      <Button
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Quick Action"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        size="sm"
        className="gap-1.5 text-xs font-bold shadow-xs cursor-pointer bg-primary text-primary-foreground hover:bg-primary/90"
      >
        <Plus className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Quick Action</span>
        <ChevronDown className={`h-3 w-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </Button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <div className="absolute right-0 mt-2 w-64 rounded-2xl border border-border bg-card p-2 shadow-2xl z-50 animate-in fade-in zoom-in-95">
            <div className="px-3 py-1.5 border-b border-border/80 mb-1 flex items-center justify-between">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground">
                {envConfig.appTitle} Quick Operations
              </span>
              <Sparkles className="h-3.5 w-3.5 text-primary" />
            </div>

            <div className="space-y-1">
              {actions.map((act) => {
                const Icon = act.icon;
                return (
                  <button
                    key={act.label}
                    onClick={() => handleAction(act.path)}
                    className="w-full text-left p-2 rounded-xl hover:bg-accent/80 transition-colors flex items-center gap-2.5 group cursor-pointer"
                  >
                    <div className="h-7 w-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-foreground group-hover:text-primary transition-colors">
                        {act.label}
                      </p>
                      <p className="text-[10px] text-muted-foreground truncate">{act.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
