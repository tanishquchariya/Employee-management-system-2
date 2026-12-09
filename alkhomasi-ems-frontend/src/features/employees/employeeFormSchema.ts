import { z } from 'zod';

/**
 * Mirrors the server's `isIndianMobile()` (utils/indianIdentifiers.js):
 * normalise the digits FIRST, then check for ten digits starting 6-9.
 *
 * A single raw-input regex cannot do this. The server's old one permitted one
 * separator and only after the country code, so "98765 43210" and
 * "+91 98765 43210" — the two forms an Indian person is most likely to type —
 * were rejected. Punctuation carries no meaning in a phone number.
 */
const NORMALISED_INDIAN_MOBILE = /^[6-9][0-9]{9}$/;

function normaliseIndianPhone(input: string): string {
  const digits = String(input ?? '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.length === 13 && digits.startsWith('091')) return digits.slice(3);
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

const isIndianMobile = (input: string) => NORMALISED_INDIAN_MOBILE.test(normaliseIndianPhone(input));

/**
 * The employee form schema, enforced by `EmployeeEditDrawer`.
 *
 * Extracted from a dialog so it could be tested directly — left inline it was
 * unreachable by any test, which is how `phone: z.string().min(7)`, accepting
 * "abcdefg" as a contact number, survived.
 *
 * That dialog (`AddEditEmployeeDialog`) has since been deleted: nothing
 * imported it, and the form actually in use was the drawer, which checked three
 * fields for emptiness and nothing else. **The dead file held the stricter
 * rules**, so they were moved here before it went — which is the whole reason
 * this file has a consumer today.
 */
export const employeeSchema = z.object({
  firstName: z.string().min(2, 'First name must be at least 2 characters'),
  lastName: z.string().min(2, 'Last name must be at least 2 characters'),
  email: z.string().email('Invalid email address'),
  /*
   * The Indian mobile format, mirroring the server.
   *
   * This was `min(7)` (so "abcdefg" passed and persisted as someone's contact
   * number), then a permissive punctuation check that accepted
   * "+1 (555) 123-4567". The employee endpoint now enforces
   * INDIAN_MOBILE_PATTERN, so a US-shaped number passed the form and came back
   * as a 422 — the form has to name what is wrong before submit.
   */
  phone: z.string()
    .min(1, 'Phone number is required')
    .refine(isIndianMobile, 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9'),
  departmentId: z.string().min(1, 'Please select a department'),
  designation: z.string().min(2, 'Designation title is required'),
  employmentType: z.enum(['Full-Time', 'Part-Time', 'Contract', 'Intern']),
  status: z.enum(['Active', 'On Leave', 'Notice Period', 'Separated']),
  joinDate: z.string().min(1, 'Join date is required'),
  dateOfBirth: z.string().min(1, 'Date of birth is required'),
  /*
   * Allows the unselected state as INPUT and then rejects it, so the form can
   * start blank — rather than pre-selecting a gender for whoever is being
   * created — and still require a deliberate choice. The options match the
   * server enum exactly.
   */
  gender: z.union([z.enum(['Male', 'Female', 'Other']), z.literal('')])
    .refine((v) => v !== '', { message: 'Please select a gender' }),
  location: z.string().min(2, 'Location is required'),
  baseSalary: z.coerce.number({ error: 'Base salary is required' }).min(1000, 'Base salary must be at least ₹1,000'),
  emergencyName: z.string().min(2, 'Emergency contact name is required'),
  emergencyRelationship: z.string().min(2, 'Relationship is required'),
  emergencyPhone: z.string()
    .min(1, 'Emergency phone is required')
    .refine(isIndianMobile, 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9'),
  address: z.string().min(5, 'Address is required'),
  notes: z.string().optional(),
});

export type EmployeeFormData = z.infer<typeof employeeSchema>;
