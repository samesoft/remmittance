import {
  healthLiveResponseSchema,
  healthReadyResponseSchema,
} from "@remit/contracts";
import type {
  AuthorizationRepository,
  CustomerRepository,
  DocumentRepository,
  ControlRepository,
  FinanceRepository,
  TransferRepository,
} from "@remit/db";
import Fastify, { type FastifyInstance } from "fastify";
import { registerAccessRoutes } from "./access-routes";
import { registerControlRoutes } from "./control-routes";
import { registerCustomerRoutes } from "./customer-routes";
import { registerDocumentRoutes } from "./document-routes";
import { registerFinanceRoutes } from "./finance-routes";
import { registerTransferRoutes } from "./transfer-routes";
import type { Authenticated } from "./authenticate";
import type { PayoutProvider } from "./payout-provider";
import type { DocumentScanner } from "./scanner";
import type { ObjectStorage } from "./storage";

export type BuildAppOptions = {
  checkDatabase: () => Promise<boolean>;
  logger?: boolean;
  authenticate?: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  authorization?: AuthorizationRepository;
  customers?: CustomerRepository;
  finance?: FinanceRepository;
  controls?: ControlRepository;
  documents?: DocumentRepository;
  storage?: ObjectStorage;
  scanner?: DocumentScanner;
  transfers?: TransferRepository;
  payoutProvider?: PayoutProvider;
  callbackSecret?: string;
  fakeVerifierEnabled?: boolean;
};

function browserOrigin(origin: string | undefined): string | undefined {
  if (!origin) {
    return undefined;
  }
  if (process.env.NODE_ENV === "production") {
    return process.env.WEB_ORIGIN && origin === process.env.WEB_ORIGIN ? origin : undefined;
  }
  return /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin) ? origin : undefined;
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? false,
  });

  app.setErrorHandler((_error, _request, reply) => {
    reply.code(500).send({ error: "internal_error" });
  });

  app.addHook("onRequest", async (request, reply) => {
    const origin = browserOrigin(request.headers.origin);
    if (origin) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Vary", "Origin");
      reply.header(
        "Access-Control-Allow-Headers",
        "authorization, content-type, idempotency-key, upload-token",
      );
      reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS");
    }
    if (request.method === "OPTIONS") {
      return reply.code(origin ? 204 : 403).send();
    }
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

  if (options.authenticate && options.authorization) {
    registerAccessRoutes(app, {
      authenticate: options.authenticate,
      authorization: options.authorization,
    });
  }

  if (options.authenticate && options.finance) {
    registerFinanceRoutes(app, {
      authenticate: options.authenticate,
      finance: options.finance,
    });
  }

  if (options.authenticate && options.controls) {
    registerControlRoutes(app, {
      authenticate: options.authenticate,
      controls: options.controls,
    });
  }

  if (options.authenticate && options.documents && options.storage && options.scanner) {
    registerDocumentRoutes(app, {
      authenticate: options.authenticate,
      documents: options.documents,
      storage: options.storage,
      scanner: options.scanner,
    });
  }

  if (
    options.authenticate &&
    options.transfers &&
    options.payoutProvider &&
    options.callbackSecret !== undefined
  ) {
    registerTransferRoutes(app, {
      authenticate: options.authenticate,
      transfers: options.transfers,
      payoutProvider: options.payoutProvider,
      callbackSecret: options.callbackSecret,
    });
  }

  if (options.authenticate && options.customers) {
    registerCustomerRoutes(app, {
      authenticate: options.authenticate,
      customers: options.customers,
      fakeVerifierEnabled: options.fakeVerifierEnabled === true,
    });
  }

  return app;
}
