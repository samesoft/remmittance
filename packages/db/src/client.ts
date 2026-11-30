import { PrismaPg } from "@prisma/adapter-pg";
import { Pool, type PoolClient } from "pg";
import { createAuthorization, type AuthorizationRepository } from "./authorization";
import { createCustomers, type CustomerRepository } from "./customers";
import { createDocuments, type DocumentRepository } from "./documents";
import { createControls, type ControlRepository } from "./controls";
import { createFinance, type FinanceRepository } from "./finance";
import { createTransfers, type TransferRepository } from "./transfers";
import { PrismaClient } from "./generated/prisma/client";
import { checkDatabase, type DatabaseProbe } from "./check-database";

const connectionTimeoutMillis = 5_000;
const runtimeRoleStatement = "SET ROLE app_runtime";

export type Database = {
  check: () => Promise<boolean>;
  disconnect: () => Promise<void>;
  authorization: AuthorizationRepository;
  customers: CustomerRepository;
  finance: FinanceRepository;
  controls: ControlRepository;
  documents: DocumentRepository;
  transfers: TransferRepository;
};

export type CreateDatabaseOptions = {
  restrictToRuntimeRole?: boolean;
};

type ConnectCallback = (
  err: Error | undefined,
  client: PoolClient | undefined,
  done: (release?: unknown) => void,
) => void;

function restrictPoolToRuntimeRole(pool: Pool): void {
  const connect = pool.connect.bind(pool) as Pool["connect"];

  pool.connect = ((callback?: ConnectCallback) => {
    if (callback) {
      connect((error, client, done) => {
        if (error || !client) {
          callback(error, client, done);
          return;
        }
        client.query(runtimeRoleStatement, (setRoleError: Error) => {
          if (setRoleError) {
            done(setRoleError);
            callback(setRoleError, undefined, done);
            return;
          }
          callback(undefined, client, done);
        });
      });
      return undefined;
    }

    return connect().then(async (client) => {
      try {
        await client.query(runtimeRoleStatement);
      } catch (error) {
        client.release(error instanceof Error ? error : new Error("SET ROLE failed"));
        throw error;
      }
      return client;
    });
  }) as Pool["connect"];
}

export function createDatabase(
  connectionString: string,
  options: CreateDatabaseOptions = {},
): Database {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis,
    max: 5,
  });

  pool.on("error", () => {
    // Idle client failures stay inside the pool. The message can contain the host.
  });

  if (options.restrictToRuntimeRole) {
    restrictPoolToRuntimeRole(pool);
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg(pool, { disposeExternalPool: false }),
  });

  return {
    authorization: createAuthorization(prisma),
    customers: createCustomers(prisma),
    finance: createFinance(prisma),
    controls: createControls(prisma),
    documents: createDocuments(prisma),
    transfers: createTransfers(prisma),
    check(): Promise<boolean> {
      return checkDatabase(prisma as unknown as DatabaseProbe);
    },
    async disconnect(): Promise<void> {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
