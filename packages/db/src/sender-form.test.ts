import assert from "node:assert/strict";
import test from "node:test";
import { outletOperatingCountry, selectPublishedSenderForm, senderResidenceCountry, servingWorkspace, type SenderFormCandidate } from "./sender-form";

const tenant = "tenant-a";
const otherTenant = "tenant-b";

function form(input: Partial<SenderFormCandidate> & Pick<SenderFormCandidate, "id" | "formKey">): SenderFormCandidate {
  return {
    versionNumber: 1,
    scopeCountry: null,
    scopeRegion: null,
    mainAgentId: null,
    intakeRole: "SENDER",
    status: "PUBLISHED",
    ...input,
  };
}

const kenya = form({ id: "ke", formKey: "kenya-sender", scopeCountry: "KE" });
const fallback = form({ id: "default", formKey: "default-sender" });
const otherKenya = form({ id: "other-ke", formKey: "other-kenya", scopeCountry: "KE", mainAgentId: otherTenant });

test("a Kenya outlet uses the published Kenya sender form", () => {
  const chosen = selectPublishedSenderForm([kenya, fallback, otherKenya], tenant, "KE");
  assert.deepEqual(chosen, { status: "ok", id: "ke", formKey: "kenya-sender", versionNumber: 1 });
});

test("an outlet with no country uses the published default", () => {
  const chosen = selectPublishedSenderForm([kenya, fallback, otherKenya], tenant, null);
  assert.equal(chosen.status === "ok" ? chosen.id : "", "default");
});

test("a country with no published local form uses the published default", () => {
  const chosen = selectPublishedSenderForm([kenya, fallback], tenant, "UG");
  assert.equal(chosen.status === "ok" ? chosen.id : "", "default");
});

test("no published default and no country form blocks registration", () => {
  const chosen = selectPublishedSenderForm([kenya], tenant, null);
  assert.deepEqual(chosen, { status: "conflict", reason: "no_approved_form" });
});

test("another tenant's form is not used", () => {
  const chosen = selectPublishedSenderForm([otherKenya, fallback], tenant, "KE");
  assert.equal(chosen.status === "ok" ? chosen.id : "", "default");
});

test("a tenant form is preferred over the platform form for the same country", () => {
  const own = form({ id: "own-ke", formKey: "own-kenya", scopeCountry: "KE", mainAgentId: tenant });
  const chosen = selectPublishedSenderForm([kenya, own], tenant, "KE");
  assert.equal(chosen.status === "ok" ? chosen.id : "", "own-ke");
});

test("a region-only form does not replace the country form", () => {
  const region = form({ id: "region", formKey: "kenya-nairobi", scopeCountry: "KE", scopeRegion: "Nairobi" });
  const chosen = selectPublishedSenderForm([region, kenya], tenant, "KE");
  assert.equal(chosen.status === "ok" ? chosen.id : "", "ke");
});

test("two published forms for the same country are a conflict", () => {
  const second = form({ id: "ke-2", formKey: "kenya-other", scopeCountry: "KE" });
  const chosen = selectPublishedSenderForm([kenya, second, fallback], tenant, "KE");
  assert.deepEqual(chosen, { status: "conflict", reason: "ambiguous_rule" });
});

test("the newest published version of the chosen form is pinned", () => {
  const older = form({ id: "ke-v1", formKey: "kenya-sender", scopeCountry: "KE", versionNumber: 1 });
  const newer = form({ id: "ke-v2", formKey: "kenya-sender", scopeCountry: "KE", versionNumber: 2 });
  const chosen = selectPublishedSenderForm([older, newer], tenant, "KE");
  assert.equal(chosen.status === "ok" ? chosen.id : "", "ke-v2");
});

test("Kenya and Somalia share one form, and a country without a form uses the default", () => {
  const shared = form({ id: "east", formKey: "east-africa", countries: ["KE", "SO"] });
  const fallback = form({ id: "default", formKey: "default-sender", countries: [] });
  const kenya = selectPublishedSenderForm([shared, fallback], tenant, "KE");
  const somalia = selectPublishedSenderForm([shared, fallback], tenant, "SO");
  const uganda = selectPublishedSenderForm([shared, fallback], tenant, "UG");
  assert.equal(kenya.status === "ok" ? kenya.id : "", "east");
  assert.equal(somalia.status === "ok" ? somalia.id : "", "east");
  assert.equal(uganda.status === "ok" ? uganda.id : "", "default");
});

test("a form with no countries is the default", () => {
  const cleared = form({ id: "default", formKey: "default-sender", scopeCountry: "US", countries: [] });
  const chosen = selectPublishedSenderForm([cleared], tenant, "KE");
  assert.equal(chosen.status === "ok" ? chosen.id : "", "default");
});

test("a branch uses its operating country and a main agent uses its own operating country", () => {
  assert.equal(servingWorkspace("OPERATOR"), "branch");
  assert.equal(servingWorkspace("MAIN_ADMIN"), "main-agent");
  assert.equal(
    outletOperatingCountry({ workspace: "branch", branchCountry: "KE", mainOperatingCountry: "US" }),
    "KE",
  );
  assert.equal(
    outletOperatingCountry({ workspace: "branch", branchCountry: null, mainOperatingCountry: "US" }),
    null,
  );
  assert.equal(
    outletOperatingCountry({ workspace: "main-agent", branchCountry: "KE", mainOperatingCountry: "UG" }),
    "UG",
  );
  assert.equal(
    outletOperatingCountry({ workspace: "main-agent", branchCountry: "KE", mainOperatingCountry: null }),
    null,
  );
});

test("a sender residence uses the branch country, then the main agent country", () => {
  assert.equal(
    senderResidenceCountry({ branchCountry: "KE", mainCountry: "US", mainOperatingCountry: "UG" }),
    "KE",
  );
  assert.equal(
    senderResidenceCountry({ branchCountry: null, mainCountry: "US", mainOperatingCountry: "UG" }),
    "US",
  );
  assert.equal(
    senderResidenceCountry({ branchCountry: " ", mainCountry: null, mainOperatingCountry: "ug" }),
    "UG",
  );
  assert.equal(
    senderResidenceCountry({ branchCountry: null, mainCountry: null, mainOperatingCountry: null }),
    null,
  );
});
