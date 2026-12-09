import { z } from 'zod';
import mongoose from 'mongoose';
import { Router } from 'express';
import { Notification, NOTIFICATION_CATEGORIES, NOTIFICATION_PRIORITIES } from '../../models/notification.model.js';
import { User } from '../../models/user.model.js';
import { ApiError } from '../../utils/ApiError.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { sendSuccess, sendCreated, sendPaginated } from '../../utils/ApiResponse.js';
import { getPaginationParams, buildPaginationMeta, buildSearchFilter } from '../../utils/pagination.js';
import { validate } from '../../middleware/validate.middleware.js';
import { requireAnyPermission } from '../../middleware/rbac.middleware.js';
import { PERMISSIONS, ALL_ROLES, ROLES } from '../../config/permissions.js';
import * as audit from '../audit/audit.service.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');

// ------------------------------------------------------------ Validation

export const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    search: z.string().max(200).optional(),
    category: z.union([z.enum(NOTIFICATION_CATEGORIES), z.literal('all')]).optional(),
    priority: z.union([z.enum(NOTIFICATION_PRIORITIES), z.literal('all')]).optional(),
    status: z.enum(['all', 'read', 'unread']).optional(),
  }),
};

export const createSchema = {
  body: z.object({
    title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(200),
    message: z.string().trim().min(3, 'Message must be at least 3 characters.').max(4000),
    category: z.enum(NOTIFICATION_CATEGORIES).optional().default('announcement'),
    priority: z.enum(NOTIFICATION_PRIORITIES).optional().default('medium'),
    recipientId: objectId.nullable().optional(),
    targetRoles: z.array(z.enum(ALL_ROLES)).max(10).optional(),
    actionUrl: z.string().max(500).optional(),
    actionLabel: z.string().max(80).optional(),
    expiresAt: z.coerce.date().optional(),
  }),
};

const idParamSchema = { params: z.object({ id: objectId }) };

// --------------------------------------------------------------- Service

/**
 * Builds the filter that decides what a given user may see: notifications
 * addressed to them directly, broadcasts, and role-targeted announcements.
 */
function visibilityFilter(user) {
  return {
    $and: [
      {
        $or: [
          // An ObjectId, not the string id: aggregate() does not cast, and stats uses this.
          { recipient: new mongoose.Types.ObjectId(String(user.id)) },
          { recipient: null, targetRoles: { $size: 0 } },
          { recipient: null, targetRoles: user.role },
        ],
      },
      { $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] },
    ],
  };
}

/** Read state is per-user, tracked via readBy rather than a shared flag. */
function present(doc, userId) {
  const record = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const readBy = (record.readBy || []).map(String);
  const shaped = {
    ...record,
    id: String(record._id ?? record.id),
    read: readBy.includes(String(userId)),
    recipientId: record.recipient ? String(record.recipient) : null,
  };
  delete shaped._id;
  delete shaped.__v;
  delete shaped.readBy;
  delete shaped.recipient;
  return shaped;
}

export async function list(query, user) {
  const { page, limit, skip } = getPaginationParams(query, { defaultLimit: 50 });

  const clauses = [visibilityFilter(user)];
  if (query.category && query.category !== 'all') clauses.push({ category: query.category });
  if (query.priority && query.priority !== 'all') clauses.push({ priority: query.priority });
  if (query.status === 'read') clauses.push({ readBy: user.id });
  if (query.status === 'unread') clauses.push({ readBy: { $ne: user.id } });

  const search = buildSearchFilter(query.search, ['title', 'message']);
  if (search) clauses.push(search);

  const filter = { $and: clauses };

  const [docs, totalItems] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments(filter),
  ]);

  return { data: docs.map((doc) => present(doc, user.id)), meta: buildPaginationMeta({ page, limit, totalItems }) };
}

export async function stats(user) {
  const base = visibilityFilter(user);
  const [total, unread, byCategory] = await Promise.all([
    Notification.countDocuments(base),
    Notification.countDocuments({ $and: [base, { readBy: { $ne: user.id } }] }),
    Notification.aggregate([
      { $match: base },
      { $group: { _id: '$category', count: { $sum: 1 } } },
    ]),
  ]);

  return {
    total,
    unread,
    read: total - unread,
    byCategory: byCategory.reduce((acc, row) => ({ ...acc, [row._id]: row.count }), {}),
  };
}

