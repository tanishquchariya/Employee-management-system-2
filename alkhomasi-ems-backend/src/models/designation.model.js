import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

const designationSchema = new mongoose.Schema(
  {
    title: { type: String, required: [true, 'Designation title is required'], unique: true, trim: true, maxlength: 100 },
    code: { type: String, default: '', uppercase: true, trim: true },
    department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    level: { type: String, enum: ['Entry', 'Junior', 'Mid', 'Senior', 'Lead', 'Executive'], default: 'Mid' },
    description: { type: String, default: '' },
    minSalary: { type: Number, default: 0, min: 0 },
    maxSalary: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ['Active', 'Inactive'], default: 'Active' },
  },
  { timestamps: true }
);

designationSchema.plugin(toJSONPlugin);

export const Designation = mongoose.model('Designation', designationSchema);
export default Designation;
