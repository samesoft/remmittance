import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { compareGivenNames } from "@remit/contracts";
import type { CaptureExtraction, CaptureField } from "@remit/db";
import Tesseract from "tesseract.js";
import { inspectPassportMrz, labeledGivenName, readDocumentText } from "./document-text";

const require = createRequire(import.meta.url);
const trainedEnglish = require("@tesseract.js-data/eng") as { langPath: string };

export type DocumentExtractionProvider = {
  extract(input: { documentType: string; fixtureKey: string; bytes: Buffer; contentType: string }): Promise<CaptureExtraction>;
};

const supported = new Set(["given_names", "surname", "date_of_birth", "document_number", "issuing_country", "expiry"]);

type FixtureField = {
  fieldKey: string;
  value: string | null;
  confidence: CaptureField["confidence"];
};

const fixtures: Record<string, { status: CaptureExtraction["status"]; fields: FixtureField[] }> = {
  "multiword-given": {
    status: "extracted",
    fields: [
      { fieldKey: "given_names", value: "Ana Lucía", confidence: "high" },
      { fieldKey: "surname", value: "Mwangi", confidence: "high" },
      { fieldKey: "date_of_birth", value: "1990-03-15", confidence: "high" },
      { fieldKey: "document_number", value: "ZX998877", confidence: "high" },
      { fieldKey: "issuing_country", value: "KE", confidence: "high" },
      { fieldKey: "expiry", value: "2030-01-01", confidence: "high" },
      { fieldKey: "employer_name", value: "Northwind", confidence: "high" },
      { fieldKey: "nationality", value: "KE", confidence: "high" },
      { fieldKey: "residence", value: "Nairobi", confidence: "high" },
    ],
  },
  "accented-name": {
    status: "extracted",
    fields: [
      { fieldKey: "given_names", value: "José", confidence: "high" },
      { fieldKey: "surname", value: "Álvarez López", confidence: "high" },
      { fieldKey: "date_of_birth", value: "1988-11-02", confidence: "high" },
      { fieldKey: "document_number", value: "ZX998877", confidence: "high" },
      { fieldKey: "issuing_country", value: "ES", confidence: "high" },
      { fieldKey: "expiry", value: "2031-11-02", confidence: "high" },
    ],
  },
  "unclear-surname": {
    status: "extracted",
    fields: [
      { fieldKey: "given_names", value: "Amina", confidence: "high" },
      { fieldKey: "surname", value: null, confidence: "low" },
      { fieldKey: "date_of_birth", value: "1992-01-20", confidence: "high" },
      { fieldKey: "document_number", value: "ZX998877", confidence: "low" },
      { fieldKey: "issuing_country", value: "KE", confidence: "high" },
      { fieldKey: "expiry", value: "2029-01-20", confidence: "high" },
    ],
  },
  "ambiguous-date": {
    status: "extracted",
    fields: [
      { fieldKey: "given_names", value: "Samir", confidence: "high" },
      { fieldKey: "surname", value: "Hassan", confidence: "high" },
      { fieldKey: "date_of_birth", value: "04/05/1990", confidence: "ambiguous" },
      { fieldKey: "document_number", value: "ZX998877", confidence: "high" },
      { fieldKey: "issuing_country", value: "GB", confidence: "high" },
      { fieldKey: "expiry", value: "2030-05-04", confidence: "high" },
    ],
  },
  "ocr-failure": { status: "failed", fields: [] },
  blurry: { status: "blurry", fields: [] },
  "unsupported-layout": { status: "unsupported_layout", fields: [] },
};

export function createFakeExtractionProvider(): DocumentExtractionProvider {
  return {
    async extract(input) {
      const fixture = fixtures[input.fixtureKey];
      if (!fixture) {
        return { status: "failed", fields: [] };
      }
      return {
        status: fixture.status,
        fields: fixture.fields.flatMap((field) => {
          if (!supported.has(field.fieldKey)) {
            return [];
          }
          const ambiguousDate = field.fieldKey === "date_of_birth" && (field.confidence === "ambiguous" || (field.value !== null && field.value.includes("/")));
          return [{
            fieldKey: field.fieldKey as CaptureField["fieldKey"],
            value: ambiguousDate ? null : field.value,
            confidence: ambiguousDate ? "ambiguous" : field.confidence,
          }];
        }),
      };
    },
  };
}

export function createUnavailableExtractionProvider(): DocumentExtractionProvider {
  return {
    async extract() {
      return { status: "failed", fields: [] };
    },
  };
}

let worker: Tesseract.Worker | null = null;
let queue: Promise<void> = Promise.resolve();

export function createTesseractExtractionProvider(): DocumentExtractionProvider {
  return {
    async extract(input) {
      if (!input.contentType.startsWith("image/")) {
        return { status: "failed", fields: [] };
      }
      try {
        const text = await recognize(input.bytes);
        const read = readDocumentText(text);
        if (input.documentType !== "PASSPORT") {
          return read;
        }
        return passportGivenReading(read, text);
      } catch {
        return { status: "failed", fields: [] };
      }
    },
  };
}

function passportGivenReading(read: CaptureExtraction, text: string): CaptureExtraction {
  const machine = inspectPassportMrz(text);
  const review = compareGivenNames(labeledGivenName(text), machine.zoneFound ? machine.givenNames : null, {
    mrzPresent: machine.zoneFound,
    incomplete: machine.zoneFound && machine.incomplete,
    ambiguous: machine.ambiguousSplit,
  });
  const fields = read.fields.filter((field) => field.fieldKey !== "given_names");
  if (review.printed) {
    fields.unshift({
      fieldKey: "given_names",
      value: review.printed,
      confidence: review.needsReview ? "ambiguous" : "high",
      source: "printed_text",
    });
  }
  return {
    status: fields.length > 0 ? "extracted" : read.status,
    fields,
    givenNameReview: machine.zoneFound || review.printed ? review : undefined,
  };
}

function recognize(bytes: Buffer): Promise<string> {
  const run = queue.then(async () => {
    worker ??= await Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
      langPath: trainedEnglish.langPath,
      gzip: true,
      cachePath: tmpdir(),
    });
    const result = await worker.recognize(bytes);
    return result.data.text;
  });
  queue = run.then(() => undefined, async () => {
    const failed = worker;
    worker = null;
    await failed?.terminate();
  }).then(() => undefined, () => undefined);
  return run;
}
