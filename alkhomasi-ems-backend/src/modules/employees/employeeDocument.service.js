import crypto from 'crypto';
import express from 'express';
import { Employee, DOCUMENT_CATEGORIES } from '../../models/employee.model.js';
import { ApiError } from '../../utils/ApiError.js';
import * as storage from '../../services/objectStorage.service.js';
import { extensionFor } from '../../services/fileSignatures.js';
import * as audit from '../audit/audit.service.js';
import { recordSensitiveRead } from '../audit/sensitiveRead.js';
import { env } from '../../config/env.js';
import { presentDocument, presentDocuments } from './employeeDocument.presenter.js';

export { presentDocument, presentDocuments };

/**
 * Employee personnel documents: real files in object storage, one record per
 * file on the employee. Shared by the self-service routes (`/profile/documents`)
 * and the HR routes (`/employees/:id/documents`); the routes decide WHO, this
 * module does the work once.
 */

/** The most documents one employee record may hold. */
export const MAX_EMPLOYEE_DOCUMENTS = 50;

const KIND = 'EMPLOYEE_DOCUMENT';
const MB = 1024 * 1024;

/* ------------------------------------------------------------------ *
 * Upload body and metadata
 * ------------------------------------------------------------------ */

const ACCEPTED_TYPES = storage.acceptedContentTypesFor(KIND);
const SIZE_LIMIT = storage.sizeLimitFor(KIND);

const rawParser = express.raw({
  // Generic binary is accepted too: some browsers send no type for .docx. The bytes decide.
  type: [...ACCEPTED_TYPES, 'application/octet-stream'],
  limit: SIZE_LIMIT,
});

/**
 * Refuses early when storage is off, then reads the body with a hard cap and a
 * message that names the limit.
 */
export function documentBodyParser(req, res, next) {
  try {
    storage.assertConfigured();
  } catch (err) {
    return next(err);
  }
  return rawParser(req, res, (err) => {
    if (err?.type === 'entity.too.large') {
      const sent = Number(err.length ?? req.headers['content-length']);
      return next(new ApiError(
        413,
        `${Number.isFinite(sent) ? `This file is ${(sent / MB).toFixed(1)} MB. ` : ''}`
          + `Documents may be at most ${(SIZE_LIMIT / MB).toFixed(0)} MB.`,
        { code: 'FILE_TOO_LARGE' }
      ));
    }
    return next(err);
  });
}

/** Header values are percent-encoded UTF-8, so non-ASCII names survive HTTP headers. */
function readMeta(req, header, queryKey) {
  const raw = req.headers[header] ?? req.query?.[queryKey];
  if (raw === undefined || raw === null) return undefined;
  const text = Array.isArray(raw) ? raw[0] : String(raw);
  try {
    return decodeURIComponent(text);
  } catch {
    throw ApiError.unprocessable(`The ${header} value is not valid percent-encoded text.`);
  }
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function requireText(value, { label, header, max }) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw ApiError.unprocessable(`${label} is required (${header}).`);
  if (text.length > max) throw ApiError.unprocessable(`${label} may be at most ${max} characters.`);
  if (CONTROL_CHARS.test(text)) throw ApiError.unprocessable(`${label} contains control characters.`);
  return text;
}

export function readUploadMetadata(req) {
  const name = requireText(readMeta(req, 'x-document-name', 'name'),
    { label: 'A document name', header: 'X-Document-Name', max: 200 });
  const category = readMeta(req, 'x-document-category', 'category');
  if (!DOCUMENT_CATEGORIES.includes(category)) {
    throw ApiError.unprocessable(
      `The category (X-Document-Category) must be one of: ${DOCUMENT_CATEGORIES.join(', ')}.`
    );
  }
  const given = requireText(readMeta(req, 'x-file-name', 'fileName'),
    { label: 'The original file name', header: 'X-File-Name', max: 255 });
  // Only the last path segment of a client file name is kept.
  const originalName = given.split(/[\\/]/).pop().trim();
  if (!originalName) throw ApiError.unprocessable('The original file name is required (X-File-Name).');
  return { name, category, originalName };
}

/* ------------------------------------------------------------------ *
 * Operations
 * ------------------------------------------------------------------ */

async function loadEmployee(employeeId) {
  const employee = await Employee.findById(employeeId)
    .select('_id employeeCode firstName lastName documents').lean();
  if (!employee) throw ApiError.notFound('That employee could not be found.');
  return employee;
}

const subjectOf = (employee) => `${employee.firstName} ${employee.lastName} (${employee.employeeCode})`;

function findDocument(employee, documentId) {
  const doc = (employee.documents ?? []).find((d) => String(d.id) === String(documentId));
  if (!doc) throw ApiError.notFound('That document could not be found.');
  return doc;
}

export async function listDocuments(employeeId) {
  const employee = await loadEmployee(employeeId);
  return presentDocuments(employee.documents);
}

/**
 * Stores one file and records it. `ownRecord` only changes the audit wording.
 */
