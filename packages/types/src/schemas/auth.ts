import { z } from "zod";

export const RegisterSchema = z.object({
  fullName: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
  // Optional: only provided when the user is creating a new workspace.
  // If absent, the user is signing up via an invitation.
  companyName: z.string().min(2).optional(),
  // Optional: raw invite token to atomically accept during registration.
  inviteToken: z.string().optional(),
});

export type RegisterDto = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

export type LoginDto = z.infer<typeof LoginSchema>;

export const RefreshSchema = z.object({
  refreshToken: z.string().optional(),
});

export type RefreshDto = z.infer<typeof RefreshSchema>;

export const AuthTokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  user: z.any().optional(),
  organization: z.any().optional(),
});

export type AuthTokensDto = z.infer<typeof AuthTokensSchema>;

export const ForgotPasswordSchema = z.object({
  email: z.string().email(),
});

export type ForgotPasswordDto = z.infer<typeof ForgotPasswordSchema>;

export const ResetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export type ResetPasswordDto = z.infer<typeof ResetPasswordSchema>;

export const UpdateOnboardingSchema = z.object({
  surface: z.enum(["web", "mobile"]),
  status: z.enum(["completed", "skipped", "reset"]),
  version: z.number().int().min(1).default(1),
});

export type UpdateOnboardingDto = z.infer<typeof UpdateOnboardingSchema>;

export interface UserOnboardingState {
  version?: number;
  webCompletedAt?: string | null;
  webSkippedAt?: string | null;
  mobileCompletedAt?: string | null;
  mobileSkippedAt?: string | null;
}
