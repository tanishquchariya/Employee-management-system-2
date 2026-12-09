import React, { useState } from 'react';
import { todayKey } from '../../config/locale';
import { envConfig } from '../../config/env.config';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { FormTextarea } from '../../components/ui/form/FormTextarea';
import { certificateService, CERTIFICATE_TYPES, type CertificateTemplate } from '../../services/certificate.service';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FileCode, Plus, Eye, Award, LayoutGrid, List, Trash2 } from 'lucide-react';
import { Breadcrumbs } from '../../components/ui/Breadcrumbs';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { Dialog } from '../../components/ui/Dialog';
import { Form, FormInput, FormSelect, FormSubmitButton, commonValidations } from '../../components/ui/form';
import { EnterpriseDataTable } from '../../components/ui/EnterpriseDataTable';
import { useToast } from '../../context/ToastContext';
import { DataLoadError } from '../../components/common/StateView';

/*
 * ─────────────────────────────────────────────────────────────────────────
 * THREE FIELDS WERE COLLECTED HERE AND TWO OF THEM WENT NOWHERE.
 *
 * `orientation` had no backend field; the service returned the literal
 * 'Landscape' for every template. `signeeTitle` had no backend field either and
 * was filled in from `createdByName || 'Department Director'` — a fabricated
 * default on a certificate's signing authority, which is precisely the class of
 * value this codebase refuses to invent. Both were required in the form, and
 * both were discarded on save.
 *
 * `category` was one of four invented labels mapped lossily onto the backend's
 * seven types: three types had no way back, so a template created as
 * "Achievement" was stored as `Experience` whatever it was meant to be, and the
 * new 'Internship Offer' type would have been unreachable.
 *
 * What replaces them is the template's TYPE, which the backend actually stores
 * and which decides who a document may be issued to, and its BODY — the text of
 * the certificate, which had no field at all, so every template authored here
 * silently got a hardcoded default body.
 * ─────────────────────────────────────────────────────────────────────────
 */
const templateSchema = z.object({
  name: commonValidations.requiredString('Template Name'),
  type: z.enum(CERTIFICATE_TYPES),
  body: z.string().min(20, 'The certificate body must be at least 20 characters.'),
  description: z.string().optional(),
});

type TemplateFormData = z.infer<typeof templateSchema>;

