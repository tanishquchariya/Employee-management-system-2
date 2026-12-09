import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useEmployeeOptions } from '../shared/useEmployeeOptions';
import { traineeService } from '../../services/trainee.service';
import { certificateService, type CertificateLog } from '../../services/certificate.service';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, Award, Download, FileCheck } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { DateField } from '../../components/ui/DateField';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../config/permissions';
import { formatDate } from '../../lib/utils';
import { DataLoadError } from '../../components/common/StateView';

export const CertificateGeneratePage: React.FC = () => {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  /*
   * This page issued nothing.
   *
   * `handleGenerate` set a local flag and showed a success toast — no request
   * was made, so a certificate was reported as "Generated" while nothing was
   * recorded, nothing appeared in History, and the recipient received nothing.
   *
   * The recipient was also a free-text name and the templates were two
   * hardcoded strings, neither of which could identify anything: the issue
   * endpoint needs a real template and a real employee. Both are now selected
   * from live data.
   */
  /*
   * The subject is polymorphic now: an offer letter goes to a TRAINEE, who has
   * no employee record by definition. The page used to offer employees only,
   * which is why the 'Internship' template type had existed since the beginning
   * with no way to issue one.
   */
  const navigate = useNavigate();
  const [subjectType, setSubjectType] = useState<'Employee' | 'Trainee'>('Employee');
  const [employeeId, setEmployeeId] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [isGenerated, setIsGenerated] = useState(false);

  const { data: templates = [], isError: templatesFailed, refetch: refetchTemplates } = useQuery({
    queryKey: ['certificates', 'templates'],
    queryFn: () => certificateService.getTemplates(),
  });

  // Uncapped, caller-scoped list (was capped at 200)
  const { data: employees = [] } = useEmployeeOptions();

  const { data: trainees = [] } = useQuery({
    queryKey: ['trainees', 'certificate-recipients'],
    queryFn: () => traineeService.getTrainees(),
  });

  const recipients = subjectType === 'Trainee'
    ? trainees.map((t) => ({ id: t.id, label: `${t.fullName}${t.track ? ` — ${t.track}` : ''}` }))
    : employees.map((e) => ({ id: e.id, label: e.employeeCode ? `${e.name} — ${e.employeeCode}` : e.name }));

  const selectedRecipient = recipients.find((r) => r.id === employeeId) ?? null;
  const selectedTemplate = templates.find((t) => t.id === templateId) ?? null;
  /* Only an Internship Offer lapses; the backend refuses a validity date on
   * anything else rather than ignoring it, so the field is only offered here. */
  const takesValidUntil = selectedTemplate?.type === 'Internship Offer';
  const [issuedLog, setIssuedLog] = useState<CertificateLog | null>(null);

  const { hasAnyPermission } = useAuth();
  const canIssue = hasAnyPermission([PERMISSIONS.EMPLOYEES_EDIT, PERMISSIONS.EMPLOYEES_CREATE]);

  const issueMutation = useMutation({
    mutationFn: () =>
      certificateService.issue({
        templateId,
        subjectType,
        subjectId: employeeId,
        ...(takesValidUntil && validUntil ? { validUntil } : {}),
        overrides: customNote.trim() ? { note: customNote.trim() } : {},
      }),
    onSuccess: (log) => {
      setIssuedLog(log);
      setIsGenerated(true);
      queryClient.invalidateQueries({ queryKey: ['certificates'] });
      toast.success(
        'Certificate issued',
        `${log.certificateNumber || 'Certificate'} issued to ${selectedRecipient?.label ?? 'the recipient'}.`
      );
    },
    onError: (error: Error) =>
      toast.error('Could not issue certificate', error.message),
  });

  const handleGenerate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateId || !employeeId) {
      toast.error('Missing details', 'Choose both a certificate template and a recipient.');
      return;
    }
    issueMutation.mutate();
  };

  return (
    <div className="space-y-6">
      <DataLoadError show={templatesFailed} what="Certificate templates" onRetry={() => { void refetchTemplates(); }} />
      <Breadcrumbs
        items={[
          { label: 'Certificates', href: '/certificates/templates' },
          { label: 'Generate' },
        ]}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-primary" />
            Generate Certificate
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Issue verified digital credentials to employees, trainees, or course graduates.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Form Controls */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-bold text-foreground">
              Credential Issuance Form
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleGenerate} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-foreground block mb-1">
                  Recipient type *
                </label>
                <select
                  value={subjectType}
                  onChange={(e) => {
                    setSubjectType(e.target.value as 'Employee' | 'Trainee');
                    /* Cleared, because an id from one collection means nothing
                     * in the other and the backend would simply not find it. */
                    setEmployeeId('');
                    // An Internship Offer chosen for a trainee does not carry over to an employee.
                    if (e.target.value !== 'Trainee' && templates.find((t) => t.id === templateId)?.type === 'Internship Offer') setTemplateId('');
                  }}
                  className="w-full h-10 rounded-xl border border-border bg-card px-3 text-sm mb-3"
                >
                  <option value="Employee">Employee</option>
                  <option value="Trainee">Trainee</option>
                </select>

                <label className="text-xs font-semibold text-foreground block mb-1">
                  Recipient *
                </label>
                <select
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value)}
                  className="w-full h-10 rounded-xl border border-border bg-card px-3 text-sm"
                >
                  <option value="">Select {/^[aeiou]/i.test(subjectType) ? 'an' : 'a'} {subjectType.toLowerCase()}…</option>
                  {recipients.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>

                {takesValidUntil && (
                  <div className="mt-3">
                    <label htmlFor="certificate-valid-until" className="text-xs font-semibold text-foreground block mb-1">
                      Valid until *
                    </label>
                    {/* Shared DD/MM/YYYY field; the native date input followed the browser locale. */}
                    <DateField
                      id="certificate-valid-until"
                      value={validUntil}
                      onChange={(e) => setValidUntil(e.target.value)}
                      className="h-10 rounded-xl bg-card"
                    />
                    <p className="text-[10px] text-muted-foreground mt-1">
                      An offer lapses if it is not accepted. After this date the verification page reports it as expired.
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="text-xs font-semibold text-foreground block mb-1">
                  Select Certificate Template
                </label>
                <select
                  value={templateId}
                  onChange={(e) => setTemplateId(e.target.value)}
                  className="w-full bg-background border border-input rounded-xl px-3 py-2 text-xs focus:ring-1 focus:ring-primary focus:outline-none"
                >
                  <option value="">Select a template…</option>
                  {/* Two hard-coded "templates" that existed nowhere were listed here; an
                      Internship Offer can only go to a trainee (as the API rules). */}
                  {templates.filter((tpl) => tpl.type !== 'Internship Offer' || subjectType === 'Trainee').map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-foreground block mb-1">
                    Issuance Date
                  </label>
                  {/*
                    Assigned by the server at issue time. This was an editable
                    date defaulting to a fixed 2026-08-05, which let a
                    certificate claim to have been issued on a day it was not.
                  */}
                  <Input value={issuedLog?.issuedDate ? formatDate(issuedLog.issuedDate) : 'Assigned when issued'} readOnly className="bg-muted/40" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-foreground block mb-1">
                    Verification Code
                  </label>
                  {/*
                    The real certificate number, once issued. This displayed a
                    fixed "CERT-2026-8941" to everyone — a verification code
                    that verifies nothing, shown on a document whose entire
                    purpose is being verifiable.
                  */}
                  <Input
                    value={issuedLog?.certificateNumber ?? 'Assigned when issued'}
                    readOnly
                    className="bg-muted/40 font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-foreground block mb-1">
                  Citation / Recognition Note
                </label>
                <textarea
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  rows={3}
                  className="w-full bg-background border border-input rounded-xl p-3 text-xs focus:ring-1 focus:ring-primary focus:outline-none"
                />
              </div>

              {/*
                * GATED ON WHAT THE API ACTUALLY REQUIRES.
                *
                * `POST /certificates/issue` needs `employees.edit` OR
                * `employees.create`. This page is reached on `employees.view`,
                * which seven of eight roles hold, and nothing gated the submit
                * — so four roles could compose a certificate and be refused on
                * send. Reading templates and history is unchanged.
                */}
              <div className="pt-2">
                {canIssue ? (
                  <Button type="submit" isLoading={issueMutation.isPending} className="w-full flex items-center justify-center gap-2">
                    <Sparkles className="h-4 w-4" />
                    <span>Generate Verified Certificate</span>
                  </Button>
                ) : (
                  <p className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs font-semibold text-muted-foreground">
                    Your role can view certificates but not issue them. Ask an HR administrator to
                    issue this credential.
                  </p>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Live Preview Canvas */}
        <Card className="flex flex-col justify-between bg-card border-primary/20">
          <CardHeader>
            <CardTitle className="text-base font-bold text-foreground flex items-center gap-2">
              <FileCheck className="h-4 w-4 text-primary" />
              Live Digital Preview
            </CardTitle>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col items-center justify-center p-6 text-center">
            <div className="w-full p-6 border-4 border-double border-primary/40 bg-gradient-to-b from-card to-primary/5 rounded-2xl shadow-lg space-y-4">
              <Award className="h-12 w-12 text-primary mx-auto animate-pulse" />
              <h3 className="text-xl font-serif font-bold text-foreground">
                {templates.find((t) => t.id === templateId)?.name ?? 'Select a template'}
              </h3>
              <p className="text-xs text-muted-foreground italic">Presented proudly to</p>
              <div className="text-2xl font-bold text-primary font-serif tracking-wide underline underline-offset-8">
                {selectedRecipient?.label ?? 'Select a recipient'}
              </div>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto pt-2">{customNote}</p>
              <div className="pt-6 flex justify-between items-center text-[10px] text-muted-foreground max-w-xs mx-auto border-t border-border">
                {/* Both assigned by the server; the preview shows placeholders
                    until the certificate actually exists. */}
                {/* Was the raw ISO string, while Issuance History rendered DD/MM/YYYY
                    for the same value. */}
                <span>Issue Date: {issuedLog?.issuedDate ? formatDate(issuedLog.issuedDate) : '—'}</span>
                <span className="font-mono">ID: {issuedLog?.certificateNumber ?? '—'}</span>
              </div>
            </div>

            {/*
              * TWO MORE CONTROLS THAT REPORTED SUCCESSES THEY DID NOT PERFORM.
              *
              * "Download PDF" raised a toast reading "Certificate downloaded as
              * PDF" and downloaded nothing. "Email Recipient" raised "Email
              * Sent — Certificate sent to <name>" and sent nothing; there is no
              * mail transport in this application at all.
              *
              * The download is now real: Verification Management opens the
              * frozen certificate body in a print-styled window, and the
              * browser's own Save as PDF is the download. Emailing is not
              * implemented, so there is no button for it — an absent control is
              * better than one that lies, and a credential the recipient
              * believes was emailed to them is the worst version of that.
              */}
            {isGenerated && issuedLog && (
              <div className="mt-6 flex items-center gap-3">
                <Button
                  onClick={() => navigate('/certificates/history')}
                  className="flex items-center gap-2"
                >
                  <Download className="h-4 w-4" />
                  <span>Open in Verification Management</span>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
