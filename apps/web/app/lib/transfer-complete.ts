import { apiRequest, idempotencyKey } from "./api";

type StepResult = {
  confirmationRequired?: boolean;
  notice?: string;
  decision?: string;
  status?: string;
};

export type CompletedTransfer = {
  ok: true;
  status: string;
  notice: string;
};

export type TransferActionFailure = {
  ok: false;
  message: string;
};

function failureMessage(error: string, step: "reserve" | "send" | "cancel" | "dispatch"): string {
  if (error === "issuer_setup_required") {
    return "Commit stays blocked until Local issuer & printing publishes a default for all agents, or one for this outlet.";
  }
  if (error === "issuer_not_approved") {
    return "This agent's legal name is not approved, so the receipt cannot be printed.";
  }
  if (error === "over_allocation") {
    return "This amount is more than the credit available to this branch.";
  }
  if (error === "forbidden") {
    return "You cannot complete this transfer.";
  }
  if (error === "not_found") {
    return "This transfer is no longer available.";
  }
  if (error === "inactive") {
    return "This agent or branch is not active.";
  }
  if (error === "invalid_purpose" || error === "invalid purpose") {
    return "Choose a purpose of transfer. This draft has none, so it cannot be sent.";
  }
  if (error === "invalid_request" || error === "invalid") {
    return "This transfer could not be completed. Check the amount, the purpose, and the receiver, then try again.";
  }
  if (error === "explanation_required") {
    return "Other needs an explanation.";
  }
  if (error === "conflict" && step === "reserve") {
    return "The amount due is more than the credit left for this branch.";
  }
  if (error === "conflict" && step === "send") {
    return "The amount was not reserved, so it cannot be sent.";
  }
  if (error === "conflict" && step === "dispatch") {
    return "The transfer was submitted. The payout attempt did not finish.";
  }
  if (error === "conflict") {
    return "This transfer cannot be cancelled from its current state.";
  }
  return error;
}

export async function completeTransfer(
  token: string,
  transferId: string,
  options: { reviewed: boolean; confirmReview: boolean },
): Promise<CompletedTransfer | TransferActionFailure> {
  let alreadyReserved = false;
  if (!options.reviewed) {
    const reviewed = await apiRequest(`/transfers/${transferId}/review`, token, { method: "POST" });
    if (!reviewed.ok) {
      if (reviewed.error !== "conflict") {
        return { ok: false, message: failureMessage(reviewed.error, "reserve") };
      }
      alreadyReserved = true;
    }
  }
  if (!alreadyReserved) {
    const committed = await apiRequest(`/transfers/${transferId}/commit`, token, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey() },
    });
    if (!committed.ok && !(options.reviewed && committed.error === "conflict")) {
      return { ok: false, message: failureMessage(committed.error, "reserve") };
    }
  }
  const submitted = await apiRequest<StepResult>(`/transfers/${transferId}/submission`, token, {
    method: "POST",
    headers: { "idempotency-key": idempotencyKey() },
    body: JSON.stringify({ confirmReview: options.confirmReview }),
  });
  if (!submitted.ok) {
    return { ok: false, message: failureMessage(submitted.error, "send") };
  }
  if (submitted.data.decision === "BLOCK_AT_COUNTER") {
    return {
      ok: false,
      message: submitted.data.notice ?? "This amount cannot be sent under the applicable rule.",
    };
  }
  if (submitted.data.confirmationRequired) {
    return {
      ok: false,
      message: submitted.data.notice ?? "This amount requires compliance approval. The receiver cannot collect until approved.",
    };
  }
  if (submitted.data.status === "PENDING_COMPLIANCE") {
    return {
      ok: true,
      status: "PENDING_COMPLIANCE",
      notice: submitted.data.notice ?? "Pending compliance review. The receiver cannot collect until approved.",
    };
  }
  if (submitted.data.status === "PAYOUT_PENDING") {
    const dispatched = await apiRequest(`/transfers/${transferId}/dispatch`, token, { method: "POST" });
    if (!dispatched.ok) {
      return { ok: false, message: failureMessage(dispatched.error, "dispatch") };
    }
    return { ok: true, status: "PAYOUT_PENDING", notice: "Sent." };
  }
  return { ok: true, status: submitted.data.status ?? "DRAFT", notice: "Saved." };
}

export async function cancelTransfer(token: string, transferId: string): Promise<{ ok: true } | TransferActionFailure> {
  const result = await apiRequest(`/transfers/${transferId}/cancellation`, token, {
    method: "POST",
    headers: { "idempotency-key": idempotencyKey() },
  });
  if (!result.ok) {
    return { ok: false, message: failureMessage(result.error, "cancel") };
  }
  return { ok: true };
}
