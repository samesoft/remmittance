import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient } from "./generated/prisma/client";
import { checkDatabase, type DatabaseProbe } from "./check-database";

const connectionTimeoutMillis = 5_000;

export type Database = {
  check: () => Promise<boolean>;
  disconnect: () => Promise<void>;
};

export function createDatabase(connectionString: string): Database {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis,
    max: 5,
  });

  pool.on("error", () => {
    // Idle client failures stay inside the pool. The message can contain the host.
  });

  const prisma = new PrismaClient({
    adapter: new PrismaPg(pool, { disposeExternalPool: false }),
  });

  return {
    check(): Promise<boolean> {
      return checkDatabase(prisma as unknown as DatabaseProbe);
    },
    async disconnect(): Promise<void> {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
