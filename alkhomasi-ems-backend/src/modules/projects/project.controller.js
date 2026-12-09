import * as service from './project.service.js';
import * as audit from '../audit/audit.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';

const PAGE = '/projects';
const actorOf = (req) => ({ name: req.user.name, id: String(req.user.id) });

/** Every project action is one audit row on the project, so its Activity tab reads them back. */
function entry(project, action, description, { severity = 'info', changes = null } = {}) {
  return {
    action: `project.${action}`,
    module: 'Projects',
    page: PAGE,
    entityType: 'Project',
    entityId: String(project._id ?? project.id),
    description: `${project.code}: ${description}`,
    severity,
    changes,
  };
}

const allocationChanges = (allocation) => (allocation?.changed?.length
  ? Object.fromEntries(allocation.changed.map((c) => [`allocation ${c.employeeCode}`, { from: c.from, to: c.to }]))
  : {});

export const list = asyncHandler(async (req, res) => {
  const { data, meta } = await service.list(req.user, req.query);
  return sendPaginated(res, { data, meta, message: 'Projects retrieved.' });
});

export const summary = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Project summary retrieved.', data: await service.summary(req.user) }));

export const managerOptions = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Eligible project managers retrieved.', data: await service.eligibleManagers() }));

export const forEmployee = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Project assignments retrieved.', data: await service.forEmployee(req.user, req.params.employeeId) }));

export const getById = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Project retrieved.', data: await service.getById(req.user, req.params.id) }));

export const create = asyncHandler(async (req, res) => {
  const project = await service.create(req.user, req.body, actorOf(req));
  await audit.record(req, entry(project, 'create', `Created ${project.billingModel} project "${project.name}" for ${project.clientName} (Draft).`,
    { changes: { status: { from: null, to: 'Draft' } } }));
  return sendCreated(res, project, `Project ${project.code} created as a draft.`);
});

export const update = asyncHandler(async (req, res) => {
  const { project, changes } = await service.update(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(project, 'update', `Updated project "${project.name}".`, { changes: Object.keys(changes).length ? changes : null }));
  return sendSuccess(res, { message: 'Project updated.', data: project });
});

export const changeStatus = asyncHandler(async (req, res) => {
  const { project, from, allocation } = await service.changeStatus(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(project, 'status', `Moved from ${from} to ${project.status}${req.body.reason ? `: ${req.body.reason}` : ''}.`,
    { severity: 'warning', changes: { status: { from: from, to: project.status }, ...allocationChanges(allocation) } }));
  return sendSuccess(res, { message: `Project is now ${project.status}.`, data: project });
});

export const listAssignments = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Project team retrieved.', data: await service.listAssignments(req.user, req.params.id) }));

export const addAssignment = asyncHandler(async (req, res) => {
  const { project, assignment, label, allocation } = await service.addAssignment(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(project, 'assignment_add',
    `Assigned ${label} as ${assignment.role} at ${assignment.allocationPercent}% from ${assignment.startDate} to ${assignment.endDate ?? 'project end'}${assignment.billable ? ', billable' : ', non-billable'}.`,
    { changes: { assignment: { from: null, to: String(assignment._id) }, ...allocationChanges(allocation) } }));
  return sendCreated(res, await service.listAssignments(req.user, req.params.id), 'Team member assigned.');
});

export const updateAssignment = asyncHandler(async (req, res) => {
  const { project, label, changes, allocation } = await service.updateAssignment(req.user, req.params.id, req.params.assignmentId, req.body, actorOf(req));
  await audit.record(req, entry(project, 'assignment_update', `Changed the assignment of ${label}.`,
    { changes: { ...changes, ...allocationChanges(allocation) } }));
  return sendSuccess(res, { message: 'Assignment updated.', data: await service.listAssignments(req.user, req.params.id) });
});

export const removeAssignment = asyncHandler(async (req, res) => {
  const { project, label, allocation, removed } = await service.removeAssignment(req.user, req.params.id, req.params.assignmentId);
  await audit.record(req, entry(project, 'assignment_remove', `Removed ${label} (${removed.role}, ${removed.allocationPercent}%) from the team.`,
    { severity: 'warning', changes: { assignment: { from: String(removed._id), to: null }, ...allocationChanges(allocation) } }));
  return sendSuccess(res, { message: 'Assignment removed.', data: await service.listAssignments(req.user, req.params.id) });
});

export const addMilestone = asyncHandler(async (req, res) => {
  const { project, milestone } = await service.addMilestone(req.user, req.params.id, req.body, actorOf(req));
  await audit.record(req, entry(project, 'milestone_add',
    `Added milestone "${milestone.name}" due ${milestone.dueDate} (${milestone.amount !== null ? `${milestone.amount} ${project.currency}` : `${milestone.percentage}% of contract`}).`));
  return sendCreated(res, await service.getById(req.user, req.params.id), 'Milestone added.');
});

export const updateMilestone = asyncHandler(async (req, res) => {
  const { project, milestone, before } = await service.updateMilestone(req.user, req.params.id, req.params.milestoneId, req.body, actorOf(req));
  const changes = {};
  for (const key of Object.keys(before)) if (before[key] !== milestone[key]) changes[key] = { from: before[key], to: milestone[key] };
  await audit.record(req, entry(project, 'milestone_update', `Updated milestone "${milestone.name}".`, { changes: Object.keys(changes).length ? changes : null }));
  return sendSuccess(res, { message: 'Milestone updated.', data: await service.getById(req.user, req.params.id) });
});

export const setMilestoneStatus = asyncHandler(async (req, res) => {
  const { project, milestone, from } = await service.setMilestoneStatus(req.user, req.params.id, req.params.milestoneId, req.body, actorOf(req));
  await audit.record(req, entry(project, 'milestone_status',
    `Milestone "${milestone.name}" moved from ${from} to ${milestone.status}${milestone.completedOn ? ` (completed ${milestone.completedOn})` : ''}.`,
    { severity: milestone.status === 'Completed' ? 'warning' : 'info', changes: { status: { from, to: milestone.status } } }));
  return sendSuccess(res, { message: `Milestone is now ${milestone.status}.`, data: await service.getById(req.user, req.params.id) });
});

export const removeMilestone = asyncHandler(async (req, res) => {
  const { project, milestone } = await service.removeMilestone(req.user, req.params.id, req.params.milestoneId, actorOf(req));
  await audit.record(req, entry(project, 'milestone_remove', `Removed milestone "${milestone.name}".`, { severity: 'warning' }));
  return sendSuccess(res, { message: 'Milestone removed.', data: await service.getById(req.user, req.params.id) });
});

export const hours = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Project hours retrieved.', data: await service.hours(req.user, req.params.id) }));

export const activity = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Project activity retrieved.', data: await service.activity(req.user, req.params.id) }));
