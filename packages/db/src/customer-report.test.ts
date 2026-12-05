import assert from "node:assert/strict";
import test from "node:test";
import { prepareCustomerEdit, prepareCustomerReport } from "./customer-report";

test("a name search uses the start of the first or last name", () => {
  const prepared = prepareCustomerReport({ name: "Hassan" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.deepEqual(prepared.value.name, { kind: "either", prefix: "hassan" });
  }
});

test("two names match the start of the first name and the last name", () => {
  const prepared = prepareCustomerReport({ name: "Amina Hassan" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.deepEqual(prepared.value.name, { kind: "both", given: "amina", family: "hassan" });
  }
});

test("a one-letter name is rejected so the report does not scan every customer", () => {
  const prepared = prepareCustomerReport({ name: "A" });
  assert.deepEqual(prepared, { status: "invalid", field: "name" });
});

test("a mobile search matches the start of the number", () => {
  const prepared = prepareCustomerReport({ mobile: "1612 229" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.equal(prepared.value.mobilePrefix, "+1612229%");
  }
});

test("a short mobile number is rejected", () => {
  const prepared = prepareCustomerReport({ mobile: "12" });
  assert.deepEqual(prepared, { status: "invalid", field: "mobile" });
});

test("a country filter is a two-letter code", () => {
  const prepared = prepareCustomerReport({ country: "ke" });
  assert.equal(prepared.status, "ok");
  if (prepared.status === "ok") {
    assert.equal(prepared.value.country, "KE");
  }
  assert.deepEqual(prepareCustomerReport({ country: "Kenya" }), { status: "invalid", field: "country" });
});

test("editing a customer requires a name and a country", () => {
  assert.deepEqual(
    prepareCustomerEdit({ givenName: "Sahra", middleName: "", familyName: "Wahelie", residenceCountry: "so" }),
    { status: "ok", value: { givenName: "Sahra", middleName: null, familyName: "Wahelie", residenceCountry: "SO" } },
  );
  assert.deepEqual(
    prepareCustomerEdit({ givenName: "Sahra", middleName: null, familyName: "Wahelie", residenceCountry: "" }),
    { status: "invalid", field: "residenceCountry" },
  );
  assert.deepEqual(
    prepareCustomerEdit({ givenName: " ", middleName: null, familyName: "Wahelie", residenceCountry: "SO" }),
    { status: "invalid", field: "givenName" },
  );
});
