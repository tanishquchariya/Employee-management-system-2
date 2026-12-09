import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DocumentsTab } from '../../profile/tabs/DocumentsTab';
import { employeeDocumentsApi, type DocumentUploadMeta } from '../../../services/employeeDocuments';

interface EmployeeDocumentsPanelProps {
  employeeId: string;
  employeeName: string;
  /** `employees.edit`: upload and delete. Reading needs `employees.view_full`, checked by the caller. */
  canEdit: boolean;
}

/** HR view of one employee's personnel documents. */
export const EmployeeDocumentsPanel: React.FC<EmployeeDocumentsPanelProps> = ({ employeeId, employeeName, canEdit }) => {
  const queryClient = useQueryClient();
  const queryKey = ['employee-documents', employeeId];
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey,
    queryFn: () => employeeDocumentsApi.list(employeeId),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const upload = useMutation({
    mutationFn: ({ file, meta }: { file: File; meta: DocumentUploadMeta }) => employeeDocumentsApi.upload(employeeId, file, meta),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => employeeDocumentsApi.remove(employeeId, id),
    onSuccess: refresh,
  });

  if (isLoading) {
    return <p className="text-xs text-muted-foreground py-6 text-center">Loading documents…</p>;
  }
  if (isError) {
    return (
      <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs space-y-2">
        <p className="font-bold text-rose-600 dark:text-rose-400">Documents could not be loaded.</p>
        <p className="text-muted-foreground">{error instanceof Error ? error.message : ''}</p>
        <button type="button" onClick={() => { void refetch(); }} className="font-bold text-primary hover:underline cursor-pointer">
          Try again
        </button>
      </div>
    );
  }

  return (
    <DocumentsTab
      documents={data ?? []}
      title="Personnel Documents"
      description={`Files on record for ${employeeName}`}
      onDownload={(id) => employeeDocumentsApi.download(employeeId, id)}
      onUpload={canEdit ? async (file, meta) => { await upload.mutateAsync({ file, meta }); } : undefined}
      onDelete={canEdit ? async (id) => { await remove.mutateAsync(id); } : undefined}
    />
  );
};
