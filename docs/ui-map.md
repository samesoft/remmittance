# UI map

The web app is Next.js with plain global CSS. There is no component library. New screens use the shared tokens and components in `apps/web/app/ui` and `apps/web/app/globals.css`. Receipt printing stays on the transfer page and the local-issuer settings page. It does not use these layouts.

`StaffPortalLayout` wraps sign-in. `WorkspaceLayout` now wraps platform, main-agent, and branch routes, plus `/desk/organization`. `CustomerCaptureLayout` wraps public intake. Desk, transfer, payout, compliance, reconciliation, and funding pages still use the desk shell.

The public intake session does not include an approved agent name. `CustomerCaptureLayout` shows the Same Soft wordmark and renders a brand name only when one is passed in. It does not invent one.

## Layouts

| Layout | Chrome | Routes |
| --- | --- | --- |
| StaffPortalLayout | No sidebar. Sign-in and workspace choice fill the viewport. | `/login` |
| WorkspaceLayout | One sidebar, one top bar, active business or branch name, workspace switcher, account menu. Menu comes from the active workspace only. | Authenticated staff routes below |
| CustomerCaptureLayout | Mobile-first header, approved agent name when the page has one, no staff controls. | `/intake/open` |

## Page patterns

| Pattern | Shape |
| --- | --- |
| List | Heading, then search or filters, then a table or an empty state |
| Form | Sections or freely reachable tabs, then review and save |
| Detail | Title and status, key facts, then related tabs or activity |
| Transaction | Entry fields, amount and fee summary, then review and submit |

## Routes

