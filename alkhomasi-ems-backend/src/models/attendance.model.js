import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

export const ATTENDANCE_STATUSES = ['Present', 'Late', 'Absent', 'Remote', 'On Leave', 'Half Day'];

const attendanceSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    date: { type: String, required: true, index: true }, // YYYY-MM-DD
    checkIn: { type: String, default: null },
    checkOut: { type: String, default: null },
    workHours: { type: Number, default: 0, min: 0 },
    overtimeHours: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ATTENDANCE_STATUSES, default: 'Present', index: true },
    lateMinutes: { type: Number, default: 0, min: 0 },
    notes: { type: String, default: '' },
    location: { type: String, default: '' },
    shift: { type: mongoose.Schema.Types.ObjectId, ref: 'Shift', default: null },
    shiftName: { type: String, default: '' },
    approvalStatus: { type: String, enum: ['Approved', 'Pending', 'Rejected'], default: 'Approved' },
    isOnBreak: { type: Boolean, default: false },
    breakStartTime: { type: String, default: null },
    totalBreakMinutes: { type: Number, default: 0, min: 0 },
    /* Pre-022 `workHours`/`overtimeHours`/`status`, so migration 022 can be reverted; absent on rows it did not change. */
    workHoursMigrationBackup: {
      type: { _id: false, workHours: Number, overtimeHours: Number, status: String },
      default: undefined,
      select: false,
    },
    source: { type: String, enum: ['Self', 'Admin', 'Correction', 'AutoClockOut'], default: 'Self' },
  },
  { timestamps: true }
);

attendanceSchema.plugin(toJSONPlugin);
// One attendance row per employee per day; enforced at the database level so a
// duplicate clock-in cannot slip through under concurrency.
attendanceSchema.index({ employee: 1, date: 1 }, { unique: true });
// Late entries, newest first, without an in-memory sort.
attendanceSchema.index({ status: 1, date: -1, lateMinutes: -1 });

/*
 * Invariants enforced on every write path.
 *
 * A record was observed with `checkOut` set AND `isOnBreak: true` — a state
 * that cannot describe anything real, since a break cannot still be running
 * after the shift ended. `clockOut` clears the flag correctly, so the
 * combination arrived by another route (an admin edit, or a break toggle racing
 * a clock-out). Enforcing it here covers every path rather than the one that
 * happened to be found.
 *
 * Times are also normalised to a single 12-hour format. One record stored
 * checkIn as "03:51 PM" and checkOut as "15:51", so the two could not be
 * compared without knowing which format each was in — and the computed
 * workHours was 0 as a result.
 */
function normaliseTimeOfDay(value) {
  if (!value || typeof value !== 'string') return value;
  const trimmed = value.trim();

  // Already 12-hour.
  if (/^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(trimmed)) {
    const [clock, meridiem] = trimmed.split(/\s+/);
    const [h, m] = clock.split(':');
    return `${String(Number(h)).padStart(2, '0')}:${m} ${meridiem.toUpperCase()}`;
  }

  // 24-hour -> 12-hour.
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return trimmed;
  const hours = Number(match[1]);
  const meridiem = hours >= 12 ? 'PM' : 'AM';
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  return `${String(twelve).padStart(2, '0')}:${match[2]} ${meridiem}`;
}

attendanceSchema.pre('save', function normaliseAttendance(next) {
  if (this.checkIn) this.checkIn = normaliseTimeOfDay(this.checkIn);
  if (this.checkOut) this.checkOut = normaliseTimeOfDay(this.checkOut);

  // A shift that has ended has no running break.
  if (this.checkOut && this.isOnBreak) {
    this.isOnBreak = false;
    this.breakStartTime = null;
  }

  next();
});

export { normaliseTimeOfDay };

export const AttendanceRecord = mongoose.model('AttendanceRecord', attendanceSchema);

const shiftSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    flexibleMinutes: { type: Number, default: 0, min: 0 },
    // The scheduled break, shown on the roster. Worked hours do not deduct it; they deduct recorded breaks.
    breakDurationMinutes: { type: Number, default: 60, min: 0 },
    /*
     * Paid break allowance: recorded break up to this many minutes counts as
     * worked; anything beyond is deducted. Null means no break is paid, so
     * every recorded break minute is deducted.
     */
    paidBreakMinutes: { type: Number, default: null, min: 0 },
    color: { type: String, default: '#6366f1' },
    description: { type: String, default: '' },
    assignedEmployees: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Employee' }], default: [] },
  },
  { timestamps: true }
);
shiftSchema.plugin(toJSONPlugin);
export const Shift = mongoose.model('Shift', shiftSchema);

const overtimeSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    date: { type: String, required: true },
    hours: { type: Number, required: true, min: 0.5, max: 12 },
    reason: { type: String, required: true, maxlength: 500 },
    status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending', index: true },
    rateMultiplier: { type: Number, default: 1.5, min: 1 },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approverName: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
    payrollCycle: { type: String, default: '' },
    /*
     * True while the claim is live (Pending or Approved). Exists so the unique
     * index below can be partial on a plain equality: MongoDB only accepts
     * `$in` in a partial filter from 6.0, and `$ne` never.
     */
    isActiveClaim: { type: Boolean, default: true },
  },
  { timestamps: true }
);
overtimeSchema.pre('save', function syncActiveClaim(next) {
  this.isActiveClaim = this.status !== 'Rejected';
  next();
});
/* One live overtime claim per employee per day; the read-then-create check alone could be raced. */
overtimeSchema.index(
  { employee: 1, date: 1 },
  { unique: true, partialFilterExpression: { isActiveClaim: true } }
);
overtimeSchema.plugin(toJSONPlugin);
export const OvertimeRequest = mongoose.model('OvertimeRequest', overtimeSchema);

const correctionSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    date: { type: String, required: true },
    requestedCheckIn: { type: String, required: true },
    requestedCheckOut: { type: String, required: true },
    reason: { type: String, required: true, maxlength: 500 },
    status: { type: String, enum: ['Pending', 'Approved', 'Rejected'], default: 'Pending', index: true },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approverName: { type: String, default: '' },
    comment: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
correctionSchema.plugin(toJSONPlugin);
export const AttendanceCorrectionRequest = mongoose.model('AttendanceCorrectionRequest', correctionSchema);

export default { AttendanceRecord, Shift, OvertimeRequest, AttendanceCorrectionRequest };
