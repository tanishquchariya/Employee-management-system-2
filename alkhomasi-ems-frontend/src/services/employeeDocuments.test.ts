import { describe, expect, it } from 'vitest';
import { formatFileSize, preCheckDocument, toEmployeeDocument, MAX_DOCUMENT_BYTES } from './employeeDocuments';

const fileOf = (name: string, size: number): File => {
  const file = new File(['x'], name);
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

describe('formatFileSize', () => {
  it('formats real byte counts', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(48 * 1024)).toBe('48 KB');
    expect(formatFileSize(3.4 * 1024 * 1024)).toBe('3.4 MB');
  });

  it('shows nothing when there is no size', () => {
    expect(formatFileSize(null)).toBe('');
    expect(formatFileSize(undefined)).toBe('');
  });
});

describe('preCheckDocument', () => {
  it('accepts the four supported extensions', () => {
    for (const name of ['a.pdf', 'b.JPG', 'c.jpeg', 'd.png', 'e.docx']) {
      expect(preCheckDocument(fileOf(name, 1000))).toBeNull();
    }
  });

  it('refuses other extensions, empty files and files over 10 MB', () => {
    expect(preCheckDocument(fileOf('a.exe', 1000))).toMatch(/PDF/);
    expect(preCheckDocument(fileOf('a.xlsx', 1000))).toMatch(/PDF/);
    expect(preCheckDocument(fileOf('a.pdf', 0))).toMatch(/empty/);
    expect(preCheckDocument(fileOf('a.pdf', MAX_DOCUMENT_BYTES + 1))).toMatch(/10 MB/);
  });
});

describe('toEmployeeDocument', () => {
  it('keeps a legacy record without a file honest', () => {
    const doc = toEmployeeDocument({ id: 'legacy-1', name: 'Old passport', category: 'Identity', hasFile: false, sizeBytes: null, uploadedAt: null });
    expect(doc.hasFile).toBe(false);
    expect(doc.sizeBytes).toBeNull();
    expect(doc.uploadedAt).toBeNull();
    expect(doc.uploadedByName).toBeNull();
  });

  it('never invents a category', () => {
    expect(toEmployeeDocument({ id: 'x', name: 'n' }).category).toBeNull();
  });
});
