import * as service from './client.service.js';
import * as audit from '../audit/audit.service.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';

const PAGE = '/projects/clients';
const actorOf = (req) => ({ name: req.user.name, id: String(req.user.id) });

export const list = asyncHandler(async (req, res) => {
  const { data, meta } = await service.list(req.query);
  return sendPaginated(res, { data, meta, message: 'Clients retrieved.' });
});

export const options = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Active clients retrieved.', data: await service.options() }));

export const getById = asyncHandler(async (req, res) =>
  sendSuccess(res, { message: 'Client retrieved.', data: await service.getById(req.params.id) }));

/** Turning reminders on or off is its own audit row, with the reason. */
async function auditReminderChoice(req, client, change) {
  if (!change) return;
  await audit.record(req, {
    action: change.to ? 'client.reminders_on' : 'client.reminders_off',
    module: 'Projects',
    page: PAGE,
    entityType: 'Client',
    entityId: client.id,
    description: change.to
      ? `Payment reminders turned on for ${client.name}${change.reason ? `: ${change.reason}` : '.'}`
      : `${client.name} opted out of payment reminders: ${change.reason}`,
    severity: 'warning',
    changes: { remindersEnabled: { from: change.from, to: change.to } },
  });
}

export const create = asyncHandler(async (req, res) => {
  const { client, reminderChange } = await service.create(req.body, actorOf(req));
  await audit.record(req, {
    action: 'client.create',
    module: 'Projects',
    page: PAGE,
    entityType: 'Client',
    entityId: client.id,
    description: `Created client ${client.name} (${client.type}, ${client.currency}, GST ${client.gstStatus}).`,
    changes: { status: { from: null, to: client.status }, remindersEnabled: { from: null, to: client.remindersEnabled } },
  });
  await auditReminderChoice(req, client, reminderChange?.to === false ? reminderChange : null);
  return sendCreated(res, client, 'Client created.');
});

export const update = asyncHandler(async (req, res) => {
  const { client, changes, reminderChange } = await service.update(req.params.id, req.body, actorOf(req));
  await audit.record(req, {
    action: 'client.update',
    module: 'Projects',
    page: PAGE,
    entityType: 'Client',
    entityId: client.id,
    description: `Updated client ${client.name}.`,
    changes: Object.keys(changes).length ? changes : null,
  });
  await auditReminderChoice(req, client, reminderChange);
  return sendSuccess(res, { message: 'Client updated.', data: client });
});

export const setStatus = asyncHandler(async (req, res) => {
  const { client, from } = await service.setStatus(req.params.id, req.body.status, actorOf(req));
  await audit.record(req, {
    action: 'client.status',
    module: 'Projects',
    page: PAGE,
    entityType: 'Client',
    entityId: client.id,
    description: `Marked client ${client.name} ${client.status}.`,
    severity: 'warning',
    changes: from === client.status ? null : { status: { from, to: client.status } },
  });
  return sendSuccess(res, { message: `Client marked ${client.status}.`, data: client });
});
