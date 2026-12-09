import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

const batchSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    code: { type: String, default: '', uppercase: true, trim: true },
    startDate: { type: String, required: true },
    endDate: { type: String, required: true },
    mentorName: { type: String, default: '' },
    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    capacity: { type: Number, default: 20, min: 1 },
    status: { type: String, enum: ['Upcoming', 'Ongoing', 'Completed', 'Cancelled'], default: 'Upcoming', index: true },
    description: { type: String, default: '' },
  },
  { timestamps: true }
);
batchSchema.plugin(toJSONPlugin);
export const TraineeBatch = mongoose.model('TraineeBatch', batchSchema);

const traineeSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 120 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please supply a valid email address'],
    },
    /*
     * Required, and validated as an Indian mobile.
     *
     * This was `{ type: String, default: '' }` with no validation at any layer,
     * so a trainee could be registered with no contact number at all or with
     * "abcd" as one. The rule is the same isIndianMobile() check the employee
     * endpoints enforce — a trainee is a person the organisation has to be able
     * to reach.
     */
    phone: { type: String, required: [true, 'A mobile number is required'], trim: true },

    /*
     * Aadhaar: LAST FOUR DIGITS ONLY.
     *
     * The full twelve digits are validated at the API boundary and then
     * discarded — only the last four are stored, exactly as on the employee
     * record. Storing the full number would put it in the database, backups and
     * logs, and this system has no authentication authority that would justify
     * holding it. No Aadhaar image is accepted or stored either.
     *
     * See utils/indianIdentifiers.js for the reasoning, and
     * models/employee.model.js for the matching field.
     */
    aadhaarLast4: {
      type: String,
      default: '',
      trim: true,
      match: [/^(\d{4})?$/, 'Only the last four digits of an Aadhaar number are stored'],
    },
    batch: { type: mongoose.Schema.Types.ObjectId, ref: 'TraineeBatch', default: null, index: true },
    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    college: { type: String, default: '' },
    qualification: { type: String, default: '' },
    /*
     * Specialisation track, e.g. 'Software Engineering'.
     *
     * The registration form has always collected this, but there was no field
     * for it: the client sent `qualification: data.track` and read it back as
     * `track: raw.qualification`. So the two form fields shared one storage
     * slot, the qualification the user typed was discarded, and the directory's
     * Qualification column fell back to a hardcoded 'B.S. Computer Science' for
     * every trainee. One field each.
     */
    track: { type: String, default: '', trim: true, maxlength: 120 },
    joinDate: { type: String, default: () => new Date().toISOString().split('T')[0] },
    endDate: { type: String, default: '' },
    mentorName: { type: String, default: '' },
    stipend: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['Registered', 'In Training', 'Completed', 'Absorbed', 'Dropped'], default: 'Registered', index: true },
    // Set when a trainee is converted into a full employee record.
    convertedEmployee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);
traineeSchema.plugin(toJSONPlugin);
export const Trainee = mongoose.model('Trainee', traineeSchema);

export default { Trainee, TraineeBatch };
