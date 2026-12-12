import {
  healthLiveResponseSchema,
  healthReadyResponseSchema,
} from "@remit/contracts";
import type {
  AuthorizationRepository,
  BranchAdminRepository,
  FundingSetupRepository,
  DashboardRepository,
  CustomerFormRepository,
  IntakeLinkRepository,
  DocumentCaptureRepository,
  IntakeReviewRepository,
  CountryCatalogRepository,
  CustomerReportRepository,
  CityCatalogRepository,
  ExchangeRepository,
  DestinationLimitRepository,
  SubAgentCommissionRepository,
  SendingRulesRepository,
  AgentLegalRepository,
  AgentSetupRepository,
  ReceiptIssuerRepository,
  ComplianceRepository,
  CustomerRepository,
  DocumentRepository,
  ControlRepository,
  FinanceRepository,
  AgentImportRepository,
  FeeScheduleRepository,
  PlatformRepository,
  TransferPricingRepository,
  TransferRepository,
  TransferDayReportRepository,
  TransferJournalRepository,
  DatabaseTablesRepository,
} from "@remit/db";
import Fastify, { type FastifyInstance } from "fastify";
import type { Writable } from "node:stream";
import { registerAccessRoutes } from "./access-routes";
import { registerBranchRoutes } from "./branch-routes";
import type { ConfirmedIdentity } from "./identity";
import { registerControlRoutes } from "./control-routes";
import { registerCustomerRoutes } from "./customer-routes";
import { registerDocumentRoutes } from "./document-routes";
import { registerFinanceRoutes } from "./finance-routes";
import { registerCustomerFormRoutes } from "./customer-form-routes";
import { registerIntakeLinkRoutes } from "./intake-link-routes";
import { prepareIntakeSubmit, registerDocumentCaptureRoutes } from "./document-capture-routes";
import { registerIntakeReviewRoutes } from "./intake-review-routes";
import { registerCountryRoutes } from "./country-routes";
import { registerCustomerReportRoutes } from "./customer-report-routes";
import { registerCityRoutes } from "./city-routes";
import { registerExchangeRoutes } from "./exchange-routes";
import { registerDestinationLimitRoutes } from "./destination-limit-routes";
import { registerSubAgentCommissionRoutes } from "./sub-agent-commission-routes";
import { registerSendingRuleRoutes } from "./sending-rule-routes";
import { registerAgentLegalRoutes } from "./agent-legal-routes";
import { registerAgentSetupRoutes } from "./agent-setup-routes";
import { registerReceiptIssuerRoutes } from "./receipt-issuer-routes";
import { registerComplianceRoutes } from "./compliance-routes";
import type { WhatsAppSender } from "./whatsapp";
import type { DocumentExtractionProvider } from "./extraction";
import { registerFundingSetupRoutes } from "./funding-setup-routes";
import { registerDashboardRoutes } from "./dashboard-routes";
import type { InvitationDelivery } from "./invitation-mail";
import type { PasswordReset } from "./password-reset";
import { registerPlatformRoutes } from "./platform-routes";
import { registerAgentTemplateRoutes } from "./agent-template-routes";
import { registerAgentImportRoutes } from "./agent-import-routes";
import { registerFeeRoutes } from "./fee-routes";
import { registerTransferRoutes } from "./transfer-routes";
import { registerTransferDayReportRoutes } from "./transfer-day-report-routes";
import { registerTransferJournalRoutes } from "./transfer-journal-routes";
import { registerDatabaseTablesRoutes } from "./database-tables-routes";
import type { Authenticated } from "./authenticate";
import type { PayoutProvider } from "./payout-provider";
import type { DocumentScanner } from "./scanner";
import type { ObjectStorage } from "./storage";

