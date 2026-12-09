import assert from "node:assert/strict";
import test from "node:test";
import { createOpenAiExtractionProvider, readModelDocument } from "./openai-extraction";

test("a model reading fills the name and an unambiguous date", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "Amina",
    surname: "Hassan",
    date_of_birth: "1992-01-20",
    blurry: false,
  }));
  assert.equal(read.status, "extracted");
  assert.equal(value(read, "given_names"), "Amina");
  assert.equal(value(read, "surname"), "Hassan");
  assert.equal(value(read, "date_of_birth"), "1992-01-20");
});

test("a model reading fills the document number, issuing country, and expiry when they are printed", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "Amina",
    surname: "Hassan",
    date_of_birth: "1992-01-20",
    document_number: "AB 123456",
    issuing_country: "ke",
    expiry: "2030-01-02",
    blurry: false,
  }));
  assert.equal(value(read, "document_number"), "AB123456");
  assert.equal(value(read, "issuing_country"), "KE");
  assert.equal(value(read, "expiry"), "2030-01-02");
  assert.equal(value(read, "issuing_state"), "");
});

test("a passport name comes from the checked machine line, not a guessed spelling", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "ABDIJAZIZ",
    surname: "WAHELIE",
    date_of_birth: "1990-01-01",
    document_number: "WRONG",
    issuing_country: "CA",
    mrz: [
      "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
      "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
    ],
    blurry: false,
  }));
  assert.equal(read.status, "extracted");
  assert.equal(value(read, "given_names"), "ANNA MARIA");
  assert.equal(value(read, "surname"), "ERIKSSON");
  assert.equal(value(read, "document_number"), "L898902C3");
  assert.equal(value(read, "date_of_birth"), "1974-08-12");
});

test("a machine line that fails its check does not keep a guessed name", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "ABDIJAZIZ",
    surname: "WAHELIE",
    date_of_birth: "1990-01-01",
    mrz: [
      "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
      "L898902C36UTO7408123F1204159ZE184226B<<<<<10",
    ],
    blurry: false,
  }));
  assert.equal(read.status, "failed");
  assert.equal(value(read, "given_names"), "");
});

test("a printed state is kept and a missing state stays blank", () => {
  const printed = readModelDocument(JSON.stringify({
    given_names: "Amina",
    surname: "Hassan",
    date_of_birth: "1992-01-20",
    document_number: "AB123456",
    issuing_country: "US",
    issuing_state: "California",
    expiry: "2030-01-02",
    blurry: false,
  }));
  assert.equal(value(printed, "issuing_state"), "California");
  const blank = readModelDocument(JSON.stringify({
    given_names: "Amina",
    surname: "Hassan",
    date_of_birth: "1992-01-20",
    issuing_country: "CA",
    issuing_state: null,
    blurry: false,
  }));
  assert.equal(value(blank, "issuing_state"), "");
});

test("a document with no expiry leaves that date blank", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "Amina",
    surname: "Hassan",
    date_of_birth: "1992-01-20",
    document_number: "AB123456",
    issuing_country: "Kenya",
    expiry: null,
    blurry: false,
  }));
  assert.equal(value(read, "document_number"), "AB123456");
  assert.equal(value(read, "issuing_country"), "");
  assert.equal(value(read, "expiry"), "");
});

test("a numeric date that could be either order stays blank", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "Samir",
    surname: "Hassan",
    date_of_birth: "04/05/1990",
    blurry: false,
  }));
  assert.equal(value(read, "given_names"), "Samir");
  assert.equal(value(read, "surname"), "Hassan");
  assert.equal(value(read, "date_of_birth"), "");
});

test("an unreadable photo is blurry", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: null,
    surname: null,
    date_of_birth: null,
    blurry: true,
  }));
  assert.equal(read.status, "blurry");
  assert.deepEqual(read.fields, []);
});

test("the OpenAI reader sends the photo and maps the reply", async () => {
  const secret = "sk-test-key";
  let authorization = "";
  let sawImage = false;
  const provider = createOpenAiExtractionProvider({
    apiKey: secret,
    fetchImpl: async (_url, init) => {
      authorization = new Headers(init?.headers).get("authorization") ?? "";
      sawImage = String(init?.body).includes("data:image/jpeg;base64,");
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ given_names: "Amina", surname: "Hassan", date_of_birth: "1992-01-20", blurry: false }) } }],
      }), { status: 200 });
    },
  });
  const read = await provider.extract({
    documentType: "PASSPORT",
    fixtureKey: "",
    bytes: Buffer.from("photo"),
    contentType: "image/jpeg",
  });
  assert.equal(authorization, `Bearer ${secret}`);
  assert.equal(sawImage, true);
  assert.equal(read.status, "extracted");
  assert.equal(value(read, "surname"), "Hassan");
});

test("a refused OpenAI response does not fill the form", async () => {
  const provider = createOpenAiExtractionProvider({
    apiKey: "sk-test-key",
    fetchImpl: async () => new Response("no", { status: 401 }),
  });
  const read = await provider.extract({
    documentType: "PASSPORT",
    fixtureKey: "",
    bytes: Buffer.from("photo"),
    contentType: "image/jpeg",
  });
  assert.equal(read.status, "failed");
  assert.deepEqual(read.fields, []);
});

function value(read: ReturnType<typeof readModelDocument>, key: string): string {
  return read.fields.find((field) => field.fieldKey === key)?.value ?? "";
}
