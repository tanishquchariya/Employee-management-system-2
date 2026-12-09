/**
 * Personnel documents: real files, uploaded as raw bytes and read back through
 * a short-lived presigned URL. The server identifies the file by its bytes;
 * the checks here are only to save the user a wasted upload.
 */
import { apiClient } from './api/client';
import type { DocumentCategory, EmployeeDocument } from '../types/employee';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

/** Extension → the content type the server will identify the bytes as. */
const TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/** For the file picker's `accept` attribute. */
export const DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx';

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
};

/** A reason the file would be refused, or null. UX only — the server decides. */
export function preCheckDocument(file: File): string | null {
  if (!TYPE_BY_EXTENSION[extensionOf(file.name)]) {
    return 'Choose a PDF, JPG, PNG or Word (.docx) file.';
  }
  if (file.size === 0) return 'This file is empty.';
  if (file.size > MAX_DOCUMENT_BYTES) {
    return `This file is ${formatFileSize(file.size)}. Documents may be at most 10 MB.`;
  }
  return null;
}

/** "512 B", "48 KB", "3.4 MB"; "" when there is no size. */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** Maps the server's presented document; nothing missing is filled in. */
export function toEmployeeDocument(raw: Record<string, unknown>): EmployeeDocument {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    category: str(raw.category),
    hasFile: raw.hasFile === true,
    originalName: str(raw.originalName),
    mimeType: str(raw.mimeType),
    sizeBytes: typeof raw.sizeBytes === 'number' ? raw.sizeBytes : null,
    uploadedAt: str(raw.uploadedAt),
    uploadedByName: str(raw.uploadedByName),
    link: str(raw.link),
  };
}

export const toEmployeeDocuments = (raw: unknown): EmployeeDocument[] =>
  Array.isArray(raw) ? raw.map((d) => toEmployeeDocument(d as Record<string, unknown>)) : [];

export interface DocumentUploadMeta {
  name: string;
  category: DocumentCategory;
}

export interface DocumentDownload {
  url: string;
  expiresAt: string;
  fileName: string;
  mimeType: string | null;
  sizeBytes: number | null;
}

async function uploadTo(path: string, file: File, meta: DocumentUploadMeta): Promise<EmployeeDocument[]> {
  const type = TYPE_BY_EXTENSION[extensionOf(file.name)] ?? 'application/octet-stream';
  const res = await apiClient.post<{ documents?: unknown }>(path, undefined, {
    rawBody: file,
    headers: {
      'Content-Type': type,
      // Percent-encoded so non-ASCII names survive HTTP headers.
      'X-Document-Name': encodeURIComponent(meta.name),
      'X-Document-Category': encodeURIComponent(meta.category),
      'X-File-Name': encodeURIComponent(file.name),
    },
  });
  return toEmployeeDocuments(res.data?.documents);
}

async function downloadFrom(path: string): Promise<DocumentDownload> {
  const res = await apiClient.get<DocumentDownload>(path);
  if (!res.data?.url) throw new Error('The server did not return a download link.');
  return res.data;
}

/** Navigates to the presigned URL; the server signs it as an attachment, so the page stays put. */
export function startDownload(download: DocumentDownload): void {
  window.location.assign(download.url);
}

export const ownDocumentsApi = {
  upload: (file: File, meta: DocumentUploadMeta) => uploadTo('/profile/documents', file, meta),
  download: (id: string) => downloadFrom(`/profile/documents/${encodeURIComponent(id)}/download`),
  async remove(id: string): Promise<void> {
    await apiClient.delete(`/profile/documents/${encodeURIComponent(id)}`);
  },
};

export const employeeDocumentsApi = {
  async list(employeeId: string): Promise<EmployeeDocument[]> {
    const res = await apiClient.get<unknown>(`/employees/${encodeURIComponent(employeeId)}/documents`);
    return toEmployeeDocuments(res.data);
  },
  upload: (employeeId: string, file: File, meta: DocumentUploadMeta) =>
    uploadTo(`/employees/${encodeURIComponent(employeeId)}/documents`, file, meta),
  download: (employeeId: string, id: string) =>
    downloadFrom(`/employees/${encodeURIComponent(employeeId)}/documents/${encodeURIComponent(id)}/download`),
  async remove(employeeId: string, id: string): Promise<void> {
    await apiClient.delete(`/employees/${encodeURIComponent(employeeId)}/documents/${encodeURIComponent(id)}`);
  },
};
