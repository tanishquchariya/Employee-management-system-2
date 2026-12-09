import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileQuestion, Home, ArrowLeft, Search, LayoutDashboard, Users, Calendar, ShieldCheck } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useAuth } from '../../context/AuthContext';

export const NotFoundPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const { canAccessRoute } = useAuth();

  const quickLinks = [
    { name: 'Dashboard', path: '/', icon: LayoutDashboard },
    { name: 'Employee Directory', path: '/employees', icon: Users },
    { name: 'Leave & Attendance', path: '/attendance', icon: Calendar },
    // Was 'Design System' — a development-only route that is not registered in
    // a normal build, so the 404 page offered a link straight back to itself.
    { name: 'Payroll', path: '/payroll', icon: ShieldCheck },
  ].filter((link) => canAccessRoute(link.path)); // never suggest a page this role is refused
  const canSearchDirectory = canAccessRoute('/employees');

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    // The directory opens filtered by what was typed (it used to ignore it).
    if (searchQuery.trim()) {
      navigate(`/employees?search=${encodeURIComponent(searchQuery.trim())}`);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center p-4 sm:p-6 bg-background text-foreground transition-colors">
      <div className="max-w-xl w-full text-center space-y-6">
        {/* Animated Badge & Icon */}
        <div className="relative inline-block">
          <div className="h-24 w-24 rounded-3xl bg-gradient-to-tr from-primary/20 via-indigo-500/10 to-violet-500/20 text-primary border border-primary/20 flex items-center justify-center mx-auto shadow-xl">
            <FileQuestion className="h-12 w-12 text-primary motion-safe:animate-pulse" />
          </div>
          <span className="absolute -bottom-2 -right-2 px-2.5 py-0.5 rounded-full text-xs font-black bg-red-500 text-white shadow-md border border-white dark:border-slate-900">
            404
          </span>
        </div>

        {/* Heading & Subtitle */}
        <div className="space-y-2">
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl text-foreground">
            Page Not Found
          </h1>
          <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
            The page or workspace resource you are looking for has been moved, renamed, or does not exist in your organization’s context.
          </p>
        </div>

        {/* Inline Search Bar */}
        {canSearchDirectory && (
        <form onSubmit={handleSearch} className="max-w-md mx-auto relative" role="search">
          <Search className="absolute left-3.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search employees by name, code or email"
            aria-label="Search employees"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-card border border-input rounded-xl pl-10 pr-24 py-2 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary shadow-xs"
          />
          <Button
            type="submit"
            size="sm"
            className="absolute right-1 top-1 bottom-1 text-xs px-3 rounded-lg"
          >
            Search
          </Button>
        </form>
        )}

        {/* Action Buttons */}
        <div className="flex items-center justify-center gap-3 pt-2">
          <Button variant="outline" onClick={() => navigate(-1)} className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            Go Back
          </Button>
          <Button onClick={() => navigate('/')} className="gap-2 shadow-md">
            <Home className="h-4 w-4" />
            Dashboard
          </Button>
        </div>

        {/* Quick Route Suggestions */}
        <div className="pt-6 border-t border-border/80">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-3">
            Popular Navigation Hubs
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {quickLinks.map((link) => {
              const LinkIcon = link.icon;
              return (
                <button
                  key={link.path}
                  onClick={() => navigate(link.path)}
                  className="flex items-center gap-2 p-2.5 rounded-xl border border-border/80 bg-card hover:bg-accent/80 hover:border-primary/40 text-xs font-medium text-foreground transition-all cursor-pointer group text-left"
                >
                  <LinkIcon className="h-4 w-4 text-primary shrink-0 group-hover:scale-110 transition-transform" />
                  <span className="truncate">{link.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
