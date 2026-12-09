import { z } from 'zod';

// Regex for strong password checks
const uppercaseRegex = /[A-Z]/;
const lowercaseRegex = /[a-z]/;
const numberRegex = /[0-9]/;
const specialCharRegex = /[^A-Za-z0-9]/;

// 1. Login Schema
export const loginSchema = z.object({
  email: z
    .string()
    .min(1, 'Email address is required')
    .email('Please enter a valid work email address'),
  password: z
    .string()
    .min(1, 'Password is required')
    .min(6, 'Password must be at least 6 characters'),
  rememberMe: z.boolean(),
});

export type LoginFormData = z.infer<typeof loginSchema>;

// 2. Forgot Password Schema
export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .min(1, 'Email address is required')
    .email('Please enter a valid work email address'),
});

export type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;

// 3. Reset Password Schema
export const resetPasswordSchema = z
  .object({
    password: z
      .string()
      .min(1, 'New password is required')
      .min(8, 'Password must be at least 8 characters long')
      .refine((val) => uppercaseRegex.test(val), {
        message: 'Must contain at least one uppercase letter (A-Z)',
      })
      .refine((val) => lowercaseRegex.test(val), {
        message: 'Must contain at least one lowercase letter (a-z)',
      })
      .refine((val) => numberRegex.test(val), {
        message: 'Must contain at least one number (0-9)',
      })
      .refine((val) => specialCharRegex.test(val), {
        message: 'Must contain at least one special character (!@#$%^&*)',
      }),
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match. Please verify.',
    path: ['confirmPassword'],
  });

export type ResetPasswordFormData = z.infer<typeof resetPasswordSchema>;

// 4. Change Password Schema
export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, 'Current password is required')
      .min(6, 'Current password must be at least 6 characters'),
    newPassword: z
      .string()
      .min(1, 'New password is required')
      .min(8, 'New password must be at least 8 characters long')
      .refine((val) => uppercaseRegex.test(val), {
        message: 'Must contain at least one uppercase letter (A-Z)',
      })
      .refine((val) => lowercaseRegex.test(val), {
        message: 'Must contain at least one lowercase letter (a-z)',
      })
      .refine((val) => numberRegex.test(val), {
        message: 'Must contain at least one number (0-9)',
      })
      .refine((val) => specialCharRegex.test(val), {
        message: 'Must contain at least one special character (!@#$%^&*)',
      }),
    confirmNewPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'New passwords do not match. Please verify.',
    path: ['confirmNewPassword'],
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: 'New password cannot be the same as your current password',
    path: ['newPassword'],
  });

export type ChangePasswordFormData = z.infer<typeof changePasswordSchema>;
