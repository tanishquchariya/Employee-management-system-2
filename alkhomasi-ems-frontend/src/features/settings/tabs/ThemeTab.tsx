import React, { useState } from 'react';
import { Palette, Sun, Moon, Monitor, LayoutGrid, Check, Sparkles, Save, Eye } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { ThemeSettings } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { useTheme } from '../../../context/ThemeContext';
import { errorMessage } from '../../../lib/errorHandler';

interface ThemeTabProps {
  data: ThemeSettings;
  onSave: (data: ThemeSettings) => Promise<void>;
}

export const ThemeTab: React.FC<ThemeTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const { themeMode, setThemeMode } = useTheme();
  const [form, setForm] = useState<ThemeSettings>({ ...data, mode: themeMode });
  const [isSaving, setIsSaving] = useState(false);

  const accentColors = [
    { name: 'indigo', label: 'Indigo Velvet', bg: 'bg-indigo-600', ring: 'ring-indigo-600' },
    { name: 'blue', label: 'Classic Blue', bg: 'bg-blue-600', ring: 'ring-blue-600' },
    { name: 'emerald', label: 'Emerald Mint', bg: 'bg-emerald-600', ring: 'ring-emerald-600' },
    { name: 'rose', label: 'Rose Gold', bg: 'bg-rose-600', ring: 'ring-rose-600' },
    { name: 'violet', label: 'Royal Violet', bg: 'bg-violet-600', ring: 'ring-violet-600' },
  ] as const;

  const handleModeChange = (mode: 'light' | 'dark' | 'system') => {
    setForm((p) => ({ ...p, mode }));
    setThemeMode(mode);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave(form);
      addToast({
        title: 'Theme Saved',
        message: 'Visual theme and layout density preferences updated.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Failed to save theme settings.'),
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card className="border-border shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <Palette className="h-4 w-4 text-primary" />
              Theme & Interface Branding
            </CardTitle>
            <CardDescription>
              Customize color schemes, layout contrast, density, and display behavior
            </CardDescription>
          </div>

          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Theme'}
          </Button>
        </CardHeader>

        <CardContent className="space-y-6 text-xs">
          {/* Appearance Mode */}
          <div className="space-y-3">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Eye className="h-3.5 w-3.5 text-primary" /> System Canvas Mode
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div
                onClick={() => handleModeChange('light')}
                className={`p-4 rounded-2xl border cursor-pointer transition-all flex items-center justify-between ${
                  form.mode === 'light'
                    ? 'border-primary bg-primary/5 ring-2 ring-primary font-bold shadow-xs'
                    : 'bg-card border-border hover:bg-muted/30'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-500">
                    <Sun className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-bold text-foreground">Light Mode</p>
                    <p className="text-[10px] text-muted-foreground">High contrast crisp theme</p>
                  </div>
                </div>
                {form.mode === 'light' && <Check className="h-4 w-4 text-primary" />}
              </div>

              <div
                onClick={() => handleModeChange('dark')}
                className={`p-4 rounded-2xl border cursor-pointer transition-all flex items-center justify-between ${
                  form.mode === 'dark'
                    ? 'border-primary bg-primary/5 ring-2 ring-primary font-bold shadow-xs'
                    : 'bg-card border-border hover:bg-muted/30'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-indigo-500/10 text-indigo-400">
                    <Moon className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-bold text-foreground">Dark Mode</p>
                    <p className="text-[10px] text-muted-foreground">Eye-friendly slate canvas</p>
                  </div>
                </div>
                {form.mode === 'dark' && <Check className="h-4 w-4 text-primary" />}
              </div>

              <div
                onClick={() => handleModeChange('system')}
                className={`p-4 rounded-2xl border cursor-pointer transition-all flex items-center justify-between ${
                  form.mode === 'system'
                    ? 'border-primary bg-primary/5 ring-2 ring-primary font-bold shadow-xs'
                    : 'bg-card border-border hover:bg-muted/30'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-sky-500/10 text-sky-500">
                    <Monitor className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-bold text-foreground">System Default</p>
                    <p className="text-[10px] text-muted-foreground">Sync with OS settings</p>
                  </div>
                </div>
                {form.mode === 'system' && <Check className="h-4 w-4 text-primary" />}
              </div>
            </div>
          </div>

          {/* Accent Color Palette */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-primary" /> Primary Accent Palette
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {accentColors.map((acc) => (
                <div
                  key={acc.name}
                  onClick={() => setForm((p) => ({ ...p, accentColor: acc.name }))}
                  className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-center gap-2.5 ${
                    form.accentColor === acc.name
                      ? 'border-primary bg-primary/10 ring-1 ring-primary font-bold'
                      : 'bg-card border-border hover:bg-muted/20'
                  }`}
                >
                  <div className={`h-4 w-4 rounded-full ${acc.bg} shrink-0`} />
                  <span className="text-xs font-bold text-foreground truncate">{acc.label}</span>
                </div>
              ))}
            </div>
          </div>

          {/* UI Layout Density */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <LayoutGrid className="h-3.5 w-3.5 text-primary" /> Information Density
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {([
                { key: 'comfortable', title: 'Comfortable', desc: 'Spacious padding & breathing room' },
                { key: 'compact', title: 'Compact', desc: 'High data density for quick scanning' },
                { key: 'spacious', title: 'Spacious', desc: 'Large touch targets & relaxed margins' },
              ] as const).map((d) => (
                <label
                  key={d.key}
                  className={`flex items-start gap-3 p-3.5 rounded-2xl border cursor-pointer transition-all ${
                    form.density === d.key
                      ? 'border-primary bg-primary/5 ring-1 ring-primary font-bold'
                      : 'bg-card border-border hover:bg-muted/20'
                  }`}
                >
                  <input
                    type="radio"
                    name="density"
                    checked={form.density === d.key}
                    onChange={() => setForm((p) => ({ ...p, density: d.key }))}
                    className="mt-0.5 text-primary focus:ring-primary h-4 w-4"
                  />
                  <div>
                    <p className="font-bold text-foreground">{d.title}</p>
                    <p className="text-[10px] text-muted-foreground">{d.desc}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Layout Behavior Toggles */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px]">
              Display & Animation Options
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="flex items-center justify-between p-3.5 rounded-2xl border bg-muted/20 hover:bg-muted/30 cursor-pointer">
                <div>
                  <p className="font-bold text-foreground">Display Company Logo in Header</p>
                  <p className="text-[11px] text-muted-foreground">Show organization branding icon alongside title</p>
                </div>
                <input
                  type="checkbox"
                  checked={form.showCompanyLogo}
                  onChange={(e) => setForm((p) => ({ ...p, showCompanyLogo: e.target.checked }))}
                  className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-2xl border bg-muted/20 hover:bg-muted/30 cursor-pointer">
                <div>
                  <p className="font-bold text-foreground">Enable Micro-Animations</p>
                  <p className="text-[11px] text-muted-foreground">Smooth transitions for modals, tabs, and alerts</p>
                </div>
                <input
                  type="checkbox"
                  checked={form.enableAnimations}
                  onChange={(e) => setForm((p) => ({ ...p, enableAnimations: e.target.checked }))}
                  className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                />
              </label>
            </div>
          </div>
        </CardContent>
      </Card>
    </form>
  );
};
