import React from 'react';
import { generatedAvatar } from '../../utils/avatar';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, ArrowLeft, Home } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { useAuth } from '../../context/AuthContext';

export const ForbiddenPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser } = useAuth();

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4 sm:p-6 bg-background text-foreground transition-colors">
      <div className="max-w-md w-full text-center space-y-6">
        {/* Lock / Shield Icon */}
        <div className="relative inline-block">
          <div className="h-24 w-24 rounded-3xl bg-amber-500/10 text-amber-500 border border-amber-500/20 flex items-center justify-center mx-auto shadow-xl">
            <ShieldAlert className="h-12 w-12 text-amber-500 motion-safe:animate-pulse" />
          </div>
          <span className="absolute -bottom-2 -right-2 px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-600 text-white shadow-md border border-white dark:border-slate-900">
            403
          </span>
        </div>

        {/* Heading */}
        <div className="space-y-2">
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
            Access Forbidden
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            Your role does not include access to this page. If you need it for your work, ask an administrator to review your role.
          </p>
        </div>

        {/* Active Context Card */}
        <div className="p-4 rounded-xl border border-border bg-card/80 text-left space-y-2 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
              Current Session Context
            </span>
            <Badge variant="warning" className="text-[10px] font-bold">
              Restricted Mode
            </Badge>
          </div>
          <div className="flex items-center gap-3 pt-1">
            <img
              src={generatedAvatar(currentUser?.name)}
              alt=""
              className="h-9 w-9 rounded-full object-cover border border-border"
            />
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-foreground truncate">{currentUser?.name || '—'}</p>
              <p className="text-[11px] text-muted-foreground">{currentUser?.email || '—'}</p>
            </div>
            {currentUser?.role && (
              <Badge variant="outline" className="text-xs font-semibold">
                {currentUser.role}
              </Badge>
            )}
          </div>
        </div>

        {/*
          The "Switch Role Context to Bypass" panel was removed.

          It listed every role including Super Admin and invited the user to
          bypass the restriction they had just hit. Selecting one changed
          nothing — the server enforces from the token — but a control labelled
          "bypass" on a 403 page is alarming to anyone who finds it and useless
          to everyone else.
        */}

        {/* Action Buttons */}
        <div className="flex items-center justify-center gap-3">
          <Button variant="outline" onClick={() => navigate(-1)} className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            Go Back
          </Button>
          <Button onClick={() => navigate('/')} className="gap-2">
            <Home className="h-4 w-4" />
            Return Home
          </Button>
        </div>
      </div>
    </div>
  );
};
