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
    WHATSAPP_PROVIDER: z.enum(["off", "fake", "whatsapp"]).optional(),
    WHATSAPP_TOKEN: z.string().optional(),
    WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
    WEB_ORIGIN: z.string().optional(),
    DOCUMENT_EXTRACTION: z.enum(["off", "fake", "tesseract", "openai"]).optional(),
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_EXTRACTION_MODEL: z.string().optional(),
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
    const documentExtraction = value.DOCUMENT_EXTRACTION ?? (value.NODE_ENV === "production" ? "tesseract" : "fake");
    if (value.NODE_ENV === "production" && documentExtraction === "fake") {
      context.addIssue({
        code: "custom",
        path: ["DOCUMENT_EXTRACTION"],
        message: "disabled",
      });
    }
    if (documentExtraction === "openai") {
      const key = value.OPENAI_API_KEY ?? "";
      if (key.length === 0 || key.startsWith("replace-with")) {
        context.addIssue({
          code: "custom",
          path: ["OPENAI_API_KEY"],
          message: "required",
        });
      }
    }
    const whatsappProvider = value.WHATSAPP_PROVIDER ?? (value.NODE_ENV === "production" ? "off" : "fake");
    if (value.NODE_ENV === "production" && whatsappProvider === "fake") {
      context.addIssue({
        code: "custom",
        path: ["WHATSAPP_PROVIDER"],
        message: "disabled",
      });
    }
    if (whatsappProvider === "whatsapp") {
      const token = value.WHATSAPP_TOKEN ?? "";
      if (token.length === 0 || token.startsWith("replace-with") || !(value.WHATSAPP_PHONE_NUMBER_ID ?? "").trim()) {
        context.addIssue({
          code: "custom",
          path: ["WHATSAPP_TOKEN"],
          message: "required",
        });
      }
      if (value.NODE_ENV === "production" && !(value.WEB_ORIGIN ?? "").startsWith("https://")) {
        context.addIssue({
          code: "custom",
          path: ["WEB_ORIGIN"],
          message: "https_required",
        });
      }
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

export type ApiEnv = z.infer<typeof envSchema> & {
  whatsappProvider: "off" | "fake" | "whatsapp";
  documentExtraction: "off" | "fake" | "tesseract" | "openai";
};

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
    WHATSAPP_PROVIDER: source.WHATSAPP_PROVIDER,
    WHATSAPP_TOKEN: source.WHATSAPP_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: source.WHATSAPP_PHONE_NUMBER_ID,
    WEB_ORIGIN: source.WEB_ORIGIN,
    DOCUMENT_EXTRACTION: source.DOCUMENT_EXTRACTION,
    OPENAI_API_KEY: source.OPENAI_API_KEY,
    OPENAI_EXTRACTION_MODEL: source.OPENAI_EXTRACTION_MODEL,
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

  const whatsappProvider = parsed.data.WHATSAPP_PROVIDER ?? (parsed.data.NODE_ENV === "production" ? "off" : "fake");
  const documentExtraction = parsed.data.DOCUMENT_EXTRACTION ?? (parsed.data.NODE_ENV === "production" ? "tesseract" : "fake");
  return { ...parsed.data, whatsappProvider, documentExtraction };
}
