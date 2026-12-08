export type WhatsAppMessage = {
  toE164: string;
  body: string;
};

export type WhatsAppSendResult = {
  status: "SENT" | "FAILED";
  providerMessageId: string;
};

export type WhatsAppSender = {
  send(message: WhatsAppMessage): Promise<WhatsAppSendResult>;
};

export function buildPayoutOtpMessage(code: string): string {
  if (!/^\d{6}$/.test(code)) {
    throw new Error("invalid payout code");
  }
  return `Your payout code is ${code}. It expires in 5 minutes. Give this code only to the payout desk.`;
}

export function buildIntakeMessage(businessName: string, link: string): string {
  const name = businessName.replace(/[\r\n]+/g, " ").trim().slice(0, 80) || "Remittance service";
  return `${name}: continue your intake on our website. ${link}`;
}

export function createFakeWhatsAppSender(): WhatsAppSender & { sent: WhatsAppMessage[] } {
  const sent: WhatsAppMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push({ toE164: message.toE164, body: message.body });
      return { status: "SENT", providerMessageId: `fake-${sent.length}` };
    },
  };
}

export function createUnavailableWhatsAppSender(): WhatsAppSender {
  return {
    async send() {
      return { status: "FAILED", providerMessageId: "" };
    },
  };
}

export function createWhatsAppBusinessSender(input: { token: string; phoneNumberId: string }): WhatsAppSender {
  return {
    async send(message) {
      try {
        const response = await fetch(`https://graph.facebook.com/v21.0/${input.phoneNumberId}/messages`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${input.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: message.toE164.replace(/^\+/, ""),
            type: "text",
            text: { preview_url: false, body: message.body },
          }),
        });
        if (!response.ok) {
          return { status: "FAILED", providerMessageId: "" };
        }
        const payload = (await response.json()) as { messages?: Array<{ id?: string }> };
        return { status: "SENT", providerMessageId: payload.messages?.[0]?.id ?? "" };
      } catch {
        return { status: "FAILED", providerMessageId: "" };
      }
    },
  };
}
