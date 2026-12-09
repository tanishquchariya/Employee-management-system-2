import React, { useRef, useState } from 'react';
import { formatAppDate } from '../../shared/formatters';
import { FileText, Download, Trash2, FileCheck, Plus, Search, Loader2, ExternalLink } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../../../components/ui/Card';
import { Dialog } from '../../../components/ui/Dialog';
import { Button } from '../../../components/ui/Button';
import { Badge } from '../../../components/ui/Badge';
import { Input } from '../../../components/ui/Input';
import { DOCUMENT_CATEGORIES, type DocumentCategory, type EmployeeDocument } from '../../../types/employee';
import { useToast } from '../../../context/ToastContext';
import {
  DOCUMENT_ACCEPT,
  formatFileSize,
  preCheckDocument,
  startDownload,
  type DocumentDownload,
  type DocumentUploadMeta,
} from '../../../services/employeeDocuments';

interface DocumentsTabProps {
  documents: EmployeeDocument[];
  /** Omitted when the viewer may not upload. */
  onUpload?: (file: File, meta: DocumentUploadMeta) => Promise<void>;
  /** Omitted when the viewer may not delete. */
  onDelete?: (id: string) => Promise<void>;
  onDownload: (id: string) => Promise<DocumentDownload>;
  title?: string;
  description?: string;
}

const NO_FILE = 'No file attached';
const errorMessage = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;

