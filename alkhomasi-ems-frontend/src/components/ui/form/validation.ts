import { z } from 'zod';

/**
 * Enterprise Shared Validation Rules & Schemas
 */

export const commonValidations = {
  // Required string with custom field label
  requiredString: (label: string, minLength = 1) =>
    z
      .string()
      .trim()
      .min(1, `${label} is required`)
      .min(minLength, `${label} must be at least ${minLength} characters`),

  // Optional string
  optionalString: z.string().trim().optional(),

  // Email validation
  email: z
    .string()
    .trim()
    .min(1, 'Email address is required')
    .email('Please enter a valid email address (e.g. user@company.com)'),

  // Password validation (8+ chars, uppercase, lowercase, number, special)
  password: z
    .string()
    .min(1, 'Password is required')
    .min(8, 'Password must be at least 8 characters long')
    .refine((val) => /[A-Z]/.test(val), {
      message: 'Must contain at least one uppercase letter (A-Z)',
    })
    .refine((val) => /[a-z]/.test(val), {
      message: 'Must contain at least one lowercase letter (a-z)',
    })
    .refine((val) => /[0-9]/.test(val), {
      message: 'Must contain at least one number (0-9)',
    })
    .refine((val) => /[^A-Za-z0-9]/.test(val), {
      message: 'Must contain at least one special character (!@#$%^&*)',
    }),

  // Simple password (min 6 chars) for basic requirements
  simplePassword: z
    .string()
    .min(1, 'Password is required')
    .min(6, 'Password must be at least 6 characters'),

  // Phone number (international or standard digits format)
  phone: z
    .string()
    .trim()
    .min(1, 'Phone number is required')
    .regex(/^[+]?[(]?[0-9]{1,4}[)]?[-\s./0-9]*$/, 'Please enter a valid phone number format'),

  // Optional phone number
  optionalPhone: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || /^[+]?[(]?[0-9]{1,4}[)]?[-\s./0-9]*$/.test(val), {
      message: 'Please enter a valid phone number format',
    }),

  // Positive number (salary, budget, rate, etc.)
  positiveNumber: (label: string) =>
    z.coerce
      .number({ message: `${label} must be a number` })
      .min(0, `${label} cannot be negative`),

  // URL validation
  url: z
    .string()
    .trim()
    .url('Please enter a valid URL (e.g. https://example.com)'),

  // Optional URL validation
  optionalUrl: z
    .string()
    .trim()
    .optional()
    .refine((val) => !val || /^https?:\/\/.+/.test(val), {
      message: 'Please enter a valid URL starting with http:// or https://',
    }),

  // Date validation (Date object or non-empty string)
  date: (label: string) =>
    z.union([
      z.date({ message: `${label} is required` }),
      z.string().min(1, `${label} is required`),
    ]),

  // Array of strings (for multi-select or tags)
  arrayMin: (label: string, min = 1) =>
    z.array(z.string()).min(min, `Select at least ${min} ${label}`),

  // File size & type validation helper
  file: (options?: { maxSizeMB?: number; allowedTypes?: string[] }) => {
    const maxBytes = (options?.maxSizeMB || 5) * 1024 * 1024;
    return z
      .any()
      .optional()
      .refine((file) => !file || !(file instanceof File) || file.size <= maxBytes, {
        message: `File size must be under ${options?.maxSizeMB || 5}MB`,
      })
      .refine(
        (file) =>
          !file ||
          !(file instanceof File) ||
          !options?.allowedTypes?.length ||
          options.allowedTypes.some((t) => file.type.includes(t) || file.name.endsWith(t)),
        {
          message: `File format must be one of: ${options?.allowedTypes?.join(', ')}`,
        }
      );
  },
};
