import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyDraft,
  laterDocuments,
  publishedRegions,
  registrationRequired,
  requirementGate,
  validateCreateAgent,
  type RequirementVersion,
} from "./create-agent";

const kenyaRegion: RequirementVersion = {
  status: "PUBLISHED",
  jurisdictionCountry: "KE",
  jurisdictionRegion: "Nairobi",
  jurisdictionBasis: "BUSINESS_REGISTRATION",
  entityType: "MAIN_AGENT",
  legalRelationship: null,
};

test("requirements stay unresolved until the country and any required region are selected", () => {
  assert.equal(requirementGate("", []), "needs_country");
  assert.equal(requirementGate("KE", ["Nairobi"]), "needs_region");
  assert.equal(requirementGate("KE", []), "ready_to_query");
  assert.equal(requirementGate("KE", ["Nairobi"], "Nairobi"), "ready_to_query");
  assert.deepEqual(publishedRegions([kenyaRegion], "KE"), ["Nairobi"]);
  assert.deepEqual(publishedRegions([kenyaRegion], "UG"), []);
});

test("a registration number is required only when the published rule says so", () => {
  const required = {
    outcome: "ready" as const,
    noDocumentsRequired: false,
    items: [
      { kind: "REGISTRATION" as const, code: "BUSINESS_REGISTRATION", requirement: "REQUIRED" as const },
      { kind: "DOCUMENT" as const, code: "CERTIFICATE", requirement: "REQUIRED" as const },
    ],
  };
  assert.equal(registrationRequired(required, "ready_to_query"), true);
  assert.equal(registrationRequired(required, "needs_country"), false);
  assert.deepEqual(laterDocuments(required).map((item) => item.code), ["CERTIFICATE"]);
  const optional = {
    outcome: "ready" as const,
    noDocumentsRequired: true,
    items: [{ kind: "REGISTRATION" as const, code: "BUSINESS_REGISTRATION", requirement: "OPTIONAL" as const }],
  };
  assert.equal(registrationRequired(optional, "ready_to_query"), false);
  const missing = validateCreateAgent(emptyDraft(), { regionRequired: false, registrationRequired: false });
  assert.equal(missing.some((issue) => issue.key === "registrationNumber"), false);
  const blocked = validateCreateAgent(emptyDraft(), { regionRequired: false, registrationRequired: true });
  assert.equal(blocked.some((issue) => issue.key === "registrationNumber"), true);
});

test("the administrator username remains when the country is selected afterwards", () => {
  const draft = { ...emptyDraft(), administratorUsername: "ada", countryCode: "KE" };
  assert.equal(draft.administratorUsername, "ada");
  const issues = validateCreateAgent(draft, { regionRequired: true, registrationRequired: false });
  assert.equal(issues[0]?.key, "region");
  assert.equal(issues.some((issue) => issue.key === "administratorUsername"), false);
});

test("a temporary password must be confirmed and cannot match the username", () => {
  const draft = {
    ...emptyDraft(),
    administratorUsername: "ada",
    administratorPassword: "ada",
    confirmPassword: "other-pass",
  };
  const issues = validateCreateAgent(draft, { regionRequired: false, registrationRequired: false });
  assert.equal(issues.some((issue) => issue.key === "administratorPassword"), true);
  assert.equal(issues.some((issue) => issue.key === "confirmPassword"), true);
});
