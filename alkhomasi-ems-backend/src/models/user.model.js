import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { ALL_ROLES, ROLES } from '../config/permissions.js';
import { toJSONPlugin } from './plugins.js';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true, maxlength: 120 },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please supply a valid email address'],
    },
    // select:false keeps the hash out of every query result unless explicitly requested.
    password: { type: String, required: true, minlength: 8, select: false },
    role: { type: String, enum: ALL_ROLES, default: ROLES.EMPLOYEE, index: true },
    employeeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null, index: true },
    department: { type: String, default: '' },
    title: { type: String, default: '' },
    isActive: { type: Boolean, default: true, index: true },
    mustChangePassword: { type: Boolean, default: false },

    // Incremented on logout-all / password change to invalidate every issued token.
    tokenVersion: { type: Number, default: 0 },

    lastLoginAt: { type: Date, default: null },
    failedLoginAttempts: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    passwordChangedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

userSchema.plugin(toJSONPlugin);

userSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, env.security.bcryptSaltRounds);
  this.passwordChangedAt = new Date();
  next();
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.methods.isLocked = function isLocked() {
  return Boolean(this.lockedUntil && this.lockedUntil > new Date());
};

/** Shape returned to the client after login and from GET /auth/me. */
/**
 * Shapes the user object the client receives.
 *
 * `id` is the linked EMPLOYEE id when one exists, not the account id. That
 * looks surprising, but it is the contract the UI was built against: some two
 * dozen components treat `currentUser.id` as an employee identifier — matching
 * attendance rows, filtering payslips, applying for leave, checking whether a
 * profile is your own. Returning the account id there would make every one of
 * those comparisons silently fail to match.
 *
 * The account id remains available as `userId`, and `employeeId` is exposed
 * explicitly, so anything needing the true account identity still has it. The
 * JWT `sub` is always the account id and is unaffected by this.
 */
userSchema.methods.toAuthUser = function toAuthUser() {
  const employeeId = this.employeeId ? String(this.employeeId) : null;
  return {
    id: employeeId ?? String(this._id),
    userId: String(this._id),
    employeeId,
    name: this.name,
    email: this.email,
    role: this.role,
    department: this.department,
    title: this.title,
    mustChangePassword: Boolean(this.mustChangePassword),
  };
};

export const User = mongoose.model('User', userSchema);
export default User;
