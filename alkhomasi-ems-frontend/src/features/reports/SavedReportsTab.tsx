import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Plus, Trash2, ExternalLink, Calendar, Search, Building2, UserCheck } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Input } from '../../components/ui/Input';
import { Dialog } from '../../components/ui/Dialog';
import { StateView } from '../../components/common/StateView';

import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { useConfirm } from '../../context/ConfirmContext';
import { reportsService } from '../../services/reports.service';
import { queryKeys } from '../../lib/queryKeys';
import { ReportType, SavedReportTemplate } from '../../types/reports';
import { describeReportDateRange } from './reportDateRanges';
import { formatAppDate } from '../shared/formatters';

interface SavedReportsTabProps {
  currentReportType: ReportType;
  currentDepartment: string;
  currentDateRange: string;
  currentSearchQuery: string;
  onApplyTemplate: (template: SavedReportTemplate) => void;
  userRole?: string;
}

export const SavedReportsTab: React.FC<SavedReportsTabProps> = ({
  currentReportType,
  currentDepartment,
  currentDateRange,
  currentSearchQuery,
  onApplyTemplate,
  userRole: _userRole,
}) => {
  const { addToast } = useToast();
  const { currentUser } = useAuth();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [isShared, setIsShared] = useState(false);

  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateDesc, setTemplateDesc] = useState('');
  const [searchFilter, setSearchFilter] = useState('');

  const { data: savedTemplates = [], isLoading } = useQuery({
    queryKey: queryKeys.reports.saved(),
    queryFn: () => reportsService.getSavedReports(),
  });

  const saveMutation = useMutation({
    mutationFn: (newTmpl: Omit<SavedReportTemplate, 'id' | 'createdAt' | 'createdBy'>) =>
      reportsService.saveReportTemplate(newTmpl),
    onSuccess: (saved) => {
      addToast({
        title: 'Report Template Saved',
        message: `Saved configuration "${saved.name}" to custom templates.`,
        type: 'success',
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
      setIsSaveModalOpen(false);
      setTemplateName('');
      setTemplateDesc('');
      setIsShared(false);
    },
    onError: (error: Error) => addToast({ title: 'Template not saved', message: error.message, type: 'error' }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => reportsService.deleteSavedReport(id),
    onSuccess: () => {
      addToast({
        title: 'Template Deleted',
        message: 'Saved report configuration was removed.',
        type: 'info',
      });
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.all });
    },
    onError: (error: Error) => addToast({ title: 'Template not deleted', message: error.message, type: 'error' }),
  });

  const handleSaveCurrentFilters = (e: React.FormEvent) => {
    e.preventDefault();
    if (!templateName.trim()) {
      addToast({ title: 'Validation Error', message: 'Template name is required.', type: 'error' });
      return;
    }

    // The author is recorded by the server; a blank description stays blank.
    saveMutation.mutate({
      name: templateName,
      description: templateDesc.trim(),
      reportType: currentReportType,
      departmentId: currentDepartment,
      dateRange: currentDateRange,
      searchQuery: currentSearchQuery,
      isShared,
    });
  };

  const filteredTemplates = savedTemplates.filter(
    (t) =>
      t.name.toLowerCase().includes(searchFilter.toLowerCase()) ||
      t.description.toLowerCase().includes(searchFilter.toLowerCase()) ||
      t.reportType.toLowerCase().includes(searchFilter.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b pb-4">
        <div>
          <h2 className="text-xl font-black text-foreground flex items-center gap-2">
            <Bookmark className="h-5 w-5 text-primary" />
            Saved Report Templates & Presets
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Save custom filter parameters, report scopes, and date windows for 1-click team sharing and instant reuse.
          </p>
        </div>

        <div className="flex items-center gap-3 w-full sm:w-auto">
          <Button onClick={() => setIsSaveModalOpen(true)} className="gap-2 text-xs shrink-0">
            <Plus className="h-4 w-4" /> Save Current Active Filters
          </Button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex items-center gap-3 max-w-sm">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            placeholder="Search template presets..."
            aria-label="Search saved templates"
            className="pl-9 h-9 text-xs"
          />
        </div>
      </div>

      {/* Templates Grid wrapped in StateView */}
      <StateView
        isLoading={isLoading}
        isEmpty={filteredTemplates.length === 0}
        skeletonType="cards"
        emptyTitle="No Saved Templates Found"
        emptyMessage="You can save your current report scope, department filter, and date preset for 1-click loading."
        emptyIcon={<Bookmark className="h-10 w-10 text-muted-foreground opacity-40" />}
        emptyAction={
          <Button onClick={() => setIsSaveModalOpen(true)} variant="outline" size="sm" className="mt-4 gap-2 text-xs">
            <Plus className="h-4 w-4" /> Save Active Filters Now
          </Button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTemplates.map((tmpl) => (
            <Card key={tmpl.id} className="border hover:border-primary/40 transition-all flex flex-col justify-between shadow-2xs">
              <CardHeader className="p-4 pb-2">
                <div className="flex items-start justify-between gap-2">
                  <Badge variant="outline" className="uppercase text-[10px] font-black tracking-wider">
                    {tmpl.reportType}
                  </Badge>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    {formatAppDate(tmpl.createdAt)}
                  </span>
                </div>
                <CardTitle className="text-sm font-extrabold text-foreground mt-2">{tmpl.name}</CardTitle>
                <CardDescription className="text-xs line-clamp-2">{tmpl.description}</CardDescription>
              </CardHeader>

              <CardContent className="p-4 pt-2 space-y-3">
                <div className="bg-muted/50 p-2.5 rounded-lg text-[11px] space-y-1">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Building2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Department: <strong className="text-foreground">{tmpl.departmentId === 'All' ? 'All departments' : tmpl.departmentId}</strong></span>
                  </div>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Calendar className="h-3.5 w-3.5 shrink-0" />
                    <span>Period: <strong className="text-foreground">{describeReportDateRange(tmpl.dateRange)}</strong></span>
                  </div>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <UserCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>Created by: <strong className="text-foreground">{tmpl.createdBy || 'Not recorded'}</strong>{tmpl.isShared ? ' · shared' : ''}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t">
                  {(tmpl.createdById === currentUser?.id || currentUser?.role === 'Super Admin') ? <Button
                    onClick={async () => {
                      const ok = await confirm({
                        title: 'Delete this template?',
                        message: `"${tmpl.name}" will be removed${tmpl.isShared ? ' for everyone it is shared with' : ''}.`,
                        confirmText: 'Delete template',
                        variant: 'danger',
                      });
                      if (ok) deleteMutation.mutate(tmpl.id);
                    }}
                    variant="ghost"
                    size="sm"
                    className="h-8 text-rose-600 dark:text-rose-400 hover:text-rose-700 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 p-2"
                    aria-label={`Delete template ${tmpl.name}`}
                    title="Delete template"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button> : <span />}

                  <Button
                    onClick={() => onApplyTemplate(tmpl)}
                    size="sm"
                    className="gap-1.5 text-xs h-8"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Load Preset
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </StateView>

      {/* Save Template Modal */}
      <Dialog
        isOpen={isSaveModalOpen}
        onClose={() => setIsSaveModalOpen(false)}
        title="Save Active Filters as Template"
        maxWidth="md"
      >
        <form onSubmit={handleSaveCurrentFilters} className="space-y-4 pt-2">
          <div className="bg-muted/50 p-3 rounded-lg text-xs space-y-1 border">
            <p className="font-bold text-foreground">Current Active Filter Payload:</p>
            <div className="grid grid-cols-2 gap-2 text-muted-foreground pt-1">
              <div>Module: <strong className="text-foreground uppercase">{currentReportType}</strong></div>
              <div>Department: <strong className="text-foreground">{currentDepartment}</strong></div>
              <div>Date Range: <strong className="text-foreground">{describeReportDateRange(currentDateRange)}</strong></div>
              <div>Search Query: <strong className="text-foreground">{currentSearchQuery || 'None'}</strong></div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">Template Preset Name *</label>
            <Input
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="e.g. Executive Q2 Payroll & Tax Audit"
              className="text-xs"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-foreground">Description (Optional)</label>
            <Input
              value={templateDesc}
              onChange={(e) => setTemplateDesc(e.target.value)}
              placeholder="Brief summary of what this report preset analyzes..."
              className="text-xs"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-foreground">
            <input type="checkbox" checked={isShared} onChange={(e) => setIsShared(e.target.checked)} />
            Share with everyone who can open Reports
          </label>

          <div className="flex items-center justify-end gap-2 pt-2 border-t mt-4">
            <Button type="button" variant="outline" onClick={() => setIsSaveModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saveMutation.isPending} className="gap-2">
              Save Preset
            </Button>
          </div>
        </form>
      </Dialog>

    </div>
  );
};
