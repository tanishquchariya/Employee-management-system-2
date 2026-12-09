import mongoose from 'mongoose';

/**
 * Failed sign-in counters, keyed by account AND client address.
 *
 * Counting per account let anyone lock any account out from anywhere by typing
 * a wrong password five times. Keyed per (account, IP), a stranger's failures
 * lock only that stranger's address out of that account. Stored in MongoDB
 * rather than in process memory so every instance behind a balancer sees the
 * same counts; the TTL index reaps rows once their window has passed.
 */
const loginAttemptSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    ipAddress: { type: String, default: '' },
    count: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

loginAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const LoginAttempt = mongoose.model('LoginAttempt', loginAttemptSchema);
export default LoginAttempt;