| Route | Intended layout | Pattern | This pass |
| --- | --- | --- | --- |
| `/` | Redirects to sign-in or the only workspace | — | Unchanged |
| `/login` | StaffPortalLayout | Sign-in, then a required password change when the account still has a temporary password | Wrapped |
| `/invitations/accept` | StaffPortalLayout | Form | Unchanged |
| `/platform/company` | WorkspaceLayout | Form | Migrated |
| `/platform/users` | WorkspaceLayout | List | A platform administrator sees platform users, creates one with a username and password, edits a username and password after the current password matches and the new password is confirmed, and saves one platform role for another person. The roles are platform administrator, platform finance, and compliance |
| `/platform/role-menus` | WorkspaceLayout | Form | A platform administrator selects a role and the menus that role can open |
| `/platform/main-agents` | WorkspaceLayout | List | Sign-in shows whether the administrator still has a temporary password |
| `/platform/main-agents/new` | WorkspaceLayout | Form | A platform administrator sets a username and temporary password. No invitation is sent |
| `/platform/main-agents/[id]` | WorkspaceLayout | Detail | The administrator can be given a new temporary password. Delete is available when the agent has no transfer and no posted funding. Transfers and posted funding that keep the agent are listed on the overview |
| `/platform/walkthrough` | WorkspaceLayout | Detail | A platform administrator reads each product flow. The first flow is a counter send from the USA to Kenya: 15 actions, and the tables each action reads, inserts, or updates. The page does not create a transfer |
| `/platform/customers` | WorkspaceLayout | List | A platform administrator searches customers, edits the name and country, and sees whether a document file was stored. Opening the record does not include the file. A compliance user sees the same list for every company and can open, approve, or reject a file after the scan is clean. The main agent is not listed |
| `/platform/settings/customer-forms` | WorkspaceLayout | List | Migrated |
| `/platform/settings/customer-forms/[id]` | WorkspaceLayout | Form | Migrated |
| `/platform/settings/agent-requirements` | WorkspaceLayout | List | Migrated |
| `/platform/settings/agent-requirements/[id]` | WorkspaceLayout | Detail | Migrated |
| `/platform/settings/local-issuer` | WorkspaceLayout | Form. Receipt setup, not a receipt layout | Migrated |
| `/platform/settings/sending-rules` | WorkspaceLayout | Form | A platform administrator chooses a country, with agent countries first, and the monthly action. The basis shown is verified sender residence |
| `/platform/settings/transfer-purposes` | WorkspaceLayout | List | Migrated |
| `/platform/settings/fees` | WorkspaceLayout | Form | Platform finance uses Rates, Promotions, Discounts, Test, and Commission tabs. Any platform finance user who can open the page can publish a draft, including the author. Allocation preview stays on the Commission tab |
| `/platform/settings/sub-agent-commission` | WorkspaceLayout | Form | A platform administrator or platform finance user sets the maximum percent of the sending pool a main agent may give a sub-agent in one country. The page does not pay anyone |
| `/platform/settings/payout-otp` | WorkspaceLayout | Form | A platform administrator turns payout codes off or on. Off leaves the transfer id enough to record a payout |
| `/agent` | WorkspaceLayout | Dashboard | Main-agent overview of available funding, completed sends, pending compliance, and branch capacity. Aggregates only |
| `/agent/sub-agents` | WorkspaceLayout | List | Migrated |
| `/agent/users` | WorkspaceLayout | List | A main-agent administrator sees staff in that tenant, including the username from the sign-in email, edits a name and role, and emails a password reset |
| `/agent/sub-agents/[id]` | WorkspaceLayout | Detail | Migrated |
| `/agent/legal-profile` | WorkspaceLayout | Form | Migrated |
| `/agent/restricted-countries` | WorkspaceLayout | Form | A main-agent administrator sets a destination country, a USD amount per transaction, and an optional monthly cap, then approves or rejects a transfer that is over either amount for that destination |
| `/branch` | WorkspaceLayout | Dashboard | Migrated |
| `/branch/users` | WorkspaceLayout | List | Migrated |
| `/branch/users/[membershipId]` | WorkspaceLayout | Detail | Migrated |
| `/branch/legal-profile` | WorkspaceLayout | Form | Migrated |
| `/desk` | WorkspaceLayout | Dashboard for an operator. A document reviewer keeps the handled-transfer list | Migrated |
| `/desk/transfers/new` | WorkspaceLayout | Transaction | Send money. One sender search, then receivers this operator sent for that sender, then destination, amount, and a server fee quote. Review stays closed when that quote is missing or expired |
| `/desk/transfers/unpaid` | WorkspaceLayout | List | Every transfer this operator sent that is still unpaid. Paid, failed, and cancelled transfers are not listed |
| `/desk/transfers/[transferId]` | WorkspaceLayout | Detail. Print stays on this page | Old desk shell |
| `/desk/intake` | WorkspaceLayout | List | Old desk shell |
| `/desk/intake/[intakeId]` | WorkspaceLayout | Form | Old desk shell |
| `/desk/payout` | WorkspaceLayout | Transaction | Operator sidebar includes Payout, including when the saved role menu omits it |
| `/desk/customers` | WorkspaceLayout | List | Old desk shell |
| `/desk/customers/[customerId]` | WorkspaceLayout | Detail | Old desk shell |
| `/desk/compliance` | WorkspaceLayout | List | Old desk shell |
| `/desk/funding` | WorkspaceLayout | Detail | Platform finance sets approved credit and records a prepaid deposit. The deposit posts then. It does not wait for Financial controls |
| `/desk/reconciliation` | WorkspaceLayout | List | Old desk shell |
| `/desk/controls` | WorkspaceLayout | List | Financial controls for the funding workspace. A repayment or reversal stays unposted until a platform finance user approves it, including one they proposed. A prepaid deposit posts when it is recorded on Funding. Records come from the adjustment list: date, reference, type, amount and currency, and status. A main-agent workspace cannot read that list, so its menu omits this route and a direct visit shows an access message |
| `/desk/organization` | WorkspaceLayout | Form | Migrated |
| `/intake/open` | CustomerCaptureLayout | Form | Header only |

## Active workspace menu

The sidebar lists tasks for the workspace that owns the current route. A person who is both a platform administrator and an operator sees platform tasks on `/platform` and operator tasks on `/desk`. The switcher lists every authorized workspace by its display name. Membership ids are not shown. If the platform company has no saved name, the organization workspace says “Name unavailable”.
