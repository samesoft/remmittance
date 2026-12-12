import { createDatabase } from "@remit/db";
import { createRequestAuthenticator } from "./authenticate";
import { createIdentityResolver } from "./identity";
import { createInvitationMailer } from "./invitation-mail";
import { createPasswordReset } from "./password-reset";
import { readEnv } from "./env";
import { createScriptedPayoutProvider } from "./payout-provider";
import { createFixedScanner, createUnavailableScanner } from "./scanner";
import { buildApp } from "./server";
import { storageFromEnv } from "./storage";
import { createFakeWhatsAppSender, createUnavailableWhatsAppSender, createWhatsAppBusinessSender } from "./whatsapp";
import { createFakeExtractionProvider, createTesseractExtractionProvider, createUnavailableExtractionProvider } from "./extraction";
import { createOpenAiExtractionProvider } from "./openai-extraction";

const env = readEnv(process.env);
const database = createDatabase(env.DATABASE_URL_RUNTIME, {
  restrictToRuntimeRole: true,
});
const app = buildApp({
  checkDatabase: () => database.check(),
  authenticate: createRequestAuthenticator({
    secret: env.SUPABASE_JWT_SECRET,
    jwksUrl: env.SUPABASE_URL
      ? new URL("/auth/v1/.well-known/jwks.json", env.SUPABASE_URL).toString()
      : undefined,
    loadPrincipal: (authUserId) => database.authorization.loadPrincipal(authUserId),
  }),
  authorization: database.authorization,
  customers: database.customers,
  finance: database.finance,
  controls: database.controls,
  documents: database.documents,
  storage: storageFromEnv({
    nodeEnv: env.NODE_ENV,
    supabaseUrl: env.SUPABASE_URL,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
  }),
  scanner:
    env.DOCUMENT_SCANNER === "fake" && env.NODE_ENV !== "production"
      ? createFixedScanner("clean")
      : createUnavailableScanner(),
  transfers: database.transfers,
  platform: database.platform,
  branches: database.branches,
  funding: database.funding,
  dashboard: database.dashboard,
  customerForms: database.customerForms,
  intakeLinks: database.intakeLinks,
  documentCapture: database.documentCapture,
  intakeReview: database.intakeReview,
  sendingRules: database.sendingRules,
  exchange: database.exchange,
  destinationLimits: database.destinationLimits,
  subAgentCommission: database.subAgentCommission,
  countryCatalog: database.countryCatalog,
  customerReport: database.customerReport,
  cityCatalog: database.cityCatalog,
  fees: database.fees,
  transferPricing: database.transferPricing,
  transferDayReport: database.transferDayReport,
  transferJournal: database.transferJournal,
  databaseTables: database.databaseTables,
  compliance: database.compliance,
  agentLegal: database.agentLegal,
  agentSetup: database.agentSetup,
  agentImports: database.agentImports,
  receiptIssuers: database.receiptIssuers,
  extraction: env.documentExtraction === "openai"
    ? createOpenAiExtractionProvider({
        apiKey: env.OPENAI_API_KEY ?? "",
        model: env.OPENAI_EXTRACTION_MODEL,
      })
    : env.documentExtraction === "tesseract"
      ? createTesseractExtractionProvider()
      : env.documentExtraction === "fake"
        ? createFakeExtractionProvider()
        : createUnavailableExtractionProvider(),
  whatsapp:
    env.whatsappProvider === "whatsapp"
      ? createWhatsAppBusinessSender({
          token: env.WHATSAPP_TOKEN ?? "",
          phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? "",
        })
      : env.whatsappProvider === "fake"
        ? createFakeWhatsAppSender()
        : createUnavailableWhatsAppSender(),
  webOrigin: env.WEB_ORIGIN ?? "http://127.0.0.1:3000",
  nodeEnv: env.NODE_ENV,
  confirmIdentity: createIdentityResolver({
    secret: env.SUPABASE_JWT_SECRET,
    jwksUrl: env.SUPABASE_URL
      ? new URL("/auth/v1/.well-known/jwks.json", env.SUPABASE_URL).toString()
      : undefined,
    supabaseUrl: env.SUPABASE_URL,
    supabaseKey: env.SUPABASE_SERVICE_ROLE_KEY,
  }),
  deliverInvitation: createInvitationMailer(),
  passwordReset: createPasswordReset({
    supabaseUrl: env.SUPABASE_URL,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
  }),
  payoutProvider: createScriptedPayoutProvider(
    env.PAYOUT_PROVIDER === "fake" && env.NODE_ENV !== "production" ? "accepted" : "unknown",
  ),
  callbackSecret: env.PAYOUT_CALLBACK_SECRET ?? "",
  fakeVerifierEnabled: env.CUSTOMER_VERIFIER === "fake" && env.NODE_ENV !== "production",
  logger: true,
});

let closing = false;

async function shutdown(exitCode: number): Promise<void> {
  if (closing) {
    return;
  }
  closing = true;
  await app.close();
  await database.disconnect();
  process.exit(exitCode);
}

process.on("SIGINT", () => {
  void shutdown(0);
});
process.on("SIGTERM", () => {
  void shutdown(0);
});

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
} catch {
  app.log.error("server failed to start");
  await database.disconnect();
  process.exit(1);
}
