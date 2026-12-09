import { apiClient } from '../services/api/client';
import { API_PAGE_SIZE, fetchAllPages } from './paging';
import { fileNameFromDisposition } from '../utils/fileDownload';
import type {
  CreditNote, CreditNoteType, DownloadedFile, DraftInput, Invoice, InvoiceFilters, InvoiceListTotals, InvoicingConfig, InvoicingSummary,
  ManualLineInput, PaymentInput, Receivables, ReminderOverview, ReminderRow, RenderedDocument, TdsInput, Unbilled,
} from '../types/invoices';

function filterParams(filters: InvoiceFilters): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.status) params.status = filters.status;
  if (filters.clientId) params.clientId = filters.clientId;
  if (filters.projectId) params.projectId = filters.projectId;
  if (filters.overdue) params.overdue = 'true';
  if (filters.fy) params.fy = filters.fy;
  if (filters.search?.trim()) params.search = filters.search.trim();
  return params;
}

/** A server-rendered PDF; refusals reach the caller as the API's error, toasted once by the caller. */
async function fetchPdf(path: string, fallbackName: string): Promise<DownloadedFile> {
  const res = await apiClient.get<Blob>(path, { responseType: 'blob', skipToast: true });
  const headers = (res.meta as { headers?: Record<string, string> } | undefined)?.headers ?? {};
  return { blob: res.data, fileName: fileNameFromDisposition(headers['content-disposition'], fallbackName) };
}

export class InvoiceRepository {
  /** Every invoice matching the filters, with the server's totals over all of them. */
  async list(filters: InvoiceFilters = {}): Promise<{ rows: Invoice[]; totals: InvoiceListTotals | null }> {
    const rows: Invoice[] = [];
    let totals: InvoiceListTotals | null = null;
    for (let page = 1; page <= 250; page += 1) {
      const res = await apiClient.get<Invoice[]>('/invoices', { params: { ...filterParams(filters), limit: API_PAGE_SIZE, page } });
      rows.push(...((res.data as Invoice[]) || []));
      const meta = res.meta as { totalPages?: number; totals?: InvoiceListTotals } | undefined;
      totals ??= meta?.totals ?? null;
      if (page >= (meta?.totalPages ?? 1)) break;
    }
    return { rows, totals };
  }

  async get(id: string): Promise<Invoice> { return (await apiClient.get<Invoice>(`/invoices/${id}`)).data; }
  async summary(): Promise<InvoicingSummary> { return (await apiClient.get<InvoicingSummary>('/invoices/summary')).data; }
  async receivables(): Promise<Receivables> { return (await apiClient.get<Receivables>('/invoices/receivables')).data; }
  async config(): Promise<InvoicingConfig> { return (await apiClient.get<InvoicingConfig>('/invoices/config')).data; }
  async unbilled(projectId: string): Promise<Unbilled> { return (await apiClient.get<Unbilled>('/invoices/unbilled', { params: { projectId } })).data; }
  async document(id: string): Promise<RenderedDocument> { return (await apiClient.get<RenderedDocument>(`/invoices/${id}/document`)).data; }
  async pdf(id: string): Promise<DownloadedFile> { return fetchPdf(`/invoices/${id}/pdf`, `invoice-${id}.pdf`); }

