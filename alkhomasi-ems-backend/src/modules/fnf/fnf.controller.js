import * as service from './fnf.service.js';
import * as audit from '../audit/audit.service.js';
import { recordSensitiveRead } from '../audit/sensitiveRead.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { userHasPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS } from '../../config/permissions.js';

const PAGE = '/payroll/fnf';
const actorOf = (req) => ({ name: req.user.name, id: String(req.user.id) });

/** One audit row per F&F action, on the Payroll module and the F&F screen. */
function entry(settlement, action, description, { severity = 'warning', changes = null } = {}) {
  return ({
    action: `fnf.${action}`,
    module: 'Payroll',
    page: PAGE,
    entityType: 'FnfSettlement',
    entityId: settlement.id,
    description: `${description} — ${settlement.employeeName} (${settlement.employeeCode}).`,
    severity,
    changes,
  });
}

const statusChange = (before, after) => (before === after ? null : { status: { from: before, to: after } });

export const list = asyncHandler(async (req, res) => {
  const { data, meta } = await service.list(req.query);
  return sendPaginated(res, { data, meta, message: 'Full & Final settlements retrieved.' });
});

export const summary = asyncHandler(async (req, res) => {
  return sendSuccess(res, { message: 'Full & Final summary retrieved.', data: await service.summary() });
});

export const eligible = asyncHandler(async (req, res) => {
  return sendSuccess(res, { message: 'Employees awaiting a Full & Final settlement.', data: await service.eligible() });
});

export const configStatus = asyncHandler(async (req, res) => {
  return sendSuccess(res, { message: 'Full & Final configuration status.', data: await service.configStatus() });
});

export const getById = asyncHandler(async (req, res) => {
  const settlement = await service.getById(req.params.id);
  await recordSensitiveRead(req, {
    action: 'fnf.statement_read',
    module: 'Payroll',
    entityType: 'FnfSettlement',
    entityId: settlement.id,
    subjectName: `${settlement.employeeName} (F&F)`,
    fields: ['baseSalary', 'allowances', 'deductions'],
    ownRecord: String(settlement.employeeId) === String(req.user.employeeId),
  });
  return sendSuccess(res, { message: 'Full & Final settlement retrieved.', data: settlement });
});

export const create = asyncHandler(async (req, res) => {
  const settlement = await service.create(req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'create', `Created a Full & Final settlement (${settlement.status})`,
    { changes: { status: { from: null, to: settlement.status } } }));
  return sendCreated(res, settlement, settlement.status === 'OnHold'
    ? 'Settlement created on hold: the employee absconded. HR must release it before it can proceed.'
    : 'Full & Final settlement created as a draft.');
});

export const recompute = asyncHandler(async (req, res) => {
  const settlement = await service.recompute(req.params.id, actorOf(req));
  await audit.record(req, entry(settlement, 'recompute', 'Recomputed a draft Full & Final settlement', { severity: 'info' }));
  return sendSuccess(res, { message: 'Settlement recomputed.', data: settlement });
});

export const addLine = asyncHandler(async (req, res) => {
  const { settlement, line } = await service.addLine(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'line_add', `Added ${line.kind} line "${line.description}" (${line.type})`));
  return sendCreated(res, settlement, 'Line added and settlement recomputed.');
});

export const removeLine = asyncHandler(async (req, res) => {
  const { settlement, line } = await service.removeLine(req.params.id, req.params.lineId, actorOf(req));
  await audit.record(req, entry(settlement, 'line_remove', `Removed ${line.kind} line "${line.description}" (${line.type})`));
  return sendSuccess(res, { message: 'Line removed and settlement recomputed.', data: settlement });
});

export const waiveNotice = asyncHandler(async (req, res) => {
  const settlement = await service.waiveNotice(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'notice_waive', `Waived notice period recovery: ${req.body.reason}`, { severity: 'critical' }));
  return sendSuccess(res, { message: 'Notice recovery waived.', data: settlement });
});

export const forfeitGratuity = asyncHandler(async (req, res) => {
  const settlement = await service.forfeitGratuity(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'gratuity_forfeit', `Forfeited gratuity: ${req.body.reason}`, { severity: 'critical' }));
  return sendSuccess(res, { message: 'Gratuity forfeited.', data: settlement });
});

const decisionText = (d) => `${d.by} on ${new Date(d.at).toISOString().slice(0, 10)}: ${d.reason}`;

export const revokeWaiver = asyncHandler(async (req, res) => {
  const { settlement, revoked } = await service.revokeNoticeWaiver(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'waiver_revoked',
    `Revoked the notice recovery waiver (waived by ${decisionText(revoked)}): ${req.body.reason}`, { severity: 'critical' }));
  return sendSuccess(res, { message: 'Notice recovery waiver revoked; the settlement was recomputed.', data: settlement });
});

export const revokeForfeiture = asyncHandler(async (req, res) => {
  const { settlement, revoked } = await service.revokeGratuityForfeiture(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'forfeiture_revoked',
    `Revoked the gratuity forfeiture (forfeited by ${decisionText(revoked)}): ${req.body.reason}`, { severity: 'critical' }));
  return sendSuccess(res, { message: 'Gratuity forfeiture revoked; the settlement was recomputed.', data: settlement });
});

export const releaseHold = asyncHandler(async (req, res) => {
  const settlement = await service.releaseHold(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'hold_release', `Released the hold: ${req.body.reason}`,
    { severity: 'critical', changes: statusChange('OnHold', settlement.status) }));
  return sendSuccess(res, { message: 'Hold released; the settlement is a draft again.', data: settlement });
});

export const submit = asyncHandler(async (req, res) => {
  const settlement = await service.submit(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'submit', 'Submitted a Full & Final settlement for finance approval',
    { changes: statusChange('Draft', settlement.status) }));
  return sendSuccess(res, { message: 'Settlement submitted for approval.', data: settlement });
});

export const approve = asyncHandler(async (req, res) => {
  const settlement = await service.approve(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'approve', 'Approved a Full & Final settlement',
    { severity: 'critical', changes: statusChange('Submitted', settlement.status) }));
  return sendSuccess(res, { message: 'Settlement approved.', data: settlement });
});

export const returnToDraft = asyncHandler(async (req, res) => {
  const canApprove = await userHasPermission(req.user, PERMISSIONS.FNF_APPROVE);
  const before = (await service.getById(req.params.id)).status;
  const settlement = await service.returnToDraft(req.params.id, req.body, actorOf(req), { canApprove });
  await audit.record(req, entry(settlement, 'return', `Returned the settlement to draft: ${req.body.reason}`,
    { changes: statusChange(before, settlement.status) }));
  return sendSuccess(res, { message: 'Settlement returned to draft and recomputed.', data: settlement });
});

export const markPaid = asyncHandler(async (req, res) => {
  const settlement = await service.markPaid(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'paid', `Marked paid on ${settlement.paymentDate} (reference ${settlement.paymentReference})`,
    { severity: 'critical', changes: statusChange('Approved', settlement.status) }));
  return sendSuccess(res, { message: 'Settlement marked paid.', data: settlement });
});

export const cancel = asyncHandler(async (req, res) => {
  const before = (await service.getById(req.params.id)).status;
  const settlement = await service.cancel(req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(settlement, 'cancel', `Cancelled the settlement: ${req.body.reason}`,
    { changes: statusChange(before, settlement.status) }));
  return sendSuccess(res, { message: 'Settlement cancelled.', data: settlement });
});
