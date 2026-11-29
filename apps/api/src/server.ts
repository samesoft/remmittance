import {
  healthLiveResponseSchema,
  healthReadyResponseSchema,
} from "@remit/contracts";
import Fastify, { type FastifyInstance } from "fastify";

export type BuildAppOptions = {
  checkDatabase: () => Promise<boolean>;
  logger?: boolean;
};

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? false,
  });

  app.setErrorHandler((_error, _request, reply) => {
    reply.code(500).send({ error: "internal_error" });
  });

  app.get("/health/live", async () => {
    return healthLiveResponseSchema.parse({ status: "live" });
  });

  app.get("/health/ready", async (request, reply) => {
    let ready: boolean;
    try {
      ready = await options.checkDatabase();
    } catch {
      ready = false;
    }

    if (!ready) {
      request.log.warn("readiness check failed");
      reply.code(503);
      return healthReadyResponseSchema.parse({ status: "unavailable" });
    }

    return healthReadyResponseSchema.parse({ status: "ready" });
  });

  return app;
}
