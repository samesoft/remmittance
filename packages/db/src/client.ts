import { PrismaPg } from "@prisma/adapter-pg";
import { Pool, type PoolClient } from "pg";
import { createAuthorization, type AuthorizationRepository } from "./authorization";
import { createBranchAdmin, type BranchAdminRepository } from "./branch-admin";
import { createCustomers, type CustomerRepository } from "./customers";
import { createDocuments, type DocumentRepository } from "./documents";
import { createControls, type ControlRepository } from "./controls";
import { createFinance, type FinanceRepository } from "./finance";
import { createCustomerForms, type CustomerFormRepository } from "./customer-forms";
import { createIntakeLinks, type IntakeLinkRepository } from "./intake-links";
import { createDocumentCapture, type DocumentCaptureRepository } from "./document-capture";
import { createIntakeReview, type IntakeReviewRepository } from "./intake-review";
import { createAgentLegal, type AgentLegalRepository } from "./agent-legal";
import { createAgentSetup, type AgentSetupRepository } from "./agent-setup";
import { createAgentImport, type AgentImportRepository } from "./agent-import";
import { createReceiptIssuers, type ReceiptIssuerRepository } from "./receipt-issuers";
import { createCompliance, type ComplianceRepository } from "./compliance";
import { createCountryCatalog, type CountryCatalogRepository } from "./country-catalog";
import { createCustomerReport, type CustomerReportRepository } from "./customer-report";
import { createCityCatalog, type CityCatalogRepository } from "./city-catalog";
import { createExchangeRates, type ExchangeRepository } from "./exchange-rate";
import { createSendingRules, type SendingRulesRepository } from "./sending-rules";
import { createDashboard, type DashboardRepository } from "./dashboard";
import { createFeeSchedule, type FeeScheduleRepository } from "./fee-schedule";
import { createTransferPricing, type TransferPricingRepository } from "./transfer-pricing";
import { createFundingSetup, type FundingSetupRepository } from "./funding-setup";
import { createPlatform, type PlatformRepository } from "./platform";
import { createTransfers, type TransferRepository } from "./transfers";
import { createTransferDayReport, type TransferDayReportRepository } from "./transfer-day-report";
import { createTransferJournal, type TransferJournalRepository } from "./transfer-journal";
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
  platform: PlatformRepository;
  branches: BranchAdminRepository;
  funding: FundingSetupRepository;
  dashboard: DashboardRepository;
  customerForms: CustomerFormRepository;
  intakeLinks: IntakeLinkRepository;
  documentCapture: DocumentCaptureRepository;
  intakeReview: IntakeReviewRepository;
  sendingRules: SendingRulesRepository;
  exchange: ExchangeRepository;
  countryCatalog: CountryCatalogRepository;
  customerReport: CustomerReportRepository;
  cityCatalog: CityCatalogRepository;
  compliance: ComplianceRepository;
  agentLegal: AgentLegalRepository;
  agentSetup: AgentSetupRepository;
  agentImports: AgentImportRepository;
  receiptIssuers: ReceiptIssuerRepository;
  fees: FeeScheduleRepository;
  transferPricing: TransferPricingRepository;
  transferDayReport: TransferDayReportRepository;
  transferJournal: TransferJournalRepository;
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

function connectionStringForNodePg(connectionString: string): string {
  const url = new URL(connectionString);
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode === "require" || sslmode === "prefer" || sslmode === "verify-ca") {
    url.searchParams.set("uselibpqcompat", "true");
  }
  return url.toString();
}

export function createDatabase(
  connectionString: string,
  options: CreateDatabaseOptions = {},
): Database {
  const pool = new Pool({
    connectionString: connectionStringForNodePg(connectionString),
    connectionTimeoutMillis,
    max: 5,
    keepAlive: true,
    idleTimeoutMillis: 30_000,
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
    platform: createPlatform(prisma),
    branches: createBranchAdmin(prisma),
    funding: createFundingSetup(prisma),
    dashboard: createDashboard(prisma),
    customerForms: createCustomerForms(prisma),
    intakeLinks: createIntakeLinks(prisma),
    documentCapture: createDocumentCapture(prisma),
    intakeReview: createIntakeReview(prisma),
    sendingRules: createSendingRules(prisma),
    exchange: createExchangeRates(prisma),
    countryCatalog: createCountryCatalog(prisma),
    customerReport: createCustomerReport(prisma),
    cityCatalog: createCityCatalog(prisma),
    compliance: createCompliance(prisma),
    agentLegal: createAgentLegal(prisma),
    agentSetup: createAgentSetup(prisma),
    agentImports: createAgentImport(prisma),
    receiptIssuers: createReceiptIssuers(prisma),
    fees: createFeeSchedule(prisma),
    transferPricing: createTransferPricing(prisma),
    transferDayReport: createTransferDayReport(prisma),
    transferJournal: createTransferJournal(prisma),
    check(): Promise<boolean> {
      return checkDatabase(prisma as unknown as DatabaseProbe);
    },
    async disconnect(): Promise<void> {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}
