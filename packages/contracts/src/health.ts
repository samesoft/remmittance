import { z } from "zod";

export const healthLiveResponseSchema = z.object({
  status: z.literal("live"),
});

export const healthReadyResponseSchema = z.object({
  status: z.enum(["ready", "unavailable"]),
});

export type HealthLiveResponse = z.infer<typeof healthLiveResponseSchema>;
export type HealthReadyResponse = z.infer<typeof healthReadyResponseSchema>;