export const DocumentsTab: React.FC<DocumentsTabProps> = ({
  documents,
  onUpload,
  onDelete,
  onDownload,
  title = 'Personnel Documents & Certificates',
  description = 'Identification files, employment contracts, tax forms and certificates',
}) => {
  const { addToast } = useToast();
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Upload form
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [docName, setDocName] = useState('');
  const [docCategory, setDocCategory] = useState<DocumentCategory | ''>('');
  const [isUploading, setIsUploading] = useState(false);

  const categoriesPresent = [...new Set(documents.map((d) => d.category).filter((c): c is string => Boolean(c)))];
  const filteredDocs = documents.filter((doc) => {
    const matchesCat = selectedCategory === 'All' || doc.category === selectedCategory;
    const matchesSearch = doc.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCat && matchesSearch;
  });

  const resetForm = () => {
    setFile(null);
    setFileError(null);
    setDocName('');
    setDocCategory('');
    if (fileInput.current) fileInput.current.value = '';
  };

  const closeUpload = () => {
    if (isUploading) return;
    resetForm();
    setIsUploadOpen(false);
  };

  const handleFileChosen = (chosen: File | null) => {
    setFile(chosen);
    setFileError(chosen ? preCheckDocument(chosen) : null);
    // The display name starts as the chosen file's own name, which the user may edit.
    if (chosen && !docName.trim()) setDocName(chosen.name.replace(/\.[^.]+$/, ''));
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpload) return;
    if (!file) {
      setFileError('Choose a file to upload.');
      return;
    }
    const problem = preCheckDocument(file);
    if (problem) {
      setFileError(problem);
      return;
    }
    if (!docName.trim()) {
      addToast({ title: 'Missing name', message: 'Give the document a name.', type: 'error' });
      return;
    }
    if (!docCategory) {
      addToast({ title: 'Missing category', message: 'Choose a category for the document.', type: 'error' });
      return;
    }

    try {
      setIsUploading(true);
      await onUpload(file, { name: docName.trim(), category: docCategory });
      addToast({ title: 'Document uploaded', message: `"${docName.trim()}" was stored.`, type: 'success' });
      resetForm();
      setIsUploadOpen(false);
    } catch (err) {
      addToast({ title: 'Upload failed', message: errorMessage(err, 'The document could not be uploaded.'), type: 'error' });
    } finally {
      setIsUploading(false);
    }
  };

  const handleDownload = async (doc: EmployeeDocument) => {
    try {
      setBusyId(doc.id);
      startDownload(await onDownload(doc.id));
    } catch (err) {
      addToast({ title: 'Download failed', message: errorMessage(err, 'The document could not be downloaded.'), type: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (doc: EmployeeDocument) => {
    if (!onDelete) return;
    if (!confirm(`Delete "${doc.name}"? ${doc.hasFile ? 'The stored file is removed too.' : ''}`)) return;
    try {
      setBusyId(doc.id);
      await onDelete(doc.id);
      addToast({ title: 'Document deleted', message: `"${doc.name}" was removed.`, type: 'info' });
    } catch (err) {
      addToast({ title: 'Delete failed', message: errorMessage(err, 'The document could not be deleted.'), type: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const pillClass = (active: boolean) =>
    `px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
      active ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground'
    }`;

  return (
    <div className="space-y-6">
      <Card className="border-border shadow-sm">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <CardTitle className="text-base font-extrabold flex items-center gap-2">
              <FileCheck className="h-4 w-4 text-primary" />
              {title}
            </CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>

          {onUpload && (
            <Button onClick={() => setIsUploadOpen(true)} size="sm" className="font-bold rounded-xl gap-1.5 cursor-pointer">
              <Plus className="h-4 w-4" /> Upload Document
            </Button>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pb-2 border-b border-border">
            <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0">
              <button type="button" onClick={() => setSelectedCategory('All')} className={pillClass(selectedCategory === 'All')}>
                All Documents ({documents.length})
              </button>
              {categoriesPresent.map((cat) => (
                <button key={cat} type="button" onClick={() => setSelectedCategory(cat)} className={pillClass(selectedCategory === cat)}>
                  {cat} ({documents.filter((d) => d.category === cat).length})
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-60">
              <Search className="h-3.5 w-3.5 absolute left-3 top-2.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search document name..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-background border border-input rounded-xl pl-8 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>

          {filteredDocs.length === 0 ? (
            <div className="text-center py-12 border-2 border-dashed border-border rounded-2xl bg-muted/10 space-y-2">
              <FileText className="h-8 w-8 text-muted-foreground mx-auto" />
              <p className="text-xs font-bold text-foreground">No documents found</p>
              <p className="text-[11px] text-muted-foreground">
                {documents.length === 0 ? 'Nothing has been uploaded yet.' : 'Try another category or search.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredDocs.map((doc) => {
                const size = formatFileSize(doc.sizeBytes);
                const busy = busyId === doc.id;
                return (
                  <div
                    key={doc.id}
                    className="p-4 rounded-2xl border border-border bg-card hover:bg-muted/20 transition-all space-y-3 flex flex-col justify-between"
                  >
                    <div className="flex items-start gap-3">
                      <div className="p-3 rounded-2xl bg-primary/10 text-primary border border-primary/20 shrink-0 mt-0.5">
                        <FileText className="h-5 w-5" />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <h4 className="font-extrabold text-foreground text-xs leading-snug break-all">{doc.name}</h4>
                        {doc.originalName && doc.originalName !== doc.name && (
                          <p className="text-[10px] text-muted-foreground break-all">{doc.originalName}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground font-semibold">
                          {doc.category && (
                            <Badge variant="outline" className="text-[9px] font-bold px-1.5 py-0">{doc.category}</Badge>
                          )}
                          {doc.hasFile ? (
                            size && <span className="font-mono">{size}</span>
                          ) : (
                            <span className="italic">{NO_FILE}</span>
                          )}
                          {!doc.hasFile && doc.link && (
                            <a href={doc.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                              <ExternalLink className="h-3 w-3" /> Link
                            </a>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-border/60 text-xs">
                      <span className="text-[10px] text-muted-foreground">
                        {doc.uploadedAt && (
                          <>
                            Uploaded {formatAppDate(doc.uploadedAt)}
                            {doc.uploadedByName && <> by {doc.uploadedByName}</>}
                          </>
                        )}
                      </span>

                      <div className="flex items-center gap-1">
                        <Button
                          aria-label={doc.hasFile ? `Download ${doc.name}` : NO_FILE}
                          title={doc.hasFile ? 'Download' : NO_FILE}
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={!doc.hasFile || busy}
                          onClick={() => handleDownload(doc)}
                          className="h-7 w-7 p-0 rounded-lg cursor-pointer"
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5 text-foreground" />}
                        </Button>
                        {onDelete && (
                          <Button
                            aria-label={`Delete ${doc.name}`}
                            title="Delete document"
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleDelete(doc)}
                            className="h-7 w-7 p-0 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* The shared Dialog: a real dialog role, focus kept inside, Escape closes it. */}
      {onUpload && (
        <Dialog
          isOpen={isUploadOpen}
          onClose={closeUpload}
          title="Upload Document"
          description="PDF, JPG, PNG or Word (.docx), up to 10 MB"
          maxWidth="md"
        >
            <form onSubmit={handleUploadSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="document-file" className="text-xs font-bold text-foreground block">File</label>
                <input
                  id="document-file"
                  ref={fileInput}
                  type="file"
                  accept={DOCUMENT_ACCEPT}
                  disabled={isUploading}
                  onChange={(e) => handleFileChosen(e.target.files?.[0] ?? null)}
                  className="block w-full text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-primary"
                />
                {file && !fileError && (
                  <p className="text-[10px] text-muted-foreground font-mono">{file.name} · {formatFileSize(file.size)}</p>
                )}
                {fileError && <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">{fileError}</p>}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="document-name" className="text-xs font-bold text-foreground block">Document name</label>
                <Input
                  id="document-name"
                  value={docName}
                  onChange={(e) => setDocName(e.target.value)}
                  maxLength={200}
                  disabled={isUploading}
                  className="text-xs bg-background"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="document-category" className="text-xs font-bold text-foreground block">Category</label>
                <select
                  id="document-category"
                  value={docCategory}
                  onChange={(e) => setDocCategory(e.target.value as DocumentCategory | '')}
                  disabled={isUploading}
                  required
                  className="w-full h-9 bg-background border border-input rounded-xl px-2.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <option value="" disabled>Select a category</option>
                  {DOCUMENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <Button type="button" variant="outline" size="sm" onClick={closeUpload} disabled={isUploading} className="rounded-xl">
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={isUploading || !file || Boolean(fileError)} className="rounded-xl font-bold gap-1.5">
                  {isUploading ? (<><Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading…</>) : 'Upload'}
                </Button>
              </div>
            </form>
        </Dialog>
      )}
    </div>
  );
};
