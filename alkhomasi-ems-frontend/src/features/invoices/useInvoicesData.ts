import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../lib/queryKeys';
import { invoicesService } from '../../services/invoices.service';
import { useToast } from '../../context/ToastContext';
import { saveBlob } from '../../utils/fileDownload';
import type { DownloadedFile, InvoiceFilters } from '../../types/invoices';

/* TanStack Query hooks for the Billing screens. Every mutation refreshes
 * invoices plus projects and timesheets, whose unbilled and invoiced figures move with it. */

export const useInvoices = (filters: InvoiceFilters = {}, enabled = true) =>
  // Keeps the previous rows on screen while a new filter loads, instead of flashing a skeleton.
  useQuery({ queryKey: queryKeys.invoices.list(filters), queryFn: () => invoicesService.list(filters), enabled, placeholderData: keepPreviousData });

export const useInvoice = (id: string | undefined) =>
  useQuery({ queryKey: queryKeys.invoices.detail(id ?? ''), queryFn: () => invoicesService.get(id as string), enabled: Boolean(id) });

export const useInvoicingSummary = (enabled = true) =>
  useQuery({ queryKey: queryKeys.invoices.summary(), queryFn: () => invoicesService.summary(), enabled });

export const useReceivables = (enabled = true) =>
  useQuery({ queryKey: queryKeys.invoices.receivables(), queryFn: () => invoicesService.receivables(), enabled });

export const useInvoicingConfig = (enabled = true) =>
  useQuery({ queryKey: queryKeys.invoices.config(), queryFn: () => invoicesService.config(), enabled });

export const useUnbilled = (projectId: string | undefined, enabled = true) =>
  useQuery({ queryKey: queryKeys.invoices.unbilled(projectId ?? ''), queryFn: () => invoicesService.unbilled(projectId as string), enabled: Boolean(projectId) && enabled });

export const useInvoiceReminders = (id: string | undefined, enabled = true) =>
  useQuery({ queryKey: queryKeys.invoices.reminders(id ?? ''), queryFn: () => invoicesService.reminders(id as string), enabled: Boolean(id) && enabled });

export const useCreditNotes = (filters: { status?: string; invoiceId?: string; search?: string } = {}, enabled = true) =>
  useQuery({ queryKey: queryKeys.invoices.creditNotes(filters), queryFn: () => invoicesService.listCreditNotes(filters), enabled });

/** A mutation that reports success and failure as toasts and refreshes the billing reads. */
export function useInvoiceMutation<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  { success, failure }: { success: string | ((result: TResult) => string); failure: string },
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (args: TArgs) => await fn(args),
    onSuccess: (result) => toast.success(typeof success === 'function' ? success(result) : success),
    // The API client has already toasted the server's message; a second toast would repeat it.
    onError: (error: Error) => { if (!(error as Error & { notified?: boolean }).notified) toast.error(failure, error.message); },
    onSettled: () => {
      for (const key of [['invoices'], ['projects'], ['timesheets']]) void queryClient.invalidateQueries({ queryKey: key });
    },
  });
}

/** Downloads a server-rendered PDF through the authenticated client; a failure is one toast with the server's reason. */
export function usePdfDownload() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({ fetchFile }: { key: string; fetchFile: () => Promise<DownloadedFile> }) => {
      const file = await fetchFile();
      saveBlob(file.blob, file.fileName);
      return file;
    },
    onError: (error: Error) => toast.error('The PDF could not be downloaded', error.message),
  });
}
