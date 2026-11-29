import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  API_HOST: z.string().min(1).default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
});

export type ApiEnv = z.infer<typeof envSchema>;

export function readEnv(source: Record<string, string | undefined>): ApiEnv {
  const parsed = envSchema.safeParse({
    DATABASE_URL: source.DATABASE_URL,
    API_HOST: source.API_HOST,
    API_PORT: source.API_PORT,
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
