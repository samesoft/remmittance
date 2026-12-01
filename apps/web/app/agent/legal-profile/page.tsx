"use client";

import { LegalProfilePanel } from "../../legal/legal-profile-panel";
import { useSession } from "../../lib/session";
import { readMembershipId } from "../../lib/workspace";
import { EmptyState, PageHeader } from "../../ui/components";
import { FormPage } from "../../ui/patterns";

export default function MainAgentLegalPage() {
  const session = useSession();
  const membership = session.principal?.memberships.find((item) => item.id === readMembershipId());
  if (!membership) {
    return <EmptyState title="Choose a main-agent workspace" description="The legal profile opens for the main agent selected in the workspace switcher." />;
  }
  return (
    <FormPage
      header={
        <PageHeader
          title="Legal profile & documents"
          description={membership.businessName || "Name unavailable"}
        />
      }
    >
      <LegalProfilePanel token={session.token} path={`/main-agents/${membership.mainAgentId}/legal-setup`} kind="main" />
    </FormPage>
  );
}
