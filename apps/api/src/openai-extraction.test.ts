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
  assert.equal(read.fields.find((field) => field.fieldKey === "given_names")?.confidence, "missing");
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

test("a printed given name is kept when the machine line disagrees by one letter", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "MARIAM",
    surname: "HASSAN",
    date_of_birth: "1990-01-01",
    document_number: "L898902C3",
    issuing_country: "CA",
    issuing_authority: "OTTAWA",
    issuing_region: "OTTAWA",
    mrz: [
      "P<UTOHASSAN<<MARIAN<<<<<<<<<<<<<<<<<<<<<<<<<",
      "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
    ],
    blurry: false,
  }), "PASSPORT");
  assert.equal(read.status, "extracted");
  assert.equal(value(read, "given_names"), "MARIAM");
  assert.equal(read.fields.find((field) => field.fieldKey === "given_names")?.source, "printed_text");
  assert.equal(read.fields.find((field) => field.fieldKey === "given_names")?.confidence, "ambiguous");
  assert.equal(read.givenNameReview?.machine, "MARIAN");
  assert.equal(read.givenNameReview?.reason, "mismatch");
  assert.equal(read.fields.some((field) => field.value === "MARIAN"), false);
  assert.equal(value(read, "surname"), "HASSAN");
  assert.equal(value(read, "document_number"), "L898902C3");
  assert.equal(value(read, "date_of_birth"), "1974-08-12");
  assert.equal(value(read, "issuing_state"), "");
});

test("MARY ANN is kept as two given names", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "MARY ANN",
    surname: "HASSAN",
    mrz: [
      "P<UTOHASSAN<<MARY<ANN<<<<<<<<<<<<<<<<<<<<<<<",
      "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
    ],
    blurry: false,
  }), "PASSPORT");
  assert.equal(value(read, "given_names"), "MARY ANN");
  assert.equal(read.givenNameReview?.needsReview, false);
  assert.equal(read.fields.filter((field) => field.fieldKey === "given_names").length, 1);
});

test("a surname printed above the given names is not left in the given-name field", () => {
  const line = "P<UTONALEDI<<THABO<<<<<<<<<<<<<<<<<<<<<<<<<<";
  assert.equal(line.length, 44);
  const read = readModelDocument(JSON.stringify({
    given_names: "NALEDIY",
    surname: "THABOX",
    mrz: [line, "L898902C36UTO7408122F1204159ZE184226B<<<<<10"],
    blurry: false,
  }), "PASSPORT");
  assert.equal(value(read, "given_names"), "THABO");
  assert.equal(value(read, "surname"), "NALEDI");
  assert.equal(read.fields.some((field) => field.value === "NALEDIY" || field.value === "THABOX"), false);
  assert.equal(read.givenNameReview?.needsReview, true);
  assert.equal(read.givenNameReview?.reason, "mismatch");
});

test("José keeps the printed accent beside a JOSE machine line", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "José",
    surname: "ALVAREZ",
    mrz: [
      "P<UTOALVAREZ<<JOSE<<<<<<<<<<<<<<<<<<<<<<<<<<",
      "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
    ],
    blurry: false,
  }), "PASSPORT");
  assert.equal(value(read, "given_names"), "José");
  assert.equal(read.givenNameReview?.machine, "JOSE");
  assert.equal(read.givenNameReview?.needsReview, false);
  assert.equal(read.fields.find((field) => field.fieldKey === "given_names")?.confidence, "missing");
});

test("a blurry passport does not invent a given name from the machine line", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "MARIAM",
    surname: "HASSAN",
    mrz: [
      "P<UTOHASSAN<<MARIAM<<<<<<<<<<<<<<<<<<<<<<<<<",
      "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
    ],
    blurry: true,
  }), "PASSPORT");
  assert.equal(read.status, "blurry");
  assert.equal(value(read, "given_names"), "");
  assert.equal(read.givenNameReview?.printed, null);
  assert.equal(read.givenNameReview?.reason, "unreadable");
});

test("a printed number that disagrees with the machine line needs review", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "ANNA MARIA",
    surname: "ERIKSSON",
    document_number: "L898902C8",
    mrz: [
      "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<",
      "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
    ],
    blurry: false,
  }), "PASSPORT");
  assert.equal(read.status, "extracted");
  assert.equal(value(read, "document_number"), "");
  assert.equal(read.conflicts?.[0]?.fieldKey, "document_number");
  assert.equal(value(read, "given_names"), "ANNA MARIA");
});

test("a passport issuing office is not stored as a state", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "LENA",
    surname: "BERG",
    date_of_birth: "1992-01-20",
    issuing_authority: "OTTAWA",
    issuing_region: "OTTAWA",
    issuing_country: "CA",
    nationality: "CAN",
    place_of_birth: "OTTAWA",
    blurry: false,
  }), "PASSPORT");
  assert.equal(value(read, "issuing_state"), "");
  assert.equal(read.fields.some((field) => field.value === "OTTAWA"), false);
  assert.equal(value(read, "given_names"), "LENA");
});

test("a machine line that fails its check does not keep a guessed name", () => {
  const read = readModelDocument(JSON.stringify({
    given_names: "LENAJ",
    surname: "BERG",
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
      const sent = JSON.parse(String(init?.body)) as { response_format?: { type?: string; json_schema?: { strict?: boolean } } };
      sawImage = String(init?.body).includes("data:image/jpeg;base64,");
      assert.equal(sent.response_format?.type, "json_schema");
      assert.equal(sent.response_format?.json_schema?.strict, true);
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