export const CertificateTemplatesPage: React.FC = () => {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: templates = [], isError: templatesFailed, refetch: refetchTemplates } = useQuery({
    queryKey: queryKeys.certificates.templates(),
    queryFn: () => certificateService.getTemplates(),
  });

  const createMutation = useMutation({
    mutationFn: (data: TemplateFormData) => certificateService.createTemplate(data),
    onSuccess: (newTmpl) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.certificates.all });
      toast.success('Template Saved', `Created ${newTmpl.name}`);
      setIsDialogOpen(false);
      form.reset();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => certificateService.deleteTemplate(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.certificates.all });
      toast.info('Template Deleted', 'Certificate template removed.');
    },
  });

  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [selectedPreview, setSelectedPreview] = useState<CertificateTemplate | null>(null);

  const form = useForm<TemplateFormData>({
    resolver: zodResolver(templateSchema),
    defaultValues: {
      name: '',
      type: 'Experience',
      body: 'This is to certify that {{fullName}} has served {{companyName}} since {{joinDate}}.\n\nIssued on {{issueDate}}.',
      description: '',
    },
  });

  const handleCreateTemplate = (data: TemplateFormData) => {
    createMutation.mutate(data);
  };

  return (
    <div className="space-y-6">
      <DataLoadError show={templatesFailed} what="Certificate templates" onRetry={() => { void refetchTemplates(); }} />
      <Breadcrumbs
        items={[
          { label: 'Certificates', href: '/certificates/templates' },
          { label: 'Templates' },
        ]}
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground tracking-tight flex items-center gap-2">
            <FileCode className="h-6 w-6 text-primary" />
            Certificate Templates
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Design and configure official organizational certificate layouts and signing authority.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center p-1 bg-muted rounded-xl border shrink-0">
            <button
              onClick={() => setViewMode('grid')}
              className={`p-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
              <span className="hidden sm:inline">Grid</span>
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`p-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-card text-foreground shadow-2xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <List className="h-4 w-4" />
              <span className="hidden sm:inline">Table</span>
            </button>
          </div>

          <Button onClick={() => setIsDialogOpen(true)} className="flex items-center gap-2">
            <Plus className="h-4 w-4" />
            <span>New Template</span>
          </Button>
        </div>
      </div>

      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {templates.map((tmpl) => (
            <Card key={tmpl.id} className="hover:border-primary/40 transition-all">
              <CardHeader className="pb-3 flex flex-row items-start justify-between space-y-0">
                <div>
                  <CardTitle className="text-base font-bold text-foreground">{tmpl.name}</CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {tmpl.isActive ? 'Active' : 'Draft'}
                    {tmpl.createdByName ? ` · created by ${tmpl.createdByName}` : ''}
                  </p>
                </div>
                <Badge variant="outline">{tmpl.type}</Badge>
              </CardHeader>
              <CardContent className="space-y-4 pt-0">
                <div className="h-28 rounded-xl border border-dashed border-primary/30 bg-primary/5 p-4 flex flex-col items-center justify-center text-center space-y-1 relative group overflow-hidden">
                  <Award className="h-7 w-7 text-primary opacity-80" />
                  <span className="text-xs font-serif font-bold text-foreground">{tmpl.name}</span>
                  <span className="text-[10px] text-muted-foreground">
                    Official {envConfig.appTitle} Credential
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-border">
                  <span className="text-muted-foreground">Total Issued: {tmpl.issuedCount}</span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelectedPreview(tmpl)}
                      className="flex items-center gap-1"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview</span>
                    </Button>
                    <Button aria-label="Delete template"
                      variant="ghost"
                      size="sm"
                      onClick={() => deleteMutation.mutate(tmpl.id)}
                      className="flex items-center gap-1 text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <EnterpriseDataTable
          data={templates}
          selectable
          title="Certificate Template Library"
          description="Manage certificate templates, their type, and the body issued to recipients."
          columns={[
            {
              id: 'name',
              header: 'Template Title',
              accessorKey: 'name',
              sortable: true,
              cell: ({ row }: { row: CertificateTemplate }) => (
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-primary/10 rounded-lg text-primary">
                    <Award className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="font-bold text-foreground text-sm">{row.name}</p>
                    <p className="text-[11px] text-muted-foreground">{row.isActive ? 'Active' : 'Draft'}</p>
                  </div>
                </div>
              ),
            },
            {
              id: 'type',
              header: 'Type',
              accessorKey: 'type',
              sortable: true,
              filterable: true,
              cell: ({ value }: { value: string }) => <Badge variant="outline">{value}</Badge>,
            },
            {
              id: 'issuedCount',
              header: 'Issued Count',
              accessorKey: 'issuedCount',
              sortable: true,
              cell: ({ value }) => (
                <span className="font-extrabold text-foreground">{value} Issued</span>
              ),
            },
            {
              /*
               * `accessorKey: 'status'` read a field `CertificateTemplate`
               * does not have — the template carries `isActive: boolean`.
               * The accessor resolved to undefined on every row, so the
               * badge failed its `=== 'Active'` test and then rendered that
               * same undefined as its own label: an empty grey pill in every
               * row of the table, for every template, active or not.
               */
              id: 'status',
              header: 'Status',
              accessorKey: 'isActive',
              sortable: true,
              cell: ({ value }) => (
                <Badge variant={value ? 'success' : 'secondary'}>
                  {value ? 'Active' : 'Inactive'}
                </Badge>
              ),
            },
            {
              id: 'actions',
              header: 'Actions',
              align: 'right',
              sortable: false,
              cell: ({ row }: { row: CertificateTemplate }) => (
                <div className="flex items-center justify-end gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedPreview(row)}
                    className="gap-1 text-xs"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Preview</span>
                  </Button>
                </div>
              ),
            },
          ]}
          bulkActions={[
            {
              id: 'bulk-delete',
              label: 'Delete Selected',
              variant: 'destructive',
              icon: <Trash2 className="h-3.5 w-3.5" />,
              onClick: (selectedRows) => {
                selectedRows.forEach((r) => deleteMutation.mutate(r.id));
                toast.info('Templates Removed', `Deleted ${selectedRows.length} certificate templates.`);
              },
            },
          ]}
          exportFileName="certificate_templates_export"
          exportTitle="Certificate Templates Report"
        />
      )}

      <Dialog isOpen={isDialogOpen} onClose={() => setIsDialogOpen(false)} title="Create Certificate Template">
        <Form form={form} onSubmit={handleCreateTemplate} showErrorSummary className="space-y-4 pt-2">
          <FormInput
            name="name"
            label="Template Name"
            placeholder="e.g. Leadership Excellence Award"
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <FormSelect
              name="type"
              label="Type"
              options={CERTIFICATE_TYPES.map((t) => ({ value: t, label: t }))}
              required
            />
          </div>
          <FormTextarea
            name="body"
            label="Certificate body"
            rows={8}
            placeholder="Use {{placeholders}} — they are filled from the recipient's record when the certificate is issued."
            required
          />
          <p className="text-[10px] text-muted-foreground -mt-2">
            Employee documents can use {'{{fullName}}'}, {'{{employeeCode}}'}, {'{{designation}}'},{' '}
            {'{{joinDate}}'}. Trainee documents use {'{{fullName}}'}, {'{{programme}}'}, {'{{duration}}'},{' '}
            {'{{college}}'}, {'{{mentorName}}'}. Both can use {'{{companyName}}'} and {'{{issueDate}}'}.
            A placeholder with no value refuses the issue rather than printing braces onto the document.
          </p>
          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="outline" type="button" onClick={() => setIsDialogOpen(false)}>
              Cancel
            </Button>
            <FormSubmitButton loadingText="Saving Template...">Save Template</FormSubmitButton>
          </div>
        </Form>
      </Dialog>

      {selectedPreview && (
        <Dialog
          isOpen={!!selectedPreview}
          onClose={() => setSelectedPreview(null)}
          title="Certificate Template Preview"
        >
          <div className="p-6 border-4 border-double border-primary/40 bg-card rounded-2xl text-center space-y-4">
            <Award className="h-12 w-12 text-primary mx-auto" />
            <h2 className="text-xl font-serif font-bold text-foreground">
              {selectedPreview.name}
            </h2>
            <p className="text-xs text-muted-foreground italic">
              This certificate is officially presented to
            </p>
            <div className="py-2 text-lg font-bold border-b border-primary/20 w-3/4 mx-auto text-primary">
              [ RECIPIENT FULL NAME ]
            </div>
            {/*
              * The TEMPLATE'S OWN BODY, with its placeholders unfilled.
              *
              * This previously showed one invented paragraph — "for
              * demonstrating exceptional dedication, technical mastery…" — for
              * every template, so the preview looked identical whatever was
              * being previewed and told the author nothing about the document
              * they had written.
              */}
            <p className="text-xs text-muted-foreground max-w-sm mx-auto whitespace-pre-wrap text-left">
              {selectedPreview.body || 'This template has no body.'}
            </p>
            <div className="pt-6 flex justify-between items-end text-xs text-muted-foreground max-w-sm mx-auto">
              <div className="text-center border-t border-border pt-1 w-28">
                <span className="font-bold text-foreground block">{selectedPreview.type}</span>
                <span>Document type</span>
              </div>
              <div className="text-center border-t border-border pt-1 w-28">
                <span className="font-bold text-foreground block">
                  {todayKey()}
                </span>
                <span>Issue Date</span>
              </div>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
};
