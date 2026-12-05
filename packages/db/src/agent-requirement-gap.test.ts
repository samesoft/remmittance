import assert from "node:assert/strict";
import test from "node:test";
import { requirementGapMessage } from "./agent-setup";

const kenyaMain = {
  countryCode: "KE",
  countryName: "Kenya",
  entity: "MAIN_AGENT" as const,
  basis: "BUSINESS_REGISTRATION" as const,
  relationship: null,
  region: null,
};

test("a missing country rule names the fields Agent requirements must publish", () => {
  const message = requirementGapMessage({ ...kenyaMain, saved: [] });
  assert.match(message, /cannot be submitted/);
  assert.match(message, /Kenya \(KE\)/);
  assert.match(message, /one default with Country left blank, Entity Main agent, Basis Business registration, and Region left blank/);
  assert.match(message, /That default covers every country/);
  assert.match(message, /Nothing is saved for Kenya \(KE\)/);
  assert.match(message, /City and operating country are not part of this match/);
  assert.equal(message.includes("configuration_needed"), false);
});

test("a draft with the right shape says to publish it", () => {
  const message = requirementGapMessage({
    ...kenyaMain,
    saved: [
      {
        title: "Kenya main agent",
        status: "DRAFT",
        region: null,
        basis: "BUSINESS_REGISTRATION",
        entity: "MAIN_AGENT",
        relationship: null,
      },
    ],
  });
  assert.match(message, /"Kenya main agent" does not match because it is still a draft/);
});

test("a published regional rule does not match a blank region", () => {
  const message = requirementGapMessage({
    ...kenyaMain,
    saved: [
      {
        title: "Nairobi only",
        status: "PUBLISHED",
        region: "Nairobi",
        basis: "BUSINESS_REGISTRATION",
        entity: "MAIN_AGENT",
        relationship: null,
      },
    ],
  });
  assert.match(message, /Region is Nairobi, and this profile leaves Region blank/);
});

test("a sub-agent rule does not satisfy a main-agent profile", () => {
  const message = requirementGapMessage({
    ...kenyaMain,
    saved: [
      {
        title: "Kenya outlet",
        status: "PUBLISHED",
        region: null,
        basis: "OUTLET_OPERATION",
        entity: "SUB_AGENT",
        relationship: "BRANCH_OF_MAIN_AGENT",
      },
    ],
  });
  assert.match(message, /Entity is Sub-agent, not Main agent/);
  assert.match(message, /Basis is Outlet operation, not Business registration/);
  assert.match(message, /Legal relationship is Branch of the main agent, and a main-agent rule must leave it blank/);
});
