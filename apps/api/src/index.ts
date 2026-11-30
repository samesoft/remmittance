import { createDatabase } from "@remit/db";
import { createRequestAuthenticator } from "./authenticate";
import { readEnv } from "./env";
import { createScriptedPayoutProvider } from "./payout-provider";
import { createFixedScanner, createUnavailableScanner } from "./scanner";
import { buildApp } from "./server";
import { storageFromEnv } from "./storage";

const env = readEnv(process.env);
const database = createDatabase(env.DATABASE_URL_RUNTIME, {
  restrictToRuntimeRole: true,
});
const app = buildApp({
  checkDatabase: () => database.check(),
  authenticate: createRequestAuthenticator({
    secret: env.SUPABASE_JWT_SECRET,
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
