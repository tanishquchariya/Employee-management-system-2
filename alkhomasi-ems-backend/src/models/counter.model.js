import mongoose from 'mongoose';

/**
 * Atomic sequence counters, one document per prefix.
 *
 * Replaces deriving the next employee code from the highest existing one. That
 * approach had two faults:
 *
 *   1. It sorted `employeeCode` lexicographically, so once codes reached five
 *      digits `"EMP-9999" > "EMP-10000"` and the generator permanently
 *      re-derived from EMP-9999. Every subsequent create collided and
 *      onboarding stopped entirely.
 *   2. It was read-then-write with no lock, so two concurrent creates read the
 *      same maximum and produced the same code — well before that boundary.
 *
 * `$inc` inside `findOneAndUpdate` is atomic, which fixes both: the sequence is
 * numeric so there is no ordering problem, and the increment cannot interleave.
 *
 * The unique index on `employeeCode` stays as the backstop. If a counter is
 * ever reseeded wrongly, the index refuses the duplicate rather than letting it
 * through silently.
 */
const counterSchema = new mongoose.Schema(
  {
    // The code prefix this counter serves, e.g. 'EMP'.
    prefix: { type: String, required: true, unique: true, uppercase: true, trim: true },
    // Last issued number. The next code is `${prefix}-${seq + 1}`.
    seq: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true }
);

export const Counter = mongoose.model('Counter', counterSchema);

/**
 * Reserves and returns the next code for a prefix.
 *
 * Upserts, so the counter document's own creation race is handled by MongoDB
 * rather than by a check-then-create in application code.
 */
export async function nextSequence(prefix = 'EMP') {
  const counter = await Counter.findOneAndUpdate(
    { prefix: prefix.toUpperCase() },
    { $inc: { seq: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  return counter.seq;
}

export default Counter;
