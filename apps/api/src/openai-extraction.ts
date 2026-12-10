import { compareGivenNames, verbatimGivenName } from "@remit/contracts";
import type { CaptureExtraction, CaptureField } from "@remit/db";
import type { DocumentExtractionProvider } from "./extraction";
import { alignPassportNames, inspectPassportMrz, readDocumentText } from "./document-text";

const instruction = [
  "Read the identity document in the photo.",
  "Use null for any value you cannot read. Do not guess, and do not invent a letter.",
  "mrz is the passport machine-readable lines when they are visible: two strings, each exactly 44 characters, using only A-Z, 0-9, and <.",
  "Copy every MRZ character as printed.",
  "given_names is only the line labeled Given names, copied exactly, including every word. Do not split it, do not add a middle name, and do not add a letter.",
  "middle_name is a separate middle name only when the document prints one. Otherwise middle_name is null.",
  "surname is only the line labeled Surname, copied exactly, even when that line is printed above the given names. Do not add a letter.",
  "date_of_birth and expiry are YYYY-MM-DD when both the day and the month are clear, otherwise null.",
  "If a numeric date could be read as either day-first or month-first, that date is null.",
  "document_number is the document number as printed.",
  "issuing_country is the ISO 3166-1 alpha-2 code of the country that issued the document, or null.",
  "issuing_authority is the office or city that issued a passport, such as the place of issue. It is not a state or province.",
  "issuing_region is a state or province printed as the holder's address or on a licence. A passport issuing office is not an issuing_region. If the document has none, issuing_region is null.",
  "nationality and place_of_birth are copied only when printed, and they are not an address.",
  "blurry is true only when the photo is too unclear to read a name.",
].join(" ");

const extractionSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    given_names: { type: ["string", "null"] },
    surname: { type: ["string", "null"] },
    middle_name: { type: ["string", "null"] },
    date_of_birth: { type: ["string", "null"] },
    document_number: { type: ["string", "null"] },
    issuing_country: { type: ["string", "null"] },
    issuing_authority: { type: ["string", "null"] },
    issuing_region: { type: ["string", "null"] },
    expiry: { type: ["string", "null"] },
    nationality: { type: ["string", "null"] },
    place_of_birth: { type: ["string", "null"] },
    mrz: { type: ["array", "null"], items: { type: "string" } },
    blurry: { type: "boolean" },
  },
  required: [
    "given_names",
    "surname",
    "middle_name",
    "date_of_birth",
    "document_number",
    "issuing_country",
    "issuing_authority",
    "issuing_region",
    "expiry",
    "nationality",
    "place_of_birth",
    "mrz",
    "blurry",
  ],
};

export function readModelDocument(content: string, documentType = "OTHER"): CaptureExtraction {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  } catch {
    return { status: "failed", fields: [] };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { status: "failed", fields: [] };
  }
  const body = parsed as Record<string, unknown>;
  const passport = documentType === "PASSPORT";
  if (passport) {
    return readPassportModel(body);
  }
  const zone = passportZone(body.mrz);
  if (zone) {
    const checked = readDocumentText(zone);
    if (checked.status !== "extracted") {
      return { status: "failed", fields: [] };
    }
    const visualNumber = compactNumber(body.document_number);
    const machineNumber = checked.fields.find((field) => field.fieldKey === "document_number")?.value ?? null;
    const conflicts: CaptureExtraction["conflicts"] = [];
    let machineFields = markSource(checked.fields, "passport_mrz");
    if (machineNumber && visualNumber && machineNumber !== visualNumber) {
      machineFields = machineFields.filter((field) => field.fieldKey !== "document_number");
      conflicts.push({
        fieldKey: "document_number",
        values: [
          { value: machineNumber, source: "passport_mrz" },
          { value: visualNumber, source: "printed_text" },
        ],
      });
    }
    const locked = new Set(["given_names", "surname", "date_of_birth", "expiry"]);
    if (machineNumber || conflicts.length > 0) {
      locked.add("document_number");
    }
    const extra = documentFields(body, false).filter((field) => !locked.has(field.fieldKey));
    return { status: "extracted", fields: [...machineFields, ...extra], conflicts };
  }
  const lines = [
    labeled("Given names", body.given_names),
    labeled("Surname", body.surname),
    labeled("Date of birth", body.date_of_birth),
  ].filter((line) => line.length > 0);
  const read = readDocumentText(lines.join("\n"));
  if (read.status === "extracted") {
    return {
      status: "extracted",
      fields: [...unverified(read.fields, "printed_text"), ...documentFields(body, false)],
    };
  }
  if (body.blurry === true) {
    return { status: "blurry", fields: [] };
  }
  return { status: "failed", fields: [] };
}

