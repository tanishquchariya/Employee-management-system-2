import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileNameFromDisposition, saveBlob } from './fileDownload';

describe('fileNameFromDisposition', () => {
  it('reads the quoted file name the API sends', () => {
    expect(fileNameFromDisposition('attachment; filename="AK-26-27-0001.pdf"', 'x.pdf')).toBe('AK-26-27-0001.pdf');
  });

  it('prefers the RFC 5987 form and decodes it', () => {
    expect(fileNameFromDisposition(`attachment; filename="a.pdf"; filename*=UTF-8''AK%2FCN%20note.pdf`, 'x.pdf')).toBe('CN note.pdf');
  });

  it('reads an unquoted name', () => {
    expect(fileNameFromDisposition('attachment; filename=Draft-PRJ-0001-abc.pdf', 'x.pdf')).toBe('Draft-PRJ-0001-abc.pdf');
  });

  it('falls back when the header is missing, empty or names no file', () => {
    expect(fileNameFromDisposition(null, 'fallback.pdf')).toBe('fallback.pdf');
    expect(fileNameFromDisposition('', 'fallback.pdf')).toBe('fallback.pdf');
    expect(fileNameFromDisposition('attachment', 'fallback.pdf')).toBe('fallback.pdf');
    expect(fileNameFromDisposition('attachment; filename=""', 'fallback.pdf')).toBe('fallback.pdf');
  });

  it('never keeps a directory part', () => {
    expect(fileNameFromDisposition('attachment; filename="../../etc/AK.pdf"', 'x.pdf')).toBe('AK.pdf');
  });
});

describe('saveBlob', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('clicks a download link for an object URL and revokes the URL afterwards', () => {
    vi.useFakeTimers();
    const create = vi.fn(() => 'blob:pdf-1');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    const clicked: { href: string; download: string }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.href, download: this.download });
    });

    const blob = new Blob(['%PDF-1.7'], { type: 'application/pdf' });
    saveBlob(blob, 'AK-26-27-0001.pdf');

    expect(create).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([{ href: 'blob:pdf-1', download: 'AK-26-27-0001.pdf' }]);
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:pdf-1');
  });
});