export async function create(payload, sender) {
  const { recipientId, ...rest } = payload;

  if (recipientId) {
    const recipient = await User.findById(recipientId);
    if (!recipient) throw ApiError.badRequest('The intended recipient could not be found.');
  }

  const created = await Notification.create({
    ...rest,
    recipient: recipientId || null,
    targetRoles: payload.targetRoles || [],
    sender: { name: sender.name, role: sender.role },
  });

  return present(created, sender.id);
}

/** 404, not 403, for a notification the caller cannot see: its existence is not theirs to learn. */
export async function markRead(id, user) {
  const visible = { $and: [{ _id: id }, visibilityFilter(user)] };
  const notification = await Notification.findOne(visible);
  if (!notification) throw ApiError.notFound('That notification could not be found.');
  await Notification.updateOne({ _id: id }, { $addToSet: { readBy: user.id } });
  const updated = await Notification.findById(id).lean();
  return present(updated, user.id);
}

export async function markAllRead(user) {
  const result = await Notification.updateMany(
    { $and: [visibilityFilter(user), { readBy: { $ne: user.id } }] },
    { $addToSet: { readBy: user.id } }
  );
  return { modifiedCount: result.modifiedCount };
}

/** "Clear" hides items for this user only; broadcasts stay intact for others. */
export async function clearForUser(user) {
  const result = await Notification.deleteMany({ recipient: user.id });
  await Notification.updateMany(
    { $and: [visibilityFilter(user), { recipient: null }] },
    { $addToSet: { readBy: user.id } }
  );
  return { deletedCount: result.deletedCount };
}

export async function remove(id, user) {
  const notification = await Notification.findById(id);
  if (!notification) throw ApiError.notFound('That notification could not be found.');

  const isOwn = String(notification.recipient ?? '') === String(user.id);
  const isAdmin = [ROLES.SUPER_ADMIN, ROLES.HR_ADMIN].includes(user.role);
  if (!isOwn && !isAdmin) {
    throw ApiError.forbidden('You may only delete notifications addressed to you.');
  }

  await Notification.deleteOne({ _id: id });
  return { id: String(id) };
}

// ------------------------------------------------------------ Controller

const controller = {
  list: asyncHandler(async (req, res) => {
    const { data, meta } = await list(req.query, req.user);
    return sendPaginated(res, { data, meta, message: 'Notifications retrieved.' });
  }),

  stats: asyncHandler(async (req, res) => {
    const data = await stats(req.user);
    return sendSuccess(res, { message: 'Notification statistics computed.', data });
  }),

  create: asyncHandler(async (req, res) => {
    const notification = await create(req.body, req.user);
    await audit.record(req, {
      action: 'notification.create',
      module: 'Notifications',
      // Raised by server-side jobs, not from a screen. Explicitly blank rather
      // than left to default, so a missing page reads as a decision.
      page: '',
      entityType: 'Notification',
      entityId: notification.id,
      description: `Published "${notification.title}" (${notification.category}).`,
    });
    return sendCreated(res, notification, 'Announcement published successfully.');
  }),

  markRead: asyncHandler(async (req, res) => {
    const data = await markRead(req.params.id, req.user);
    return sendSuccess(res, { message: 'Notification marked as read.', data });
  }),

  markAllRead: asyncHandler(async (req, res) => {
    const data = await markAllRead(req.user);
    return sendSuccess(res, { message: `${data.modifiedCount} notification(s) marked as read.`, data });
  }),

  clear: asyncHandler(async (req, res) => {
    const data = await clearForUser(req.user);
    return sendSuccess(res, { message: 'Your notification list has been cleared.', data });
  }),

  remove: asyncHandler(async (req, res) => {
    const data = await remove(req.params.id, req.user);
    return sendSuccess(res, { message: 'Notification deleted.', data });
  }),
};

// --------------------------------------------------------------- Routes

const router = Router();

router.get('/stats', controller.stats);
router.get('/', validate(listSchema), controller.list);
router.post(
  '/',
  requireAnyPermission(PERMISSIONS.ROLES_MANAGE, PERMISSIONS.SETTINGS_MANAGE, PERMISSIONS.EMPLOYEES_EDIT),
  validate(createSchema),
  controller.create
);
router.patch('/read-all', controller.markAllRead);
router.delete('/clear', controller.clear);
router.patch('/:id/read', validate(idParamSchema), controller.markRead);
router.delete('/:id', validate(idParamSchema), controller.remove);

export default router;
