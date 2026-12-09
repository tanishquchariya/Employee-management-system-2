/**
 * The client-facing shape of one personnel document. Imports nothing, so the
 * employee presenter can use it anywhere.
 *
 * Never carries `storageKey`. A value the record does not hold stays null; a
 * legacy reference-only record reports `hasFile: false` and nothing invented.
 */
const isWebLink = (value) => {
  try {
    const url = new URL(String(value ?? ''));
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};

export function presentDocument(raw) {
  const doc = raw ?? {};
  const hasFile = Boolean(doc.storageKey);
  let uploadedAt = null;
  if (doc.uploadedAt) uploadedAt = new Date(doc.uploadedAt).toISOString();
  else if (doc.uploadDate) uploadedAt = String(doc.uploadDate);

  return {
    id: String(doc.id ?? ''),
    name: doc.name ?? '',
    category: doc.category ?? doc.type ?? null,
    hasFile,
    originalName: hasFile ? doc.originalName ?? null : null,
    mimeType: hasFile ? doc.mimeType ?? null : null,
    sizeBytes: hasFile && Number.isFinite(doc.sizeBytes) ? doc.sizeBytes : null,
    uploadedAt,
    uploadedById: doc.uploadedBy ? String(doc.uploadedBy) : null,
    uploadedByName: doc.uploadedByName || null,
    // A legacy record's own web link, when it had one.
    link: !hasFile && isWebLink(doc.url) ? String(doc.url) : null,
  };
}

export const presentDocuments = (docs) => (Array.isArray(docs) ? docs.map(presentDocument) : []);

export default { presentDocument, presentDocuments };
