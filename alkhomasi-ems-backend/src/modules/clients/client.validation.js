import { z } from 'zod';
import { CLIENT_TYPES, CLIENT_STATUSES } from '../../models/client.model.js';
import { COUNTRY_CODES, CURRENCIES } from '../../config/billing.reference.js';
import { PAN_PATTERN } from '../../utils/indianIdentifiers.js';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a valid 24-character resource id.');
const blankToNull = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);

const address = z.object({
  line1: z.string().trim().min(1, 'Address line 1 is required.').max(200),
  line2: z.string().trim().max(200).optional().default(''),
  city: z.string().trim().min(1, 'City is required.').max(120),
  state: z.preprocess(blankToNull, z.string().trim().max(120).nullable()).optional().default(null),
  postalCode: z.string().trim().min(1, 'Postal code (PIN code for India) is required.').max(12),
});

/* Cross-field rules (GSTIN vs state, PIN vs postal code, INR vs export) are applied by the service. */
const clientBody = {
  name: z.string().trim().min(2, 'Client name is required.').max(160),
  legalName: z.string().trim().min(2, 'Legal name is required.').max(200),
  type: z.enum(CLIENT_TYPES, { error: `Client type must be one of: ${CLIENT_TYPES.join(', ')}.` }),
  gstin: z.preprocess(blankToNull, z.string().trim().toUpperCase().nullable()).optional().default(null),
  pan: z.preprocess(blankToNull, z.string().trim().toUpperCase()
    .regex(PAN_PATTERN, 'PAN must be 5 letters, 4 digits, then a letter (e.g. ABCDE1234F).').nullable()).optional().default(null),
  billingAddress: address,
  country: z.enum(COUNTRY_CODES, { error: 'Choose the client\'s country.' }),
  currency: z.enum(CURRENCIES, { error: `Billing currency must be one of: ${CURRENCIES.join(', ')}.` }),
  contactName: z.string().trim().min(2, 'Contact person is required.').max(120),
  contactEmail: z.string().trim().toLowerCase().email('Enter the contact\'s email address.'),
  contactPhone: z.string().trim().max(40).optional().default(''),
  paymentTermsDays: z.number({ error: (issue) => (issue.input === undefined ? 'Payment terms (days) are required.' : 'Payment terms must be a number of days.') })
    .int('Payment terms must be a whole number of days.').min(0).max(365),
};

/* Payment reminders: an explicit yes or no on create; optional on update (absent keeps the current choice). */
const remindersEnabled = z.boolean({ error: (issue) => (issue.input === undefined ? 'Choose whether this client receives payment reminders.' : 'Choose whether this client receives payment reminders.') });
const remindersReason = z.string().trim().max(500).optional().default('');

export const listSchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    status: z.enum(CLIENT_STATUSES).optional(),
    type: z.enum(CLIENT_TYPES).optional(),
    search: z.string().trim().max(120).optional(),
  }),
};

export const idParamSchema = { params: z.object({ id: objectId }) };

export const createSchema = { body: z.object({ ...clientBody, remindersEnabled, remindersReason }) };

export const updateSchema = { params: z.object({ id: objectId }), body: z.object({ ...clientBody, remindersEnabled: remindersEnabled.optional(), remindersReason }) };

export const statusSchema = {
  params: z.object({ id: objectId }),
  body: z.object({ status: z.enum(CLIENT_STATUSES) }),
};

export default { listSchema, idParamSchema, createSchema, updateSchema, statusSchema };
