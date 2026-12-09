import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import * as documents from './employeeDocument.service.js';

/*
 * HR access to another employee's documents. The routes gate on
 * `employees.view_full` (read, download) and `employees.edit` + `view_full`
 * (upload, delete); managers and department heads hold neither.
 */
const isOwn = (req) => Boolean(req.user?.employeeId) && String(req.user.employeeId) === String(req.params.id);

export const list = asyncHandler(async (req, res) => {
  const data = await documents.listDocuments(req.params.id);
  return sendSuccess(res, { message: 'Documents retrieved.', data });
});

export const upload = asyncHandler(async (req, res) => {
  const { document, documents: list } = await documents.uploadDocument(req, req.params.id, { ownRecord: isOwn(req) });
  return sendSuccess(res, { statusCode: 201, message: 'Document uploaded.', data: { document, documents: list } });
});

export const download = asyncHandler(async (req, res) => {
  const data = await documents.issueDownload(req, req.params.id, req.params.docId, { ownRecord: isOwn(req) });
  // The body carries a credential; never cached.
  res.setHeader('Cache-Control', 'private, no-store');
  return sendSuccess(res, { message: 'Download URL issued.', data });
});

export const remove = asyncHandler(async (req, res) => {
  const data = await documents.removeDocument(req, req.params.id, req.params.docId, { ownRecord: isOwn(req) });
  return sendSuccess(res, { message: 'Document removed.', data });
});

export default { list, upload, download, remove };
