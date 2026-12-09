import React, { useState } from 'react';
import { Settings2, Download, Upload, RotateCcw, Save, AlertTriangle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { GeneralConfig } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { errorMessage } from '../../../lib/errorHandler';

interface GeneralConfigTabProps {
  data: GeneralConfig;
  onSave: (data: GeneralConfig) => Promise<void>;
  onExport: () => Promise<void>;
  onImport: (jsonString: string) => Promise<void>;
  onReset: () => Promise<void>;
}

export const GeneralConfigTab: React.FC<GeneralConfigTabProps> = ({
  data,
  onSave,
  onExport,
  onImport,
  onReset,
}) => {
  const { addToast } = useToast();
  const [form, setForm] = useState<GeneralConfig>(data);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave(form);
      addToast({
        title: 'General Settings Saved',
        message: 'Localization, session timeouts, and maintenance options saved.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Failed to save general configuration.'),
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const json = event.target?.result as string;
        await onImport(json);
        addToast({
          title: 'System Restored',
          message: 'System settings imported from JSON backup successfully!',
          type: 'success',
        });
      } catch (err) {
        addToast({ title: 'Import Failed', message: errorMessage(err, 'Invalid JSON file.'), type: 'error' });
      }
    };
    reader.readAsText(file);
  };

  const handleResetClick = async () => {
    if (confirm('DANGER: Reset ALL system settings to initial default values?')) {
      try {
        await onReset();
        addToast({
          title: 'Factory Reset Complete',
          message: 'System settings restored to factory initial values.',
          type: 'info',
        });
      } catch {
        addToast({ title: 'Error', message: 'Failed to reset settings.', type: 'error' });
      }
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card className="border-border shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-primary" />
              General System Configuration & Backup
            </CardTitle>
            <CardDescription>
              Localization parameters, session security timeouts, system maintenance mode, and backup import/export
            </CardDescription>
          </div>

          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Settings'}
          </Button>
        </CardHeader>

        <CardContent className="space-y-6 text-xs">
          {/* Regional & Formats */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/*
              Language and timezone are fixed for this India-only deployment.
              Both selects were actively harmful: the stored values are 'en-IN'
              and 'Asia/Kolkata', and NEITHER appeared among the options
              ('English (US)' … 'Asia/Kolkata (IST)'), so each select fell back
              to rendering its first entry. Opening this tab and pressing Save
              — without touching either control — rewrote the organisation's
              language to English (US) and its timezone to America/Los_Angeles.

              The language list was also a false affordance: the application
              ships no translations, so picking Spanish changed nothing but the
              stored string.
            */}
            <div className="space-y-1.5">
              <label className="font-bold text-foreground block">System Language</label>
              <div className="w-full h-9 flex items-center rounded-xl border border-input bg-muted/40 px-3 font-semibold text-muted-foreground">
                English (India) — en-IN
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-bold text-foreground block">Default Timezone</label>
              <div className="w-full h-9 flex items-center rounded-xl border border-input bg-muted/40 px-3 font-semibold text-muted-foreground">
                Asia/Kolkata (IST)
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="font-bold text-foreground block">Date Display Format</label>
              <select
                value={form.dateFormat}
                onChange={(e) => setForm((p) => ({ ...p, dateFormat: e.target.value as GeneralConfig['dateFormat'] }))}
                className="w-full h-9 bg-background border border-input rounded-xl px-3 font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
              >
                {/* The US format is not offered in an India-only deployment. */}
                <option value="DD/MM/YYYY">DD/MM/YYYY (Indian format)</option>
                <option value="YYYY-MM-DD">YYYY-MM-DD (ISO 8601)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-bold text-foreground block">Time Format</label>
              <select
                value={form.timeFormat}
                onChange={(e) => setForm((p) => ({ ...p, timeFormat: e.target.value as GeneralConfig['timeFormat'] }))}
                className="w-full h-9 bg-background border border-input rounded-xl px-3 font-semibold focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="12h">12-Hour (AM/PM)</option>
                <option value="24h">24-Hour</option>
              </select>
            </div>
          </div>

          {/* Security & Audit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-border">
            <Input
              label="Session Inactivity Timeout (Minutes)"
              type="number"
              min={5}
              max={240}
              value={form.sessionTimeoutMinutes}
              onChange={(e) => setForm((p) => ({ ...p, sessionTimeoutMinutes: Number(e.target.value) }))}
            />

            {/*
              The "Audit Logging Level" control has been REMOVED. It offered
              Detailed / Standard / Minimal and no code anywhere read the value,
              so none of the three changed what was recorded. Audit retention
              and per-category policy now live under Audit & Activity Logs.
            */}
          </div>

          {/* Maintenance Mode */}
          <div className="p-4 rounded-2xl border bg-amber-500/5 border-amber-500/20 space-y-3">
            <label className="flex items-center justify-between cursor-pointer">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                <div>
                  <p className="font-bold text-foreground">Maintenance Mode</p>
                  <p className="text-[11px] text-muted-foreground">
                    Display banner alert and restrict non-admin access
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={form.maintenanceMode}
                onChange={(e) => setForm((p) => ({ ...p, maintenanceMode: e.target.checked }))}
                className="rounded border-input text-amber-600 dark:text-amber-400 focus:ring-amber-500 h-4 w-4 cursor-pointer"
              />
            </label>

            {form.maintenanceMode && (
              <Input
                label="Maintenance Banner Message"
                value={form.maintenanceMessage}
                onChange={(e) => setForm((p) => ({ ...p, maintenanceMessage: e.target.value }))}
              />
            )}
          </div>

          {/* Backup Import & Export & Factory Reset */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px]">
              System Backup, Restore & Reset
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={onExport}
                className="h-12 font-bold rounded-2xl gap-2 cursor-pointer border-border"
              >
                <Download className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> Export JSON Backup
              </Button>

              <label className="h-12 px-4 rounded-2xl border border-border bg-card hover:bg-muted/30 flex items-center justify-center gap-2 font-bold text-foreground cursor-pointer transition-colors">
                <Upload className="h-4 w-4 text-sky-600 dark:text-sky-400" /> Import Backup JSON
                <input type="file" accept=".json" onChange={handleFileUpload} className="hidden" />
              </label>

              <Button
                type="button"
                variant="outline"
                onClick={handleResetClick}
                className="h-12 font-bold rounded-2xl gap-2 cursor-pointer text-rose-600 dark:text-rose-400 border-rose-500/30 hover:bg-rose-500/10"
              >
                <RotateCcw className="h-4 w-4 text-rose-600 dark:text-rose-400" /> Factory Reset Defaults
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </form>
  );
};
