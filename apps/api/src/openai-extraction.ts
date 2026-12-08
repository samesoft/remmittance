import type { CaptureExtraction } from "@remit/db";
import type { DocumentExtractionProvider } from "./extraction";
import { readDocumentText } from "./document-text";

const instruction = [
  "Read the identity document in the photo.",
  "Reply with JSON only, using the keys given_names, surname, date_of_birth, and blurry.",
  "given_names is the given names as printed, including a middle name when it is printed with them.",
  "surname is the family name.",
  "date_of_birth is YYYY-MM-DD when both the day and the month are clear.",
  "If a numeric date could be read as either day-first or month-first, date_of_birth is null.",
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
  const lines = [
    labeled("Given names", body.given_names),
    labeled("Surname", body.surname),
    labeled("Date of birth", body.date_of_birth),
  ].filter((line) => line.length > 0);
  const read = readDocumentText(lines.join("\n"));
  if (read.status === "extracted") {
    return read;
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
