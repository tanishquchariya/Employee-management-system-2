import mongoose from 'mongoose';
import { toJSONPlugin } from './plugins.js';
import { COUNTRY_CODES, CURRENCIES, INDIAN_STATE_NAMES } from '../config/billing.reference.js';

/*
 * A client the company bills. Domestic clients are in India, bill in INR and
 * carry a GSTIN unless they are unregistered; export clients carry a country
 * and a foreign currency. Cross-field rules live in the client service.
 */
export const CLIENT_TYPES = ['Domestic', 'Export'];
export const CLIENT_STATUSES = ['Active', 'Inactive'];

const addressSchema = new mongoose.Schema(
  {
    line1: { type: String, required: true, trim: true, maxlength: 200 },
    line2: { type: String, trim: true, maxlength: 200, default: '' },
    city: { type: String, required: true, trim: true, maxlength: 120 },
    /* Domestic: one of INDIAN_STATES. Export: free text region, or null. */
    state: { type: String, trim: true, maxlength: 120, default: null },
    /* GST state code of `state`, domestic only. */
    stateCode: { type: String, default: null },
    /* Domestic: 6-digit PIN code. Export: the local postal code. */
    postalCode: { type: String, required: true, trim: true, maxlength: 12 },
  },
  { _id: false }
);

const clientSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    /* Lower-cased name: one client per name. */
    nameKey: { type: String, required: true },
    legalName: { type: String, required: true, trim: true, maxlength: 200 },
    type: { type: String, enum: CLIENT_TYPES, required: true },
    /* Null for an unregistered domestic client and for every export client. */
    gstin: { type: String, default: null, uppercase: true, trim: true },
    pan: { type: String, default: null, uppercase: true, trim: true },
    billingAddress: { type: addressSchema, required: true },
    country: { type: String, enum: COUNTRY_CODES, required: true },
    currency: { type: String, enum: CURRENCIES, required: true },
    contactName: { type: String, required: true, trim: true, maxlength: 120 },
    contactEmail: { type: String, required: true, trim: true, lowercase: true, maxlength: 200 },
    contactPhone: { type: String, trim: true, maxlength: 40, default: '' },
    /* Days from invoice to due date. Required: there is no default term. */
    paymentTermsDays: { type: Number, required: true, min: 0, max: 365 },
    status: { type: String, enum: CLIENT_STATUSES, required: true },
    /*
     * Payment reminders: an explicit choice, never defaulted. New clients make
     * it on the form; existing ones were set to true by migration 018. Unset
     * means undecided and no reminder is sent.
     */
    remindersEnabled: { type: Boolean, required: true },
    remindersReason: { type: String, trim: true, maxlength: 500, default: '' },
    remindersChangedBy: { type: String, default: null },
    remindersChangedAt: { type: Date, default: null },
    /* Set by migration 018 on the clients it decided for, so --revert can undo exactly those. */
    remindersMigrationBackup: { type: String, default: undefined },
    createdBy: { type: String, required: true },
    updatedBy: { type: String, default: null },
  },
  { timestamps: true, optimisticConcurrency: true }
);

clientSchema.plugin(toJSONPlugin);
clientSchema.index({ nameKey: 1 }, { unique: true, name: 'client_name_unique' });
clientSchema.index({ status: 1, type: 1 });

export const DOMESTIC_STATES = INDIAN_STATE_NAMES;
export const Client = mongoose.model('Client', clientSchema);
export default Client;
