import { compareGivenNames } from "./given-name";

export const readingSources = ["printed_text", "passport_mrz", "licence_barcode", "manual"] as const;
export type ReadingSource = (typeof readingSources)[number];

export const documentFieldKeys = [
  "given_names",
  "surname",
  "middle_name",
  "date_of_birth",
  "document_number",
  "issuing_country",
  "issuing_authority",
  "issuing_region",
  "issuing_state",
  "expiry",
  "nationality",
  "place_of_birth",
] as const;
export type DocumentFieldKey = (typeof documentFieldKeys)[number];

export const documentTypes = ["PASSPORT", "NATIONAL_ID", "RESIDENCE_PERMIT", "DRIVING_LICENCE", "OTHER"] as const;
export type DocumentKind = (typeof documentTypes)[number];

/** These document facts are never copied onto residence state, city, or country. */
export const blockedCustomerAutofill = [
  "issuing_authority",
  "issuing_region",
  "issuing_state",
  "place_of_birth",
  "nationality",
  "issuing_country",
] as const;

const profileAllowlist: Record<DocumentKind, ReadonlyArray<DocumentFieldKey>> = {
  PASSPORT: ["given_names", "surname", "middle_name", "date_of_birth"],
  NATIONAL_ID: ["given_names", "surname", "middle_name", "date_of_birth"],
  RESIDENCE_PERMIT: ["given_names", "surname", "middle_name", "date_of_birth"],
  DRIVING_LICENCE: ["given_names", "surname", "middle_name", "date_of_birth"],
  OTHER: ["given_names", "surname", "middle_name", "date_of_birth"],
};

export type ReadField = {
  key: DocumentFieldKey;
  value: string | null;
  source: ReadingSource;
};

export type DocumentReading = {
  documentType: DocumentKind;
  status: "extracted" | "failed" | "blurry" | "unsupported_layout";
  fields: ReadField[];
};

export type FieldConflict = {
  key: DocumentFieldKey;
  values: Array<{ value: string; source: ReadingSource }>;
};

export type CustomerProfile = {
  verified: boolean;
  givenName: string | null;
  middleName: string | null;
  familyName: string | null;
  dateOfBirth: string | null;
  residenceCountry: string | null;
  residenceRegion: string | null;
  residenceState: string | null;
  nationality: string | null;
};

export type DocumentFacts = {
  documentNumber: string | null;
  issuingCountry: string | null;
  issuingAuthority: string | null;
  issuingRegion: string | null;
  expiry: string | null;
};

export type ProfileSuggestion = {
  profile: CustomerProfile;
  document: DocumentFacts;
  conflicts: FieldConflict[];
  needsReview: boolean;
};

export function emptyCustomerProfile(): CustomerProfile {
  return {
    verified: false,
    givenName: null,
    middleName: null,
    familyName: null,
    dateOfBirth: null,
    residenceCountry: null,
    residenceRegion: null,
    residenceState: null,
    nationality: null,
  };
}

export function emptyDocumentFacts(): DocumentFacts {
  return {
    documentNumber: null,
    issuingCountry: null,
    issuingAuthority: null,
    issuingRegion: null,
    expiry: null,
  };
}

/** A reading is a suggestion. It does not verify a customer or fill residence from the document. */
export function suggestProfile(reading: DocumentReading, existing: CustomerProfile): ProfileSuggestion {
  const conflicts = conflicting(reading);
  if (existing.verified || reading.status !== "extracted") {
    return {
      profile: existing,
      document: emptyDocumentFacts(),
      conflicts: [],
      needsReview: false,
    };
  }
  const allowed = new Set(profileAllowlist[reading.documentType]);
  const nameConflicts = reading.documentType === "PASSPORT"
    ? conflicts.filter((conflict) => conflict.key !== "given_names")
    : conflicts;
  const givenCheck = reading.documentType === "PASSPORT" ? passportGivenName(reading) : null;
  const given = givenCheck
    ? givenCheck.printed
    : allowed.has("given_names") ? agreed(reading, "given_names", nameConflicts) : null;
  const middle = allowed.has("middle_name") ? agreed(reading, "middle_name", nameConflicts) : null;
  return {
    profile: {
      verified: false,
      givenName: given,
      middleName: middle,
      familyName: allowed.has("surname") ? agreed(reading, "surname", nameConflicts) : null,
      dateOfBirth: allowed.has("date_of_birth") ? agreed(reading, "date_of_birth", nameConflicts) : null,
      residenceCountry: existing.residenceCountry,
      residenceRegion: existing.residenceRegion,
      residenceState: existing.residenceState,
      nationality: existing.nationality,
    },
    document: {
      documentNumber: agreed(reading, "document_number", conflicts),
      issuingCountry: agreed(reading, "issuing_country", conflicts),
      issuingAuthority: authority(reading, conflicts),
      issuingRegion: reading.documentType === "PASSPORT" ? null : agreed(reading, "issuing_region", conflicts) ?? agreed(reading, "issuing_state", conflicts),
      expiry: agreed(reading, "expiry", conflicts),
    },
    conflicts: nameConflicts,
    needsReview: nameConflicts.length > 0 || givenCheck?.needsReview === true,
  };
}

function passportGivenName(reading: DocumentReading): { printed: string | null; needsReview: boolean } | null {
  const printed = reading.fields.find((field) => field.key === "given_names" && field.source === "printed_text");
  const machine = reading.fields.find((field) => field.key === "given_names" && field.source === "passport_mrz");
  if (!printed && !machine) {
    return null;
  }
  const review = compareGivenNames(printed?.value ?? null, machine?.value ?? null, {
    mrzPresent: Boolean(machine),
    incomplete: false,
    ambiguous: false,
  });
  return { printed: review.printed, needsReview: review.needsReview };
}

function authority(reading: DocumentReading, conflicts: FieldConflict[]): string | null {
  const printed = agreed(reading, "issuing_authority", conflicts);
  if (printed) {
    return printed;
  }
  if (reading.documentType !== "PASSPORT") {
    return null;
  }
  return agreed(reading, "issuing_state", conflicts);
}

function conflicting(reading: DocumentReading): FieldConflict[] {
  const keys = new Set(reading.fields.map((field) => field.key));
  const conflicts: FieldConflict[] = [];
  for (const key of keys) {
    const values = present(reading, key);
    const distinct = [...new Map(values.map((item) => [item.value, item])).values()];
    if (distinct.length > 1) {
      conflicts.push({ key, values: distinct });
    }
  }
  return conflicts;
}

function agreed(reading: DocumentReading, key: DocumentFieldKey, conflicts: FieldConflict[]): string | null {
  if (conflicts.some((conflict) => conflict.key === key)) {
    return null;
  }
  return present(reading, key)[0]?.value ?? null;
}

function present(reading: DocumentReading, key: DocumentFieldKey): Array<{ value: string; source: ReadingSource }> {
  return reading.fields.flatMap((field) => {
    if (field.key !== key || !readingSources.includes(field.source)) {
      return [];
    }
    const value = field.value?.trim() ?? "";
    return value ? [{ value, source: field.source }] : [];
  });
}
