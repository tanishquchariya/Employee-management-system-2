import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';

/*
 * Finance's sign-off of the GST rates, recorded by scripts/gst-sign-off.mjs.
 * Append-only: each sign-off is a new row and the latest one applies.
 */
const gstSignOffSchema = new mongoose.Schema(
  {
    confirmed: { type: Boolean, required: true },
    source: { type: String, required: true, trim: true, maxlength: 500 },
    rates: {
      type: [{ _id: false, sacCode: { type: String, required: true }, ratePercent: { type: Number, required: true, min: 0, max: 100 } }],
      default: [],
    },
    confirmedBy: { type: String, required: true, trim: true, maxlength: 150 },
    confirmedAt: { type: Date, required: true },
  },
  { timestamps: true }
);

gstSignOffSchema.plugin(toJSONPlugin);
gstSignOffSchema.index({ confirmedAt: -1 });

export const GstSignOff = mongoose.model('GstSignOff', gstSignOffSchema);
export default GstSignOff;