export type BuildAppOptions = {
  checkDatabase: () => Promise<boolean>;
  logger?: boolean | { level?: string; stream?: Writable };
  authenticate?: (authorizationHeader: string | undefined) => Promise<Authenticated>;
  authorization?: AuthorizationRepository;
  customers?: CustomerRepository;
  finance?: FinanceRepository;
  controls?: ControlRepository;
  documents?: DocumentRepository;
  storage?: ObjectStorage;
  scanner?: DocumentScanner;
  transfers?: TransferRepository;
  platform?: PlatformRepository;
  branches?: BranchAdminRepository;
  funding?: FundingSetupRepository;
  dashboard?: DashboardRepository;
  customerForms?: CustomerFormRepository;
  intakeLinks?: IntakeLinkRepository;
  documentCapture?: DocumentCaptureRepository;
  intakeReview?: IntakeReviewRepository;
  sendingRules?: SendingRulesRepository;
  exchange?: ExchangeRepository;
  destinationLimits?: DestinationLimitRepository;
  subAgentCommission?: SubAgentCommissionRepository;
  countryCatalog?: CountryCatalogRepository;
  customerReport?: CustomerReportRepository;
  cityCatalog?: CityCatalogRepository;
  compliance?: ComplianceRepository;
  agentLegal?: AgentLegalRepository;
  agentSetup?: AgentSetupRepository;
  receiptIssuers?: ReceiptIssuerRepository;
  agentImports?: AgentImportRepository;
  fees?: FeeScheduleRepository;
  transferPricing?: TransferPricingRepository;
  transferDayReport?: TransferDayReportRepository;
  transferJournal?: TransferJournalRepository;
  databaseTables?: DatabaseTablesRepository;
  extraction?: DocumentExtractionProvider;
  whatsapp?: WhatsAppSender;
  webOrigin?: string;
  nodeEnv?: string;
  confirmIdentity?: (authorizationHeader: string | undefined) => Promise<ConfirmedIdentity>;
  deliverInvitation?: InvitationDelivery;
  passwordReset?: PasswordReset;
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
  return developmentPageOrigin(origin);
}

function developmentPageOrigin(origin: string): string | undefined {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash || !url.port) {
    return undefined;
  }
  const host = url.hostname;
  if (host === "127.0.0.1" || host === "localhost" || privateLanHost(host)) {
    return origin;
  }
  return undefined;
}

function privateLanHost(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part))) {
    return false;
  }
  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => octet > 255)) {
    return false;
  }
  const [first = -1, second = -1] = octets;
  return first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}

