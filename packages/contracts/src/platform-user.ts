import { z } from "zod";

export const platformUsernameDomain = "staff.remit.local";

export const createPlatformUserSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{1,31}$/),
    password: z.string().min(8).max(72),
    role: z.enum(["PLATFORM_ADMIN", "PLATFORM_FINANCE"]),
  })
  .strict()
  .refine((input) => input.password.toLowerCase() !== input.username, {
    path: ["password"],
  });

export type CreatePlatformUserInput = z.infer<typeof createPlatformUserSchema>;

export const updatePlatformSignInSchema = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{1,31}$/),
    currentPassword: z.string().min(1).max(72),
    newPassword: z.string().min(8).max(72),
    confirmPassword: z.string().min(8).max(72),
  })
  .strict()
  .refine((input) => input.newPassword === input.confirmPassword, { path: ["confirmPassword"] })
  .refine((input) => input.newPassword.toLowerCase() !== input.username, { path: ["newPassword"] });

export type UpdatePlatformSignInInput = z.infer<typeof updatePlatformSignInSchema>;
