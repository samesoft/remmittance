import { z } from "zod";

export const menuRoleSchema = z.enum([
  "PLATFORM_ADMIN",
  "PLATFORM_FINANCE",
  "PLATFORM_COMPLIANCE",
  "MAIN_AGENT_ADMIN",
  "SUB_AGENT_ADMIN",
  "OPERATOR",
  "DOCUMENT_REVIEWER",
]);

export const menuHrefSchema = z.enum([
  "/platform/company",
  "/platform/users",
  "/platform/role-menus",
  "/platform/main-agents",
  "/platform/customers",
  "/platform/settings/customer-forms",
  "/platform/settings/agent-requirements",
  "/platform/settings/local-issuer",
  "/platform/settings/sending-rules",
  "/platform/settings/countries",
  "/platform/settings/cities",
  "/platform/settings/transfer-purposes",
  "/platform/settings/fees",
  "/platform/settings/sub-agent-commission",
  "/platform/settings/payout-otp",
  "/agent",
  "/agent/sub-agents",
  "/agent/users",
  "/agent/legal-profile",
  "/agent/exchange",
  "/agent/restricted-countries",
  "/branch",
  "/branch/users",
  "/branch/legal-profile",
  "/desk",
  "/desk/transfers/new",
  "/desk/transfers/report",
  "/desk/transfers/unpaid",
  "/platform/journal",
  "/platform/database",
  "/platform/walkthrough",
  "/desk/intake",
  "/desk/payout",
  "/desk/customers",
  "/desk/compliance",
  "/desk/compliance/report",
  "/desk/funding",
  "/desk/reconciliation",
  "/desk/controls",
  "/desk/organization",
]);

export const updateRoleMenusSchema = z
  .object({
    role: menuRoleSchema,
    hrefs: z.array(menuHrefSchema).max(menuHrefSchema.options.length),
  })
  .strict()
  .refine((input) => new Set(input.hrefs).size === input.hrefs.length, { path: ["hrefs"] })
  .refine(
    (input) =>
      input.role !== "PLATFORM_ADMIN" ||
      (input.hrefs.includes("/platform/role-menus") &&
        input.hrefs.includes("/platform/settings/countries") &&
        input.hrefs.includes("/platform/settings/cities")),
    { path: ["hrefs"] },
  );

export const setPlatformRoleSchema = z
  .object({
    role: z.enum(["PLATFORM_ADMIN", "PLATFORM_FINANCE", "PLATFORM_COMPLIANCE"]),
  })
  .strict();

export type UpdateRoleMenusInput = z.infer<typeof updateRoleMenusSchema>;
export type MenuRole = z.infer<typeof menuRoleSchema>;
