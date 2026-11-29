import { createDatabase } from "@remit/db";
import { readEnv } from "./env";
import { buildApp } from "./server";

const env = readEnv(process.env);
const database = createDatabase(env.DATABASE_URL);
const app = buildApp({
  checkDatabase: () => database.check(),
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
