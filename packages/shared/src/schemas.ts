import { z } from 'zod';
import { ROLES } from './roles';

/** Passwords: at least 10 characters. Length beats complexity rules. */
export const passwordSchema = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(200, 'Password is too long');

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(200),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const totpCodeSchema = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code');

export const mfaVerifySchema = z.object({
  mfaToken: z.string().min(1),
  code: totpCodeSchema,
});
export type MfaVerifyInput = z.infer<typeof mfaVerifySchema>;

export const mfaEnableSchema = z.object({ code: totpCodeSchema });

export const inviteUserSchema = z.object({
  email: emailSchema,
  firstName: z.string().trim().min(1, 'First name is required').max(80),
  lastName: z.string().trim().min(1, 'Last name is required').max(80),
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  role: z.enum(ROLES),
});
export type InviteUserInput = z.infer<typeof inviteUserSchema>;

export const updateUserSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(30).optional(),
  role: z.enum(ROLES).optional(),
});
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const acceptInviteSchema = z.object({
  token: z.string().min(20),
  password: passwordSchema,
});

export const forgotPasswordSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: z.string().min(20),
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});
