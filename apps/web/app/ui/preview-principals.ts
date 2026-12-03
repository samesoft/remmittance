import type { Principal } from "../lib/api";

export const entryPreview = process.env.NEXT_PUBLIC_ENTRY_PREVIEW === "demo";

const longBusiness = "Northwind Correspondent Services and International Settlement Desk Limited";

export const platformPreviewPrincipal: Principal | undefined = entryPreview
  ? {
      appUserId: "preview-user",
      authUserId: "preview-auth",
      displayName: "Preview user",
      username: "preview",
      platformRoles: ["PLATFORM_ADMIN"],
      platformCompanyName: longBusiness,
      memberships: [
        {
          id: "preview-operator",
          mainAgentId: "preview-tenant",
          subAgentId: "preview-branch",
          businessName: "Harbor Exchange",
          branchName: "Westlands Desk",
          role: "OPERATOR",
        },
      ],
    }
  : undefined;

export const mainAgentPreviewPrincipal: Principal | undefined = entryPreview
  ? {
      appUserId: "preview-user",
      authUserId: "preview-auth",
      displayName: "Preview user",
      username: "preview",
      platformRoles: [],
      memberships: [
        {
          id: "preview-main",
          mainAgentId: "preview-tenant",
          subAgentId: "preview-branch",
          businessName: longBusiness,
          branchName: "Westlands Desk",
          role: "MAIN_ADMIN",
        },
        {
          id: "preview-operator",
          mainAgentId: "preview-tenant",
          subAgentId: "preview-branch",
          businessName: longBusiness,
          branchName: "Westlands Desk",
          role: "OPERATOR",
        },
      ],
    }
  : undefined;

export const branchPreviewPrincipal: Principal | undefined = entryPreview
  ? {
      appUserId: "preview-user",
      authUserId: "preview-auth",
      displayName: "Preview user",
      username: "preview",
      platformRoles: [],
      memberships: [
        {
          id: "preview-branch-admin",
          mainAgentId: "preview-tenant",
          subAgentId: "preview-branch",
          businessName: longBusiness,
          branchName: "Westlands Correspondent Desk",
          role: "BRANCH_ADMIN",
        },
      ],
    }
  : undefined;