export function createOpenAiExtractionProvider(options: {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
}): DocumentExtractionProvider {
  const model = options.model?.trim() || "gpt-4o-mini";
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async extract(input) {
      if (!input.contentType.startsWith("image/")) {
        return { status: "failed", fields: [] };
      }
      try {
        const response = await fetchImpl("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model,
            temperature: 0,
            response_format: {
              type: "json_schema",
              json_schema: { name: "document_reading", strict: true, schema: extractionSchema },
            },
            messages: [
              { role: "system", content: instruction },
              {
                role: "user",
                content: [
                  { type: "text", text: "Read this document." },
                  {
                    type: "image_url",
                    image_url: {
                      url: `data:${input.contentType};base64,${input.bytes.toString("base64")}`,
                      detail: "high",
                    },
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(25_000),
        });
        if (!response.ok) {
          return { status: "failed", fields: [] };
        }
        const payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
        const content = payload.choices?.[0]?.message?.content;
        if (typeof content !== "string") {
          return { status: "failed", fields: [] };
        }
        return readModelDocument(content, input.documentType);
      } catch {
        return { status: "failed", fields: [] };
      }
    },
  };
}

function readPassportModel(body: Record<string, unknown>): CaptureExtraction {
  const zone = passportZone(body.mrz);
  const machine = zone
    ? inspectPassportMrz(zone)
    : { zoneFound: false, givenNames: null, surname: null, incomplete: false, ambiguousSplit: false };
  const mrzUsable = machine.zoneFound && !machine.incomplete && !machine.ambiguousSplit;
  const aligned = alignPassportNames({
    printedGiven: verbatimGivenName(body.given_names),
    printedSurname: verbatimGivenName(body.surname),
    machineGiven: mrzUsable ? machine.givenNames : null,
    machineSurname: mrzUsable ? machine.surname : null,
  });
  const review = compareGivenNames(aligned.given, machine.zoneFound ? machine.givenNames : null, {
    mrzPresent: machine.zoneFound,
    incomplete: machine.zoneFound && machine.incomplete,
    ambiguous: machine.ambiguousSplit,
  });
  if (aligned.substituted) {
    review.needsReview = true;
    review.reason = review.reason ?? "mismatch";
  }
  if (body.blurry === true) {
    return { status: "blurry", fields: [], givenNameReview: { ...review, printed: null, needsReview: true, reason: "unreadable" } };
  }
  const printed = readPrinted(body, true);
  let fields = printed.fields.filter((field) => field.fieldKey !== "given_names");
  let conflicts = printed.conflicts;
  if (zone) {
    const checked = readDocumentText(zone);
    if (checked.status === "extracted") {
      const visualNumber = compactNumber(body.document_number);
      const machineNumber = checked.fields.find((field) => field.fieldKey === "document_number")?.value ?? null;
      conflicts = [];
      let machineFields = markSource(checked.fields, "passport_mrz").filter((field) => field.fieldKey !== "given_names");
      if (machineNumber && visualNumber && machineNumber !== visualNumber) {
        machineFields = machineFields.filter((field) => field.fieldKey !== "document_number");
        conflicts.push({
          fieldKey: "document_number",
          values: [
            { value: machineNumber, source: "passport_mrz" },
            { value: visualNumber, source: "printed_text" },
          ],
        });
      }
      const locked = new Set(["surname", "date_of_birth", "expiry"]);
      if (machineNumber || conflicts.length > 0) {
        locked.add("document_number");
      }
      const extra = documentFields(body, true).filter((field) => !locked.has(field.fieldKey));
      fields = [...machineFields, ...extra];
    }
  }
  if (aligned.swapped && aligned.surname) {
    const surname = fields.find((field) => field.fieldKey === "surname");
    const source = aligned.substituted ? "passport_mrz" as const : "printed_text" as const;
    if (surname) {
      surname.value = aligned.surname;
      surname.source = source;
    } else {
      fields.push({ fieldKey: "surname", value: aligned.surname, confidence: "missing", source });
    }
  }
  if (review.printed) {
    fields = [{
      fieldKey: "given_names",
      value: review.printed,
      confidence: review.needsReview ? "ambiguous" : "missing",
      source: aligned.substituted ? "passport_mrz" : "printed_text",
    }, ...fields.filter((field) => field.fieldKey !== "given_names")];
  }
  if (fields.length === 0) {
    return { status: "failed", fields: [], givenNameReview: review };
  }
  return { status: "extracted", fields, conflicts, givenNameReview: review };
}

function readPrinted(body: Record<string, unknown>, passport: boolean): CaptureExtraction {
  const lines = [
    labeled("Given names", body.given_names),
    labeled("Surname", body.surname),
    labeled("Date of birth", body.date_of_birth),
  ].filter((line) => line.length > 0);
  const read = readDocumentText(lines.join("\n"));
  if (read.status === "extracted") {
    return {
      status: "extracted",
      fields: [...unverified(read.fields, "printed_text"), ...documentFields(body, passport)],
    };
  }
  const extra = documentFields(body, passport);
  if (extra.length > 0) {
    return { status: "extracted", fields: extra };
  }
  return { status: "failed", fields: [] };
}

function passportZone(value: unknown): string | null {
  const raw = Array.isArray(value) ? value.map((line) => text(line) ?? "").join("\n") : text(value) ?? "";
  const lines = raw
    .toUpperCase()
    .split(/\r?\n/)
    .map((line) => line.replace(/[^A-Z0-9<]/g, ""))
    .filter((line) => line.length === 44);
  if (!lines.some((line) => line.startsWith("P<")) || lines.length < 2) {
    return null;
  }
  return lines.join("\n");
}

function markSource(fields: CaptureField[], source: CaptureField["source"]): CaptureField[] {
  return fields.map((field) => ({
    ...field,
    source,
    confidence: field.fieldKey === "given_names" || field.fieldKey === "surname" ? "missing" : field.confidence,
  }));
}

function unverified(fields: CaptureField[], source: CaptureField["source"]): CaptureField[] {
  return fields.map((field) => ({ ...field, source, confidence: "missing" }));
}

function documentFields(body: Record<string, unknown>, passport: boolean): CaptureExtraction["fields"] {
  const fields: CaptureExtraction["fields"] = [];
  const number = compactNumber(body.document_number);
  if (number) {
    fields.push({ fieldKey: "document_number", value: number, confidence: "missing", source: "printed_text" });
  }
  const country = text(body.issuing_country)?.toUpperCase() ?? "";
  if (/^[A-Z]{2}$/.test(country)) {
    fields.push({ fieldKey: "issuing_country", value: country, confidence: "missing", source: "printed_text" });
  }
  const region = passport ? null : issuingState(body.issuing_region ?? body.issuing_state);
  if (region) {
    fields.push({ fieldKey: "issuing_state", value: region, confidence: "missing", source: "printed_text" });
  }
  const expiry = isoDate(text(body.expiry) ?? "");
  if (expiry) {
    fields.push({ fieldKey: "expiry", value: expiry, confidence: "missing", source: "printed_text" });
  }
  return fields;
}

function issuingState(value: unknown): string | null {
  const raw = text(value)?.replace(/\s+/g, " ") ?? "";
  return /^[A-Za-z][A-Za-z .'-]{1,39}$/.test(raw) ? raw : null;
}

function compactNumber(value: unknown): string | null {
  const raw = text(value);
  if (!raw) {
    return null;
  }
  const compact = raw.replace(/[\s-]/g, "");
  return /^[A-Za-z0-9]{4,32}$/.test(compact) ? compact : null;
}

function isoDate(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return value;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") {
    return null;
  }
  return trimmed;
}

function labeled(label: string, value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") {
    return "";
  }
  return `${label}: ${trimmed}`;
}
