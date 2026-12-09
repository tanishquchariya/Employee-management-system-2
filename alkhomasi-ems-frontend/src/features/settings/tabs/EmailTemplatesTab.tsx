import React, { useState } from 'react';
import { envConfig } from '../../../config/env.config';
import { Mail, Edit3, Eye, RotateCcw, Save, Sparkles, FileText } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { EmailTemplate } from '../../../types/settings';
import { useToast } from '../../../context/ToastContext';
import { errorMessage } from '../../../lib/errorHandler';

interface EmailTemplatesTabProps {
  templates: EmailTemplate[];
  onSave: (templates: EmailTemplate[]) => Promise<void>;
}

export const EmailTemplatesTab: React.FC<EmailTemplatesTabProps> = ({ templates, onSave }) => {
  const { addToast } = useToast();
  const [templateList, setTemplateList] = useState<EmailTemplate[]>(templates);
  const [selectedId, setSelectedId] = useState<string>(templates[0]?.id || '');
  const [previewMode, setPreviewMode] = useState<'editor' | 'preview'>('editor');
  const [isSaving, setIsSaving] = useState(false);

  const activeTemplate = templateList.find((t) => t.id === selectedId) || templateList[0];

  const handleUpdateActive = (field: 'subject' | 'body', value: string) => {
    setTemplateList((prev) =>
      prev.map((t) =>
        t.id === activeTemplate.id ? { ...t, [field]: value, lastModified: new Date().toISOString() } : t
      )
    );
  };

  const handleInsertVariable = (variable: string) => {
    const varTag = `{{${variable}}}`;
    handleUpdateActive('body', activeTemplate.body + ' ' + varTag);
    addToast({ title: 'Variable Inserted', message: `Added ${varTag} to template body.`, type: 'info' });
  };

  const handleResetCurrent = () => {
    const original = templates.find((t) => t.id === activeTemplate.id);
    if (original) {
      setTemplateList((prev) => prev.map((t) => (t.id === original.id ? { ...original } : t)));
      addToast({ title: 'Template Reset', message: 'Restored to original system default.', type: 'info' });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await onSave(templateList);
      addToast({
        title: 'Templates Saved',
        message: 'Automated corporate email templates updated successfully.',
        type: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Error',
        message: errorMessage(err, 'Failed to save email templates.'),
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Preview substitution: the real organisation name, and a labelled placeholder
  // for everything that varies per email, so nothing in the preview reads as real data.
  const renderPreview = (text: string) => {
    const sampleData: Record<string, string> = {
      employee_name: '[Employee name]',
      company_name: envConfig.appTitle,
      job_title: '[Job title]',
      department: '[Department]',
      email: '[Employee email]',
      temp_password: '[Temporary password]',
      portal_url: '[Portal link]',
      pay_period: '[Pay period]',
      net_pay: '[Net pay, ₹]',
      currency: 'INR',
      account_last4: '[Account last 4 digits]',
      leave_type: '[Leave type]',
      start_date: '[Start date]',
      end_date: '[End date]',
      total_days: '[Days]',
      approver_name: '[Approver name]',
      remaining_balance: '[Remaining balance]',
      rejection_reason: '[Rejection reason]',
    };

    let result = text;
    Object.entries(sampleData).forEach(([key, val]) => {
      const regex = new RegExp(`\\{\\{${key}\\}\\}`, 'g');
      result = result.replace(regex, val);
    });
    return result;
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <Card className="border-border shadow-xs">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <Mail className="h-4 w-4 text-primary" />
              Automated Email Notification Templates
            </CardTitle>
            <CardDescription>
              Customize system email notifications, subject headers, dynamic tokens, and layout previews
            </CardDescription>
          </div>

          <Button type="submit" size="sm" disabled={isSaving} className="font-bold rounded-xl gap-1.5 cursor-pointer">
            <Save className="h-4 w-4" /> {isSaving ? 'Saving...' : 'Save Templates'}
          </Button>
        </CardHeader>

        <CardContent className="space-y-6 text-xs">
          {/* Stored, but no email is composed from these templates yet. */}
          <p role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[11px] leading-relaxed text-amber-800 dark:text-amber-300">
            Saved for later use: no email is composed from these templates yet. The emails the system sends today
            (password reset, scheduled reports, invoice reminders) use fixed wording.
          </p>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Sidebar: Template List */}
            <div className="space-y-2">
              <p className="font-bold text-foreground uppercase tracking-wider text-[11px] px-1">
                Select Notification Template
              </p>
              <div className="space-y-2">
                {templateList.map((tpl) => (
                  <div
                    key={tpl.id}
                    onClick={() => setSelectedId(tpl.id)}
                    className={`p-3.5 rounded-2xl border cursor-pointer transition-all space-y-1 ${
                      activeTemplate.id === tpl.id
                        ? 'border-primary bg-primary/10 ring-1 ring-primary font-bold shadow-2xs'
                        : 'bg-card border-border hover:bg-muted/30'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <h4 className="font-extrabold text-foreground text-xs">{tpl.name}</h4>
                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 font-bold">
                        {tpl.category}
                      </Badge>
                    </div>
                    <p className="text-[10px] text-muted-foreground truncate font-mono">{tpl.code}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Main Area: Editor / Preview */}
            <div className="lg:col-span-2 space-y-4">
              <div className="flex items-center justify-between bg-muted/40 p-2 rounded-2xl border border-border">
                <div className="flex items-center gap-2 px-2">
                  <FileText className="h-4 w-4 text-primary" />
                  <span className="font-extrabold text-foreground">{activeTemplate.name}</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <div className="flex items-center bg-card rounded-xl p-1 border border-border">
                    <button
                      type="button"
                      onClick={() => setPreviewMode('editor')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        previewMode === 'editor'
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <Edit3 className="h-3 w-3" /> Editor
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode('preview')}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1 ${
                        previewMode === 'preview'
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <Eye className="h-3 w-3" /> Live Render Preview
                    </button>
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleResetCurrent}
                    className="h-8 text-xs font-bold text-muted-foreground hover:text-foreground rounded-xl gap-1 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reset
                  </Button>
                </div>
              </div>

              {previewMode === 'editor' ? (
                <div className="space-y-4">
                  <Input
                    label="Email Subject Line *"
                    value={activeTemplate.subject}
                    onChange={(e) => handleUpdateActive('subject', e.target.value)}
                    required
                  />

                  {/* Available Dynamic Variable Badges */}
                  <div className="space-y-2 p-3 rounded-2xl border bg-muted/20">
                    <p className="font-bold text-foreground text-[11px] flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-primary" /> Insert Dynamic Tokens (Click to append)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {activeTemplate.variables.map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => handleInsertVariable(v)}
                          className="px-2 py-1 rounded-lg bg-card border border-primary/20 text-primary font-mono text-[10px] font-bold hover:bg-primary/10 transition-colors cursor-pointer"
                        >
                          + {`{{${v}}}`}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Body Text Area */}
                  <div className="space-y-1.5">
                    <label className="font-bold text-foreground block text-xs">Email Message Body *</label>
                    <textarea
                      rows={12}
                      value={activeTemplate.body}
                      onChange={(e) => handleUpdateActive('body', e.target.value)}
                      className="w-full bg-background border border-input rounded-2xl p-4 text-xs font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary"
                      required
                    />
                  </div>
                </div>
              ) : (
                /* Live Preview Mode */
                <div className="p-6 rounded-3xl border border-border bg-card space-y-5 shadow-xs">
                  <div className="border-b border-border pb-4 space-y-1">
                    <p className="text-[10px] font-bold text-muted-foreground uppercase">Sample Rendered Email</p>
                    <h3 className="text-base font-black text-foreground">
                      {renderPreview(activeTemplate.subject)}
                    </h3>
                  </div>

                  <div className="whitespace-pre-wrap text-xs text-foreground leading-relaxed font-sans bg-muted/20 p-4 rounded-2xl border border-border/60">
                    {renderPreview(activeTemplate.body)}
                  </div>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </form>
  );
};
