import type { CaptureExtraction } from "@remit/db";
import type { DocumentExtractionProvider } from "./extraction";
import { readDocumentText } from "./document-text";

const instruction = [
  "Read the identity document in the photo.",
  "Reply with JSON only, using the keys given_names, surname, date_of_birth, document_number, issuing_country, issuing_state, expiry, mrz, and blurry.",
  "mrz is the passport machine-readable lines when they are visible: two strings, each exactly 44 characters, using only A-Z, 0-9, and <.",
  "Copy every MRZ character as printed. Do not correct, insert, or remove a letter.",
  "given_names and surname are copied from that MRZ. Do not take them from the larger printed name.",
  "If the document has no MRZ, mrz is null, and given_names is the given name exactly as printed with no added letters.",
  "surname is the family name.",
  "date_of_birth is YYYY-MM-DD when both the day and the month are clear.",
  "document_number is the document number as printed.",
  "issuing_country is the ISO 3166-1 alpha-2 code of the country that issued the document.",
  "issuing_state is the state, province, or region printed as the place of issue. If the document has none, issuing_state is null.",
  "expiry is YYYY-MM-DD when an expiry date is printed and both the day and the month are clear. If the document has no expiry date, expiry is null.",
  "If a numeric date could be read as either day-first or month-first, that date is null.",
  "blurry is true only when the photo is too unclear to read a name.",
  "Use null for any value you cannot read. Do not guess.",
].join(" ");

export function readModelDocument(content: string): CaptureExtraction {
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
  const zone = passportZone(body.mrz);
  if (zone) {
    const checked = readDocumentText(zone);
    if (checked.status !== "extracted") {
      return { status: "failed", fields: [] };
    }
    const locked = new Set(["given_names", "surname", "date_of_birth", "document_number", "expiry"]);
    const extra = documentFields(body).filter((field) => !locked.has(field.fieldKey));
    return { status: "extracted", fields: [...checked.fields, ...extra] };
  }
  const lines = [
    labeled("Given names", body.given_names),
    labeled("Surname", body.surname),
    labeled("Date of birth", body.date_of_birth),
  ].filter((line) => line.length > 0);
  const read = readDocumentText(lines.join("\n"));
  if (read.status === "extracted") {
    return { status: "extracted", fields: [...read.fields, ...documentFields(body)] };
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
            response_format: { type: "json_object" },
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
        return readModelDocument(content);
      } catch {
        return { status: "failed", fields: [] };
      }
    },
  };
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

function documentFields(body: Record<string, unknown>): CaptureExtraction["fields"] {
  const fields: CaptureExtraction["fields"] = [];
  const number = compactNumber(body.document_number);
  if (number) {
    fields.push({ fieldKey: "document_number", value: number, confidence: "high" });
  }
  const country = text(body.issuing_country)?.toUpperCase() ?? "";
  if (/^[A-Z]{2}$/.test(country)) {
    fields.push({ fieldKey: "issuing_country", value: country, confidence: "high" });
  }
  const state = issuingState(body.issuing_state);
  if (state) {
    fields.push({ fieldKey: "issuing_state", value: state, confidence: "high" });
  }
  const expiry = isoDate(text(body.expiry) ?? "");
  if (expiry) {
    fields.push({ fieldKey: "expiry", value: expiry, confidence: "high" });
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
