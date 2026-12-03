import { appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export type InvitationDelivery = (input: {
  to: string;
  agentName: string;
  token: string;
}) => Promise<{ delivered: boolean }>;

export function invitationAcceptLink(token: string): string {
  const origin = (process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000").replace(/\/$/, "");
  return `${origin}/invitations/accept?token=${token}`;
}

export function invitationPasswordLink(token: string): string {
  const origin = (process.env.WEB_ORIGIN ?? "http://127.0.0.1:3000").replace(/\/$/, "");
  return `${origin}/invitations/password?token=${token}`;
}

export function createInvitationMailer(): InvitationDelivery {
  return async (input) => {
    const link = invitationAcceptLink(input.token);
    const url = process.env.INVITATION_WEBHOOK_URL;
    let delivered = false;
    if (url) {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            to: input.to,
            agentName: input.agentName,
            link,
          }),
        });
        delivered = response.ok;
      } catch {
        delivered = false;
      }
    }
    if (!delivered && process.env.NODE_ENV !== "production") {
      await appendFile(
        path.join(tmpdir(), "remit-invitation-outbox.log"),
        `${JSON.stringify({ to: input.to, link })}\n`,
      ).catch(() => undefined);
    }
    return { delivered };
  };
}