export async function uploadDocument(req, employeeId, { ownRecord }) {
  const meta = readUploadMetadata(req);
  if (!Buffer.isBuffer(req.body)) {
    throw ApiError.unprocessable(
      'A document must be sent as raw file bytes with one of these content types: '
      + `${[...ACCEPTED_TYPES, 'application/octet-stream'].join(', ')}. `
      + `This request declared "${req.headers['content-type'] || '(nothing)'}".`
    );
  }

  const employee = await loadEmployee(employeeId);
  if ((employee.documents ?? []).length >= MAX_EMPLOYEE_DOCUMENTS) {
    throw ApiError.unprocessable(`A profile may hold at most ${MAX_EMPLOYEE_DOCUMENTS} documents. Remove one first.`);
  }

  const declared = String(req.headers['content-type'] ?? '').split(';')[0].trim();
  const { key, contentType, bytes } = await storage.storeObject({
    kind: KIND,
    body: req.body,
    // Generic binary declares nothing to compare against.
    declaredContentType: declared === 'application/octet-stream' ? '' : declared,
  });

  const record = {
    id: `doc-${crypto.randomUUID()}`,
    name: meta.name,
    category: meta.category,
    storageKey: key,
    originalName: meta.originalName,
    mimeType: contentType,
    sizeBytes: bytes,
    uploadedBy: req.user?.id,
    uploadedByName: req.user?.name ?? '',
    uploadedAt: new Date(),
  };

  // The count condition sits in the filter, so the cap holds under concurrent uploads.
  const updated = await Employee.findOneAndUpdate(
    { _id: employeeId, [`documents.${MAX_EMPLOYEE_DOCUMENTS - 1}`]: { $exists: false } },
    { $push: { documents: record } },
    { new: true }
  ).select('documents');
  if (!updated) {
    try { await storage.deleteObject(key); } catch { /* orphan only; the refusal below is what matters */ }
    throw ApiError.unprocessable(`A profile may hold at most ${MAX_EMPLOYEE_DOCUMENTS} documents. Remove one first.`);
  }

  await audit.record(req, {
    action: ownRecord ? 'profile.document_upload' : 'employee.document_upload',
    module: ownRecord ? 'Profile' : 'Employees',
    entityType: 'Employee',
    entityId: ownRecord ? String(employeeId) : employee.employeeCode,
    description: `${ownRecord ? 'Uploaded own' : `Uploaded for ${subjectOf(employee)} a`} document "${record.name}" `
      + `(${record.category}, ${contentType}, ${(bytes / 1024).toFixed(0)} KB).`,
    severity: ownRecord ? 'info' : 'warning',
    changes: { documents: { from: '(none)', to: record.id } },
  });

  return { document: presentDocument(record), documents: presentDocuments(updated.documents) };
}

/** Name for the download: the original name, with the identified type's extension. */
function downloadName(doc) {
  const original = String(doc.originalName || doc.name || 'document');
  const ext = extensionFor(doc.mimeType);
  if (!ext) return original;
  const current = original.includes('.') ? original.split('.').pop().toLowerCase() : '';
  const same = current === ext || (ext === 'jpg' && current === 'jpeg');
  return same ? original : `${original}.${ext}`;
}

/**
 * A short-lived presigned URL for one document, issued after the route's
 * permission check. Another person's document is logged as a sensitive read.
 */
export async function issueDownload(req, employeeId, documentId, { ownRecord }) {
  const employee = await loadEmployee(employeeId);
  const doc = findDocument(employee, documentId);
  if (!doc.storageKey) {
    throw ApiError.notFound('No file is attached to this document; it is a reference-only record.');
  }

  const fileName = downloadName(doc);
  const url = await storage.createDownloadUrl(doc.storageKey, { filename: fileName });
  const expiresAt = new Date(Date.now() + env.storage.downloadUrlTtlSeconds * 1000).toISOString();

  if (ownRecord) {
    await audit.record(req, {
      action: 'profile.document_download',
      module: 'Profile',
      entityType: 'Employee',
      entityId: String(employeeId),
      description: `Downloaded own document "${doc.name}".`,
    });
  } else {
    await recordSensitiveRead(req, {
      action: 'employee.document_download',
      module: 'Employees',
      entityType: 'Employee',
      entityId: employee.employeeCode,
      subjectName: subjectOf(employee),
      description: `Downloaded document "${doc.name}" (${doc.category ?? 'uncategorised'}) of ${subjectOf(employee)}.`,
      ownRecord: false,
    });
  }

  return {
    url,
    expiresAt,
    fileName,
    mimeType: doc.mimeType ?? null,
    sizeBytes: Number.isFinite(doc.sizeBytes) ? doc.sizeBytes : null,
  };
}

/**
 * Removes the record, then the stored object (best effort: a failed delete
 * leaves an orphan, which the audit row names).
 */
export async function removeDocument(req, employeeId, documentId, { ownRecord }) {
  const employee = await loadEmployee(employeeId);
  const doc = findDocument(employee, documentId);

  const updated = await Employee.findByIdAndUpdate(
    employeeId,
    { $pull: { documents: { id: doc.id } } },
    { new: true }
  ).select('documents');
  if (!updated) throw ApiError.notFound('That employee could not be found.');

  let objectNote = '';
  if (doc.storageKey) {
    try {
      await storage.deleteObject(doc.storageKey);
      objectNote = ' The stored file was deleted.';
    } catch (err) {
      objectNote = ` The stored file could not be deleted (${err.message}) and remains in storage.`;
    }
  }

  await audit.record(req, {
    action: ownRecord ? 'profile.document_remove' : 'employee.document_remove',
    module: ownRecord ? 'Profile' : 'Employees',
    entityType: 'Employee',
    entityId: ownRecord ? String(employeeId) : employee.employeeCode,
    description: `${ownRecord ? 'Removed own' : `Removed from ${subjectOf(employee)} the`} document "${doc.name}"`
      + `${(doc.category ?? doc.type) ? ` (${doc.category ?? doc.type})` : ''}.${objectNote}`,
    severity: 'warning',
  });

  return presentDocuments(updated.documents);
}

export default {
  MAX_EMPLOYEE_DOCUMENTS,
  presentDocument,
  presentDocuments,
  documentBodyParser,
  readUploadMetadata,
  listDocuments,
  uploadDocument,
  issueDownload,
  removeDocument,
};
