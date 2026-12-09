import * as service from './timesheet.service.js';
import * as audit from '../audit/audit.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess } from '../../utils/ApiResponse.js';

const actorOf = (req) => ({ name: req.user.name, id: String(req.user.id) });

export const mine = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Timesheet retrieved.', data: await service.getMine(req.user, req.query.weekStart) }));

export const myStatus = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'This week\'s timesheet status.', data: await service.myWeekStatus(req.user) }));

export const save = asyncHandler(async (req, res) => {
  const week = await service.saveMine(req.user, req.params.weekStart, req.body, actorOf(req));
  await audit.record(req, {
    action: 'timesheet.save',
    module: 'Projects',
    page: '/projects/timesheets',
    entityType: 'Timesheet',
    entityId: week.timesheet?.id ?? '',
    description: `Saved the timesheet for the week of ${week.weekStart}: ${week.timesheet?.totalHours ?? 0} hour(s) across ${week.timesheet?.lines.length ?? 0} project(s).`,
  });
  return sendSuccess(res, { message: 'Timesheet saved as a draft.', data: week });
});

export const submit = asyncHandler(async (req, res) => {
  const { week, submitted } = await service.submitMine(req.user, req.params.weekStart, req.body, actorOf(req));
  await audit.record(req, {
    action: 'timesheet.submit',
    module: 'Projects',
    page: '/projects/timesheets',
    entityType: 'Timesheet',
    entityId: week.timesheet?.id ?? '',
    description: `Submitted hours for the week of ${week.weekStart}: ${submitted.map((s) => `${s.projectCode} ${s.hours}h`).join(', ')}.`,
    changes: { status: { from: 'Draft', to: 'Submitted' } },
  });
  return sendSuccess(res, { message: 'Hours submitted for approval.', data: week });
});

export const approvals = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Timesheet lines retrieved.', data: await service.approvals(req.user, req.query) }));

/** One audit row per decision, naming the hours, the person, the project and the comment. */
function decisionEntry(req, { sheet, line, project, label, from, to }, action, verb) {
  const note = req.body.comment || req.body.reason;
  return {
    action: `timesheet.${action}`,
    module: 'Projects',
    page: '/projects/approvals',
    entityType: 'Timesheet',
    entityId: String(sheet._id),
    description: `${verb} ${line.totalHours} hour(s) of ${label} on ${project.code} for the week of ${sheet.weekStart}${note ? `: ${note}` : ''}.`,
    severity: action === 'approve' ? 'info' : 'warning',
    changes: { status: { from: from, to: to } },
  };
}

const decided = (res, result) => sendSuccess(res, {
  message: `Hours ${result.to === 'Draft' ? 'reopened' : result.to.toLowerCase()}.`,
  data: { timesheetId: String(result.sheet._id), lineId: result.line.id, status: result.to },
});

export const approve = asyncHandler(async (req, res) => {
  const result = await service.decide(req.user, req.params.id, req.params.lineId, 'approve', req.body, actorOf(req));
  await audit.record(req, decisionEntry(req, result, 'approve', 'Approved'));
  return decided(res, result);
});

export const reject = asyncHandler(async (req, res) => {
  const result = await service.decide(req.user, req.params.id, req.params.lineId, 'reject', req.body, actorOf(req));
  await audit.record(req, decisionEntry(req, result, 'reject', 'Rejected'));
  return decided(res, result);
});

export const reopen = asyncHandler(async (req, res) => {
  const result = await service.decide(req.user, req.params.id, req.params.lineId, 'reopen', req.body, actorOf(req));
  await audit.record(req, decisionEntry(req, result, 'reopen', 'Reopened'));
  return decided(res, result);
});