export function redactIntakeUrl(url: string): string {
  return url.replace(/([?#&](?:token|secret)=)[^&#\s]*/gi, "$1[redacted]");
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const logging = options.logger === false || options.logger === undefined
    ? false
    : {
        level: options.logger === true ? "info" : options.logger.level ?? "info",
        ...(options.logger === true || !options.logger.stream ? {} : { stream: options.logger.stream }),
        serializers: {
          req(request: { method: string; url: string }) {
            return { method: request.method, url: redactIntakeUrl(request.url) };
          },
        },
      };
  const app = Fastify({
    logger: logging,
    disableRequestLogging: false,
  });

  app.setErrorHandler((_error, _request, reply) => {
    reply.code(500).send({ error: "internal_error" });
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-request-id", request.id);
    const origin = browserOrigin(request.headers.origin);
    if (origin) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Vary", "Origin");
      reply.header(
        "Access-Control-Allow-Headers",
        "authorization, content-type, idempotency-key, upload-token, x-membership-id, x-intake-token",
      );
      reply.header("Access-Control-Expose-Headers", "x-request-id, x-me-duration-ms, x-membership-duration-ms");
      reply.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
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
      transferPricing: options.transferPricing,
      payoutProvider: options.payoutProvider,
      callbackSecret: options.callbackSecret,
      whatsapp: options.whatsapp,
    });
  }

  if (options.authenticate && options.transferDayReport) {
    registerTransferDayReportRoutes(app, {
      authenticate: options.authenticate,
      transferDayReport: options.transferDayReport,
    });
  }

  if (options.authenticate && options.transferJournal) {
    registerTransferJournalRoutes(app, {
      authenticate: options.authenticate,
      transferJournal: options.transferJournal,
    });
  }

  if (options.authenticate && options.databaseTables) {
    registerDatabaseTablesRoutes(app, {
      authenticate: options.authenticate,
      databaseTables: options.databaseTables,
    });
  }

  if (options.authenticate && options.branches && options.confirmIdentity) {
    registerBranchRoutes(app, {
      authenticate: options.authenticate,
      confirmIdentity: options.confirmIdentity,
      branches: options.branches,
      deliverInvitation: options.deliverInvitation ?? (async () => ({ delivered: false })),
      passwordReset: options.passwordReset,
      agentLegal: options.agentLegal,
    });
  }

  if (options.authenticate && options.funding) {
    registerFundingSetupRoutes(app, {
      authenticate: options.authenticate,
      funding: options.funding,
    });
  }

  if (options.authenticate && options.dashboard) {
    registerDashboardRoutes(app, {
      authenticate: options.authenticate,
      dashboard: options.dashboard,
    });
  }

  const prepareSubmit = options.documentCapture
    ? (intakeId: string, body: { confirmNames?: boolean; givenNameConfirmed?: boolean; firstName?: string | null; lastName?: string | null; answers?: Record<string, string> }) =>
      prepareIntakeSubmit(options.documentCapture as DocumentCaptureRepository, intakeId, body)
    : undefined;

  if (options.authenticate && options.customerForms) {
    registerCustomerFormRoutes(app, {
      authenticate: options.authenticate,
      forms: options.customerForms,
      prepareSubmit,
    });
  }

  if (options.authenticate && options.intakeLinks && options.whatsapp) {
    registerIntakeLinkRoutes(app, {
      authenticate: options.authenticate,
      links: options.intakeLinks,
      whatsapp: options.whatsapp,
      webOrigin: options.webOrigin ?? "http://127.0.0.1:3000",
      nodeEnv: options.nodeEnv,
      prepareSubmit,
    });
  }

  if (options.authenticate && options.fees) {
    registerFeeRoutes(app, {
      authenticate: options.authenticate,
      fees: options.fees,
    });
  }

  if (options.authenticate && options.sendingRules) {
    registerSendingRuleRoutes(app, {
      authenticate: options.authenticate,
      sendingRules: options.sendingRules,
    });
  }

  if (options.authenticate && options.exchange) {
    registerExchangeRoutes(app, {
      authenticate: options.authenticate,
      exchange: options.exchange,
    });
  }

  if (options.authenticate && options.destinationLimits) {
    registerDestinationLimitRoutes(app, {
      authenticate: options.authenticate,
      destinationLimits: options.destinationLimits,
    });
  }

  if (options.authenticate && options.subAgentCommission) {
    registerSubAgentCommissionRoutes(app, {
      authenticate: options.authenticate,
      subAgentCommission: options.subAgentCommission,
    });
  }

  if (options.authenticate && options.countryCatalog) {
    registerCountryRoutes(app, {
      authenticate: options.authenticate,
      countryCatalog: options.countryCatalog,
    });
  }

  if (options.authenticate && options.customerReport) {
    registerCustomerReportRoutes(app, {
      authenticate: options.authenticate,
      customerReport: options.customerReport,
    });
  }

  if (options.authenticate && options.cityCatalog) {
    registerCityRoutes(app, {
      authenticate: options.authenticate,
      cityCatalog: options.cityCatalog,
    });
  }

  if (options.authenticate && options.agentLegal) {
    registerAgentLegalRoutes(app, {
      authenticate: options.authenticate,
      agentLegal: options.agentLegal,
    });
  }

  if (options.authenticate && options.receiptIssuers) {
    registerReceiptIssuerRoutes(app, {
      authenticate: options.authenticate,
      receiptIssuers: options.receiptIssuers,
    });
  }

  if (options.authenticate && options.agentSetup) {
    registerAgentSetupRoutes(app, {
      authenticate: options.authenticate,
      agentSetup: options.agentSetup,
      storage: options.storage,
      scanner: options.scanner,
    });
  }

  if (options.authenticate && options.compliance) {
    registerComplianceRoutes(app, {
      authenticate: options.authenticate,
      compliance: options.compliance,
    });
  }

  if (options.authenticate && options.intakeReview) {
    registerIntakeReviewRoutes(app, {
      authenticate: options.authenticate,
      review: options.intakeReview,
      storage: options.storage,
      links: options.intakeLinks,
      whatsapp: options.whatsapp,
      webOrigin: options.webOrigin,
      nodeEnv: options.nodeEnv,
    });
  }

  if (options.authenticate && options.intakeLinks && options.documentCapture && options.extraction && options.storage && options.scanner) {
    registerDocumentCaptureRoutes(app, {
      authenticate: options.authenticate,
      links: options.intakeLinks,
      captures: options.documentCapture,
      extraction: options.extraction,
      storage: options.storage,
      scanner: options.scanner,
    });
  }

  if (options.authenticate && options.platform) {
    registerPlatformRoutes(app, {
      authenticate: options.authenticate,
      platform: options.platform,
      deliverInvitation: options.deliverInvitation ?? (async () => ({ delivered: false })),
    });
  }

  if (options.authenticate) {
    registerAgentTemplateRoutes(app, { authenticate: options.authenticate });
  }

  if (options.authenticate && options.agentImports) {
    registerAgentImportRoutes(app, { authenticate: options.authenticate, agentImports: options.agentImports });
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
