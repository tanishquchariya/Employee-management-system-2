import { z } from 'zod';

/**
 * Password policy enforced server-side. The frontend strength meter is a
 * usability aid; this is the rule that actually decides.
 */
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long.')
  .max(128, 'Password must be 128 characters or fewer.')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter.')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter.')
  .regex(/[0-9]/, 'Password must contain at least one number.')
  /*
   * ─────────────────────────────────────────────────────────────────────────
   * THE SERVER MOVED, NOT THE FORM.
   *
   * The frontend's reset and change-password schemas have always required a
   * special character and this did not, so a user was being shown a rule the
   * system did not enforce — and a password set through any path that did not
   * go through those two forms (a direct API call, the user-admin reset
   * endpoint) could be weaker than the one the same user was refused in the UI.
   *
   * Two ways to close that: drop the rule from the form, or add it here. Added
   * here, because the stricter position is the defensible one and because a
   * message that describes the policy accurately is the whole point of showing
   * it. `verify-frontend-contracts` asserts the form stays at least as strict
   * as this, so the two cannot drift apart again in the dangerous direction.
   *
   * The character class matches the frontend's `specialCharRegex`: anything
   * that is not a letter or a digit. Not a hand-picked list of punctuation —
   * those always omit something somebody's password manager generates.
   * ─────────────────────────────────────────────────────────────────────────
   */
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character.');

const email = z.string().trim().toLowerCase().email('Please supply a valid email address.');

export const loginSchema = {
  body: z.object({
    email,
    password: z.string().min(1, 'Password is required.'),
    rememberMe: z.boolean().optional().default(false),
  }),
};

export const forgotPasswordSchema = {
  body: z.object({ email }),
};

export const resetPasswordSchema = {
  body: z.object({
    token: z.string().min(10, 'A valid reset token is required.'),
    newPassword: passwordSchema,
  }),
};

export const changePasswordSchema = {
  body: z
    .object({
      currentPassword: z.string().min(1, 'Your current password is required.'),
      newPassword: passwordSchema,
    })
    .refine((data) => data.currentPassword !== data.newPassword, {
      message: 'Your new password must be different from your current password.',
      path: ['newPassword'],
    }),
};

export const refreshSchema = {
  body: z.object({ refreshToken: z.string().min(10).optional() }),
};

export default { loginSchema, forgotPasswordSchema, resetPasswordSchema, changePasswordSchema, refreshSchema };
