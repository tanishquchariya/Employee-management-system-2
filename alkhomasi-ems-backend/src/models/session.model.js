import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/**
 * One row per issued refresh token. Storing only the SHA-256 hash means a
 * database leak does not hand an attacker usable tokens, and keeping server-side
 * rows is what makes logout genuinely terminate a session.
 */
const sessionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sessionId: { type: String, required: true, unique: true },
    refreshTokenHash: { type: String, required: true },
    userAgent: { type: String, default: '' },
    ipAddress: { type: String, default: '' },
    revokedAt: { type: Date, default: null },
    // Every session rotated out of one sign-in shares the first session's
    // familyId. Re-presenting a rotated token revokes the whole family.
    familyId: { type: String, default: null, index: true },
    // Set when this row was revoked by rotation: the sessionId that replaced it.
    replacedBy: { type: String, default: null },
    // Updated on each authenticated request, and used to enforce the
    // configured idle timeout. Distinct from `expiresAt`, which is the absolute
    // lifetime: a session can be within its lifetime and still idle out.
    lastActivityAt: { type: Date, default: Date.now, index: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

sessionSchema.plugin(toJSONPlugin);
// TTL index: expired sessions are reaped by MongoDB automatically.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

sessionSchema.methods.isActive = function isActive() {
  return !this.revokedAt && this.expiresAt > new Date();
};

export const Session = mongoose.model('Session', sessionSchema);
export default Session;
