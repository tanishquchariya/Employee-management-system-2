import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

export const NOTIFICATION_CATEGORIES = ['announcement', 'payroll', 'leave', 'attendance', 'performance'];
export const NOTIFICATION_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const notificationSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: 200 },
    message: { type: String, required: true, maxlength: 4000 },
    category: { type: String, enum: NOTIFICATION_CATEGORIES, default: 'announcement', index: true },
    priority: { type: String, enum: NOTIFICATION_PRIORITIES, default: 'medium', index: true },

    // null recipient = broadcast to everyone (or to targetRoles when supplied).
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    targetRoles: { type: [String], default: [] },

    // For broadcasts, per-user read state lives here rather than on a flag.
    readBy: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: [] },
    read: { type: Boolean, default: false },

    actionUrl: { type: String, default: '' },
    actionLabel: { type: String, default: '' },
    sender: {
      type: { _id: false, name: String, role: String },
      default: () => ({ name: 'System', role: 'System' }),
    },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    expiresAt: { type: Date, default: null },
  },
  { timestamps: true }
);

notificationSchema.plugin(toJSONPlugin);
notificationSchema.index({ createdAt: -1 });

export const Notification = mongoose.model('Notification', notificationSchema);
export default Notification;
