import { z } from "zod";

export const dashboardPermissions = {
  mainAgent: "dashboard.main_agent_report",
  branchTeam: "dashboard.branch_team_report",
  operator: "dashboard.operator_report",
} as const;

export const dashboardReportNames = ["main_agent", "branch_team", "operator"] as const;

const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);
const minor = z.string().regex(/^[0-9]+$/);

const countedSchema = z
  .object({
    count: z.number().int().nonnegative(),
    principalMinor: minor,
  })
  .strict();

const capacitySchema = z
  .object({
    state: z.enum(["available", "zero", "not_configured", "suspended", "disabled", "inactive"]),
    amountMinor: minor.nullable(),
    limitingReason: z.enum([
      "main_funding",
      "branch_headroom",
      "operator_headroom",
      "not_configured",
      "suspended",
      "disabled",
      "inactive",
      "transferred",
      "zero_cap",
    ]),
    basis: z.literal("total_debit"),
    complianceIncluded: z.literal(false),
  })
  .strict();

const completedSendsSchema = z
  .object({
    label: z.literal("Completed sends"),
    principalExcludesFees: z.literal(true),
    configured: z.boolean(),
    today: countedSchema.nullable(),
    month: countedSchema.nullable(),
  })
  .strict();

const reversalsSchema = z
  .object({
    principalExcludesFees: z.literal(true),
    today: countedSchema.nullable(),
    month: countedSchema.nullable(),
  })
  .strict();

const reportingSchema = z
  .object({
    timezone: z.string().nullable(),
    timezoneConfigured: z.boolean(),
    currencyCode: z.string().regex(/^[A-Z]{3}$/),
    currencyExponent: z.number().int().min(0).max(6).nullable(),
    asOf: timestamp,
    today: z.object({ start: timestamp, end: timestamp }).strict().nullable(),
    month: z.object({ start: timestamp, end: timestamp }).strict().nullable(),
  })
  .strict();

const summarySchema = z
  .object({
    completedSends: completedSendsSchema,
    reversals: reversalsSchema,
    availableToSend: capacitySchema,
  })
  .strict();

const branchRowSchema = z
  .object({
    subAgentId: z.uuid(),
    code: z.string(),
    name: z.string(),
    status: z.enum(["DRAFT", "ACTIVE", "SUSPENDED"]),
    assignedCapMinor: minor.nullable(),
    completedSends: completedSendsSchema,
    reversals: reversalsSchema,
    availableToSend: capacitySchema,
  })
  .strict();

const operatorRowSchema = z
  .object({
    membershipId: z.uuid(),
    displayName: z.string(),
    accessStatus: z.enum(["INVITED", "ACTIVE", "DISABLED"]),
    completedSends: completedSendsSchema,
    reversals: reversalsSchema,
    availableToSend: capacitySchema,
  })
  .strict();

const pageSchema = <T extends z.ZodType>(item: T) =>
  z
    .object({
      items: z.array(item),
      limit: z.number().int().positive(),
      nextCursor: z.string().nullable(),
    })
    .strict();

const shared = {
  readOnly: z.literal(true),
  membershipId: z.uuid(),
  mainAgentId: z.uuid(),
  reporting: reportingSchema,
  summary: summarySchema,
};

export const dashboardResponseSchema = z.discriminatedUnion("permission", [
  z
    .object({
      ...shared,
      permission: z.literal(dashboardPermissions.mainAgent),
      subAgentId: z.null(),
      pendingComplianceCount: z.number().int().nonnegative(),
      rows: pageSchema(branchRowSchema),
    })
    .strict(),
  z
    .object({
      ...shared,
      permission: z.literal(dashboardPermissions.branchTeam),
      subAgentId: z.uuid(),
      rows: pageSchema(operatorRowSchema),
    })
    .strict(),
  z
    .object({
      ...shared,
      permission: z.literal(dashboardPermissions.operator),
      subAgentId: z.uuid(),
      pendingReviewCount: z.number().int().nonnegative(),
      openDraftId: z.uuid().nullable(),
    })
    .strict(),
]);

export const dashboardQuerySchema = z.object({
  report: z.enum(dashboardReportNames).optional(),
  subAgentId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.string().trim().min(1).max(400).optional(),
});

export type DashboardPermissionName = (typeof dashboardPermissions)[keyof typeof dashboardPermissions];
export type DashboardReportName = (typeof dashboardReportNames)[number];

export function dashboardPermission(role: string): { permission: DashboardPermissionName; report: DashboardReportName } | null {
  if (role === "MAIN_ADMIN" || role === "MAIN_AGENT_ADMIN") {
    return { permission: dashboardPermissions.mainAgent, report: "main_agent" };
  }
  if (role === "BRANCH_ADMIN" || role === "SUB_AGENT_ADMIN") {
    return { permission: dashboardPermissions.branchTeam, report: "branch_team" };
  }
  if (role === "OPERATOR") {
    return { permission: dashboardPermissions.operator, report: "operator" };
  }
  return null;
}
