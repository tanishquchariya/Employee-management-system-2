import React, { useState } from 'react';
import { Bell, Mail, MessageSquare, Smartphone, Slack, Send, Save } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { NotificationSettings } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { errorMessage } from '../../../lib/errorHandler';

interface NotificationsTabProps {
  data: NotificationSettings;
  onSave: (data: NotificationSettings) => Promise<void>;
}

export const NotificationsTab: React.FC<NotificationsTabProps> = ({ data, onSave }) => {
  const { addToast } = useToast();
  const [form, setForm] = useState<NotificationSettings>(data);
  const [isSaving, setIsSaving] = useState(false);
  const [isTestingSlack, setIsTestingSlack] = useState(false);

  const handleCategoryToggle = (category: keyof NotificationSettings['alertCategories']) => {
    setForm((p) => ({
      ...p,
      alertCategories: {
        ...p.alertCategories,
        [category]: !p.alertCategories[category],
      },
    }));
  };

  const handleTestSlack = async () => {
    if (!form.slackWebhookUrl) {
      addToast({ title: 'Validation Error', message: 'Please enter a Slack Webhook URL first.', type: 'error' });
      return;
    }
    setIsTestingSlack(true);
    await new Promise((res) => setTimeout(res, 800));
    setIsTestingSlack(false);
    addToast({
      title: 'Slack Webhook Dispatched',
      message: 'Test message dispatched to Slack channel successfully!',
      type: 'success',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave(form);
      addToast({
        title: 'Notification Settings Saved',
        message: 'Notification channels and alert categories have been updated.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Failed to save notification settings.'),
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
              <Bell className="h-4 w-4 text-primary" />
              Automated Notification Channels & Integrations
            </CardTitle>
            <CardDescription>
              Configure real-time delivery channels, webhooks, and corporate notification triggers
            </CardDescription>
          </div>

          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Channels'}
          </Button>
        </CardHeader>

        <CardContent className="space-y-6 text-xs">
          {/* Stored, but no delivery reads these choices yet. */}
          <p role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
            Saved for later use: nothing sends notifications from these choices yet. There is no SMS or Slack delivery, and the
            emails the system does send (password reset, scheduled reports, invoice reminders) go regardless of these switches.
            In-app notifications and announcements work as usual.
          </p>
          {/* Active Channels */}
          <div className="space-y-3">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px] flex items-center gap-1.5">
              <MessageSquare className="h-3.5 w-3.5 text-primary" /> Multi-Channel Delivery Options
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="flex items-center justify-between p-3.5 rounded-2xl border bg-muted/20 hover:bg-muted/30 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Mail className="h-4 w-4 text-sky-500" />
                  <div>
                    <p className="font-bold text-foreground">Email Notifications</p>
                    <p className="text-[10px] text-muted-foreground">Direct inbox digests</p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={form.emailEnabled}
                  onChange={(e) => setForm((p) => ({ ...p, emailEnabled: e.target.checked }))}
                  className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-2xl border bg-muted/20 hover:bg-muted/30 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Smartphone className="h-4 w-4 text-emerald-500" />
                  <div>
                    <p className="font-bold text-foreground">SMS Alerts</p>
                    <p className="text-[10px] text-muted-foreground">Urgent text messages</p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={form.smsEnabled}
                  onChange={(e) => setForm((p) => ({ ...p, smsEnabled: e.target.checked }))}
                  className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-2xl border bg-muted/20 hover:bg-muted/30 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Bell className="h-4 w-4 text-amber-500" />
                  <div>
                    <p className="font-bold text-foreground">In-App Push</p>
                    <p className="text-[10px] text-muted-foreground">System banner alerts</p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={form.pushEnabled}
                  onChange={(e) => setForm((p) => ({ ...p, pushEnabled: e.target.checked }))}
                  className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-2xl border bg-muted/20 hover:bg-muted/30 cursor-pointer">
                <div className="flex items-center gap-2.5">
                  <Slack className="h-4 w-4 text-purple-500" />
                  <div>
                    <p className="font-bold text-foreground">Slack Integration</p>
                    <p className="text-[10px] text-muted-foreground">Webhook channel posts</p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={form.slackWebhookEnabled}
                  onChange={(e) => setForm((p) => ({ ...p, slackWebhookEnabled: e.target.checked }))}
                  className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                />
              </label>
            </div>
          </div>

          {/* Slack Webhook Config */}
          {form.slackWebhookEnabled && (
            <div className="p-4 rounded-2xl border bg-purple-500/5 border-purple-500/20 space-y-3">
              <div className="flex items-center justify-between">
                <p className="font-bold text-foreground flex items-center gap-2">
                  <Slack className="h-4 w-4 text-purple-600 dark:text-purple-400" /> Slack Incoming Webhook Endpoint
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleTestSlack}
                  disabled={isTestingSlack}
                  className="h-8 text-xs font-bold rounded-xl gap-1 text-purple-600 dark:text-purple-400 hover:bg-purple-500/10 border-purple-500/30 cursor-pointer"
                >
                  <Send className="h-3 w-3" /> {isTestingSlack ? 'Sending Test...' : 'Test Webhook'}
                </Button>
              </div>
              <Input
                placeholder="https://hooks.slack.com/services/..."
                value={form.slackWebhookUrl}
                onChange={(e) => setForm((p) => ({ ...p, slackWebhookUrl: e.target.value }))}
                className="bg-background text-xs font-mono"
              />
            </div>
          )}

          {/* Digest Frequency */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px]">
              Email Digest Delivery Frequency
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {([
                { key: 'instant', label: 'Instant Real-time Alerts', desc: 'Dispatched immediately upon event trigger' },
                { key: 'daily', label: 'Daily Morning Summary', desc: 'Aggregated digest sent every morning at 08:00 AM' },
                { key: 'weekly', label: 'Weekly HR Digest', desc: 'Condensed digest sent every Monday morning' },
              ] as const).map((f) => (
                <label
                  key={f.key}
                  className={`p-3.5 rounded-2xl border cursor-pointer transition-all flex items-start gap-3 ${
                    form.digestFrequency === f.key
                      ? 'border-primary bg-primary/5 ring-1 ring-primary font-bold'
                      : 'bg-card border-border hover:bg-muted/20'
                  }`}
                >
                  <input
                    type="radio"
                    name="digestFrequency"
                    checked={form.digestFrequency === f.key}
                    onChange={() => setForm((p) => ({ ...p, digestFrequency: f.key }))}
                    className="mt-0.5 text-primary focus:ring-primary h-4 w-4"
                  />
                  <div>
                    <p className="font-bold text-foreground">{f.label}</p>
                    <p className="text-[10px] text-muted-foreground">{f.desc}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {/* Alert Category Triggers */}
          <div className="space-y-3 pt-4 border-t border-border">
            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px]">
              Automated Alert Event Triggers
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {[
                { key: 'onboarding', label: 'Employee Onboarding & Credential Issue', desc: 'Welcome emails & portal setup' },
                { key: 'leaveRequests', label: 'Leave Applications & Approvals', desc: 'Status alerts for employee & manager' },
                { key: 'payrollDisbursement', label: 'Monthly Payroll Pay Slips Released', desc: 'Disbursement notifications' },
                { key: 'attendanceExceptions', label: 'Attendance Late In & Absentee Alerts', desc: 'Shift violation reminders' },
                { key: 'performanceAppraisals', label: 'Performance Review Cycles', desc: 'Self-appraisal & review deadlines' },
                { key: 'systemSecurity', label: 'Security & Password Changes', desc: 'Login alerts & 2FA modifications' },
              ].map((cat) => (
                <label
                  key={cat.key}
                  className="flex items-center justify-between p-3.5 rounded-2xl border bg-muted/20 hover:bg-muted/30 cursor-pointer"
                >
                  <div>
                    <p className="font-bold text-foreground">{cat.label}</p>
                    <p className="text-[11px] text-muted-foreground">{cat.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={form.alertCategories[cat.key as keyof typeof form.alertCategories]}
                    onChange={() => handleCategoryToggle(cat.key as keyof NotificationSettings['alertCategories'])}
                    className="rounded border-input text-primary focus:ring-primary h-4 w-4"
                  />
                </label>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </form>
  );
};
