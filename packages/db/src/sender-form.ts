export type ServingWorkspace = "branch" | "main-agent";

export type SenderFormCandidate = {
  id: string;
  formKey: string;
  versionNumber: number;
  scopeCountry: string | null;
  scopeRegion: string | null;
  countries?: readonly string[];
  mainAgentId: string | null;
  intakeRole: "SENDER" | "RECEIVER";
  status: "DRAFT" | "PUBLISHED";
};

export type SenderFormChoice =
  | { status: "ok"; id: string; formKey: string; versionNumber: number }
  | { status: "conflict"; reason: "no_approved_form" | "ambiguous_rule" };

const branchRoles = new Set(["OPERATOR", "BRANCH_ADMIN", "SUB_AGENT_ADMIN"]);

export function servingWorkspace(role: string): ServingWorkspace {
  return branchRoles.has(role) ? "branch" : "main-agent";
}

export function outletOperatingCountry(input: {
  workspace: ServingWorkspace;
  branchCountry: string | null;
  mainOperatingCountry: string | null;
}): string | null {
  const source = input.workspace === "branch" ? input.branchCountry : input.mainOperatingCountry;
  const code = source?.trim().toUpperCase() ?? "";
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

export function senderResidenceCountry(input: {
  branchCountry: string | null;
  mainCountry: string | null;
  mainOperatingCountry: string | null;
}): string | null {
  for (const source of [input.branchCountry, input.mainCountry, input.mainOperatingCountry]) {
    const code = source?.trim().toUpperCase() ?? "";
    if (/^[A-Z]{2}$/.test(code)) {
      return code;
    }
  }
  return null;
}

function clean(value: string | null | undefined): string | null {
  const code = value?.trim().toUpperCase() ?? "";
  return code.length > 0 ? code : null;
}

function assignedCountries(form: SenderFormCandidate): string[] {
  if (form.countries) {
    return [...new Set(form.countries.map((code) => code.trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)))];
  }
  const single = clean(form.scopeCountry);
  return single ? [single] : [];
}

function chooseStep(forms: SenderFormCandidate[], tenantId: string): SenderFormChoice | null {
  const tenantForms = forms.filter((form) => form.mainAgentId === tenantId);
  const usable = tenantForms.length > 0 ? tenantForms : forms.filter((form) => form.mainAgentId === null);
  const winners = new Map<string, SenderFormCandidate>();
  for (const form of usable) {
    const current = winners.get(form.formKey);
    if (!current || form.versionNumber > current.versionNumber) {
      winners.set(form.formKey, form);
    }
  }
  if (winners.size === 0) {
    return null;
  }
  if (winners.size > 1) {
    return { status: "conflict", reason: "ambiguous_rule" };
  }
  const winner = [...winners.values()][0];
  if (!winner) {
    return null;
  }
  return { status: "ok", id: winner.id, formKey: winner.formKey, versionNumber: winner.versionNumber };
}

export function selectPublishedSenderForm(
  forms: SenderFormCandidate[],
  tenantId: string,
  outletCountry: string | null,
): SenderFormChoice {
  const visible = forms.filter((form) => {
    const region = form.scopeRegion?.trim() ?? "";
    return (
      form.status === "PUBLISHED" &&
      form.intakeRole === "SENDER" &&
      region.length === 0 &&
      (form.mainAgentId === null || form.mainAgentId === tenantId)
    );
  });
  const country = outletCountry?.trim().toUpperCase() ?? "";
  if (/^[A-Z]{2}$/.test(country)) {
    const local = chooseStep(
      visible.filter((form) => assignedCountries(form).includes(country)),
      tenantId,
    );
    if (local?.status === "conflict") {
      return local;
    }
    if (local?.status === "ok") {
      return local;
    }
  }
  return (
    chooseStep(
      visible.filter((form) => assignedCountries(form).length === 0),
      tenantId,
    ) ?? { status: "conflict", reason: "no_approved_form" }
  );
}