  async draft(input: DraftInput): Promise<Invoice> { return (await apiClient.post<Invoice>('/invoices/draft', input)).data; }
  async recompute(id: string): Promise<Invoice> { return (await apiClient.post<Invoice>(`/invoices/${id}/recompute`, {})).data; }
  async updateNotes(id: string, notes: string): Promise<Invoice> { return (await apiClient.patch<Invoice>(`/invoices/${id}`, { notes })).data; }
  async addLine(id: string, line: ManualLineInput): Promise<Invoice> { return (await apiClient.post<Invoice>(`/invoices/${id}/lines`, line)).data; }
  async updateLine(id: string, lineId: string, changes: Partial<ManualLineInput>): Promise<Invoice> {
    return (await apiClient.put<Invoice>(`/invoices/${id}/lines/${lineId}`, changes)).data;
  }
  async removeLine(id: string, lineId: string, reason: string): Promise<Invoice> {
    return (await apiClient.delete<Invoice>(`/invoices/${id}/lines/${lineId}`, { body: { reason } })).data;
  }
  async setExchangeRate(id: string, input: { rate: number; source: string; asOf: string }): Promise<Invoice> {
    return (await apiClient.put<Invoice>(`/invoices/${id}/exchange-rate`, input)).data;
  }
  async action(id: string, action: 'submit' | 'approve' | 'issue', note = ''): Promise<Invoice> {
    return (await apiClient.post<Invoice>(`/invoices/${id}/${action}`, { note })).data;
  }
  async withReason(id: string, action: 'cancel' | 'return-to-draft', reason: string): Promise<Invoice> {
    return (await apiClient.post<Invoice>(`/invoices/${id}/${action}`, { reason })).data;
  }
  async recordPayment(id: string, input: PaymentInput): Promise<Invoice> { return (await apiClient.post<Invoice>(`/invoices/${id}/payments`, input)).data; }
  async recordTds(id: string, input: TdsInput): Promise<Invoice> { return (await apiClient.post<Invoice>(`/invoices/${id}/tds`, input)).data; }
  async updateTdsCertificate(id: string, tdsId: string, input: { certificateStatus: 'Pending' | 'Received'; quarter: string | null }): Promise<Invoice> {
    return (await apiClient.patch<Invoice>(`/invoices/${id}/tds/${tdsId}`, input)).data;
  }
  async email(id: string, input: { to: string | null; message: string }): Promise<{ to: string }> {
    return (await apiClient.post<{ to: string }>(`/invoices/${id}/email`, input)).data;
  }
  async reminders(id: string): Promise<ReminderOverview> { return (await apiClient.get<ReminderOverview>(`/invoices/${id}/reminders`)).data; }
  async reminderControl(id: string, action: 'pause' | 'resume', reason: string): Promise<ReminderOverview> {
    return (await apiClient.post<ReminderOverview>(`/invoices/${id}/reminders/${action}`, { reason })).data;
  }
  async sendReminderNow(id: string): Promise<ReminderRow> { return (await apiClient.post<ReminderRow>(`/invoices/${id}/reminders/send-now`, {})).data; }
  async createCreditNote(id: string, input: { type: CreditNoteType; reason: string; credits: { lineId: string; amount: number }[] }): Promise<CreditNote> {
    return (await apiClient.post<CreditNote>(`/invoices/${id}/credit-notes`, input)).data;
  }
}

export class CreditNoteRepository {
  async list(filters: { status?: string; invoiceId?: string; search?: string } = {}): Promise<CreditNote[]> {
    return fetchAllPages<CreditNote>('/credit-notes', { ...filters });
  }
  async get(id: string): Promise<CreditNote> { return (await apiClient.get<CreditNote>(`/credit-notes/${id}`)).data; }
  async document(id: string): Promise<RenderedDocument> { return (await apiClient.get<RenderedDocument>(`/credit-notes/${id}/document`)).data; }
  async pdf(id: string): Promise<DownloadedFile> { return fetchPdf(`/credit-notes/${id}/pdf`, `credit-note-${id}.pdf`); }
  async action(id: string, action: 'approve' | 'issue', note = ''): Promise<CreditNote> {
    return (await apiClient.post<CreditNote>(`/credit-notes/${id}/${action}`, { note })).data;
  }
  async cancel(id: string, reason: string): Promise<CreditNote> { return (await apiClient.post<CreditNote>(`/credit-notes/${id}/cancel`, { reason })).data; }
}

export const invoiceRepository = new InvoiceRepository();
export const creditNoteRepository = new CreditNoteRepository();
