/**
 * Saving a file the API returned (an invoice PDF): the name the server gave
 * it, and a browser download from an object URL that is revoked afterwards.
 */

/** The file name from a Content-Disposition header, else the fallback. Never a path. */
export function fileNameFromDisposition(header: string | null | undefined, fallback: string): string {
  if (!header) return fallback;
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  let name: string | null = null;
  if (encoded) {
    try { name = decodeURIComponent(encoded[1].trim()); } catch { name = null; }
  }
  if (!name) name = /filename\s*=\s*"([^"]*)"/i.exec(header)?.[1] ?? /filename\s*=\s*([^;\s]+)/i.exec(header)?.[1] ?? null;
  const safe = name?.split(/[\\/]/).pop()?.trim();
  return safe || fallback;
}

/** Starts a download of `blob` as `fileName`; the object URL is released once the click has been dispatched. */
export function saveBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    // Revoked on the next tick: the click has handed the URL to the download by then.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
