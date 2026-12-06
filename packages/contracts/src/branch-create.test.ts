import assert from "node:assert/strict";
import test from "node:test";
import { branchCreateErrors, branchCreateFields, branchRegionIssue, firstBranchField, savedBranchPhone } from "./branch-create";
import { createSubAgentSchema } from "./branches";
import { normalizeBusinessPhone } from "./phone";

const body = {
  code: "west",
  name: "West Desk",
  email: "west@example.com",
  phone: "+12015550100",
  timezone: "UTC",
  addressLine1: "12 Market Lane",
  locality: "Nairobi",
  countryCode: "KE",
  copyMainAgentAddress: false,
  administratorName: "Amina",
  administratorEmail: "amina@example.com",
  administratorUsername: "amina.west",
  administratorPassword: "temporary-pass",
  confirmPassword: "temporary-pass",
};

test("Kenya local and international business numbers save as the same E.164 value", () => {
  const local = savedBranchPhone({ ...body, phone: "0712 345 678", phoneCountry: "KE" });
  const international = savedBranchPhone({ ...body, phone: "+254712345678", phoneCountry: "US" });
  const spaced = savedBranchPhone({ ...body, phone: "+254 712-345-678", phoneCountry: "KE" });
  const prefixed = savedBranchPhone({ ...body, phone: "00 254 712 345 678", phoneCountry: "KE" });
  const digits = savedBranchPhone({ ...body, phone: "254712345678", phoneCountry: "KE" });
  assert.equal(local, "+254712345678");
  assert.equal(international, local);
  assert.equal(spaced, local);
  assert.equal(prefixed, local);
  assert.equal(digits, local);
  assert.equal(digits?.includes("254254"), false);
});

test("a business landline is accepted and a blank optional phone stays empty", () => {
  const landline = savedBranchPhone({ ...body, phone: "020 2211000", phoneCountry: "KE" });
  assert.equal(landline, "+254202211000");
  assert.deepEqual(normalizeBusinessPhone("  "), { ok: true, e164: null });
  const blank = createSubAgentSchema.safeParse({ ...body, phone: "   ", phoneCountry: "KE" });
  assert.equal(blank.success, false);
  assert.equal(branchCreateErrors({ ...body, phone: "" }, []).phone, "Enter the business phone.");
});

test("optional address fields do not block creation and invalid phone stays a field error", () => {
  const created = createSubAgentSchema.safeParse({
    ...body,
    phone: "0712 345 678",
    phoneCountry: "KE",
    addressLine2: "",
    region: "",
    postalCode: "",
  });
  assert.equal(created.success, true);
  if (created.success) {
    assert.equal(created.data.phone, "+254712345678");
    assert.equal("phoneCountry" in created.data, false);
  }
  const errors = branchCreateErrors({ ...body, phone: "123", phoneCountry: "KE", postalCode: "", region: "" }, []);
  assert.equal(errors.phone, "Enter a valid business phone.");
  assert.equal(errors.postalCode, undefined);
  assert.equal(errors.region, undefined);
  assert.deepEqual(Object.keys(errors), ["phone"]);
});

test("postal code stays optional and region follows published outlet rules", () => {
  const kenya = branchCreateFields({ copyMainAgentAddress: false, publishedRegions: ["Nairobi", "Mombasa"] });
  const uganda = branchCreateFields({ copyMainAgentAddress: false, publishedRegions: [] });
  const copied = branchCreateFields({ copyMainAgentAddress: true, publishedRegions: [] });
  assert.equal(kenya.find((field) => field.key === "postalCode")?.required, false);
  assert.equal(uganda.find((field) => field.key === "postalCode")?.required, false);
  assert.equal(kenya.find((field) => field.key === "postalCode")?.optional, true);
  assert.equal(kenya.find((field) => field.key === "region")?.required, true);
  assert.equal(uganda.find((field) => field.key === "region")?.required, false);
  assert.equal(uganda.find((field) => field.key === "region")?.optional, true);
  assert.equal(copied.find((field) => field.key === "addressLine1")?.required, false);
  assert.equal(copied.find((field) => field.key === "countryCode")?.required, false);
  assert.equal(copied.find((field) => field.key === "phone")?.required, true);
  assert.equal(copied.find((field) => field.key === "email")?.required, false);
  assert.equal(copied.find((field) => field.key === "email")?.optional, true);
  assert.equal(copied.find((field) => field.key === "administratorEmail")?.optional, true);
  const withoutEmail = createSubAgentSchema.safeParse({ ...body, email: "", administratorEmail: "  " });
  assert.equal(withoutEmail.success, true);
  assert.equal(
    branchRegionIssue("", ["Nairobi"]),
    "Enter the region. A published outlet rule for this country depends on a region.",
  );
  assert.equal(branchRegionIssue("Nairobi", ["Nairobi"]), null);
  assert.equal(branchRegionIssue("", []), null);
  const missingRegion = branchCreateErrors({ ...body, region: "" }, ["Nairobi"]);
  assert.equal(missingRegion.region?.includes("published outlet rule"), true);
  assert.equal(missingRegion.postalCode, undefined);
});

test("a missing city asks for a selection and is reported after the country", () => {
  assert.equal(branchCreateErrors({ ...body, locality: "" }, []).locality, "Select a city.");
  assert.equal(
    firstBranchField({ countryCode: "Select the operating country.", locality: "Select a city.", addressLine1: "Enter address line 1." }),
    "countryCode",
  );
  assert.equal(firstBranchField({ locality: "Select a city.", addressLine1: "Enter address line 1." }), "locality");
});
