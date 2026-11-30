import { z } from "zod";

const envSchema = z
  .object({
    DATABASE_URL_RUNTIME: z.string().min(1),
    SUPABASE_JWT_SECRET: z.string().min(1),
    API_HOST: z.string().min(1).default("127.0.0.1"),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    NODE_ENV: z.string().optional(),
    CUSTOMER_VERIFIER: z.enum(["off", "fake"]).default("off"),
    DOCUMENT_SCANNER: z.enum(["off", "fake"]).default("off"),
    PAYOUT_PROVIDER: z.enum(["off", "fake"]).default("off"),
    PAYOUT_CALLBACK_SECRET: z.string().optional(),
    SUPABASE_URL: z.string().optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  })
  .superRefine((value, context) => {
    if (value.NODE_ENV === "production" && value.CUSTOMER_VERIFIER === "fake") {
      context.addIssue({
        code: "custom",
        path: ["CUSTOMER_VERIFIER"],
        message: "disabled",
      });
    }
    if (value.NODE_ENV === "production" && value.DOCUMENT_SCANNER === "fake") {
      context.addIssue({
        code: "custom",
        path: ["DOCUMENT_SCANNER"],
        message: "disabled",
      });
    }
    if (value.NODE_ENV === "production" && value.PAYOUT_PROVIDER === "fake") {
      context.addIssue({
        code: "custom",
        path: ["PAYOUT_PROVIDER"],
        message: "disabled",
      });
    }
    if (value.NODE_ENV === "production") {
      const callbackSecret = value.PAYOUT_CALLBACK_SECRET ?? "";
      if (callbackSecret.length === 0 || callbackSecret.startsWith("replace-with")) {
        context.addIssue({
          code: "custom",
          path: ["PAYOUT_CALLBACK_SECRET"],
          message: "required",
        });
      }
    }
    if (value.NODE_ENV === "production") {
      const serviceKey = value.SUPABASE_SERVICE_ROLE_KEY ?? "";
      if (!value.SUPABASE_URL) {
        context.addIssue({
          code: "custom",
          path: ["SUPABASE_URL"],
          message: "required",
        });
      }
      if (serviceKey.length === 0 || serviceKey.startsWith("replace-with")) {
        context.addIssue({
          code: "custom",
          path: ["SUPABASE_SERVICE_ROLE_KEY"],
          message: "required",
        });
      }
    }
  });

export type ApiEnv = z.infer<typeof envSchema>;

export function readEnv(source: Record<string, string | undefined>): ApiEnv {
  const parsed = envSchema.safeParse({
    DATABASE_URL_RUNTIME: source.DATABASE_URL_RUNTIME,
    SUPABASE_JWT_SECRET: source.SUPABASE_JWT_SECRET,
    API_HOST: source.API_HOST,
    API_PORT: source.API_PORT,
    NODE_ENV: source.NODE_ENV,
    CUSTOMER_VERIFIER: source.CUSTOMER_VERIFIER,
    DOCUMENT_SCANNER: source.DOCUMENT_SCANNER,
    PAYOUT_PROVIDER: source.PAYOUT_PROVIDER,
    PAYOUT_CALLBACK_SECRET: source.PAYOUT_CALLBACK_SECRET,
    SUPABASE_URL: source.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: source.SUPABASE_SERVICE_ROLE_KEY,
  });

  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => issue.path.join("."))
      .filter((field) => field.length > 0)
      .join(", ");
    throw new Error(
      fields.length > 0
        ? `Invalid API environment: ${fields}. See .env.example.`
        : "Invalid API environment. See .env.example.",
    );
  }

  return parsed.data;
}
