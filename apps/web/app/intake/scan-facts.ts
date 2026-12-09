export type ScanFact = { label: string; value: string };

const documentLabels: Record<string, string> = {
  PASSPORT: "Passport",
  NATIONAL_ID: "National ID",
  RESIDENCE_PERMIT: "Residence permit",
  OTHER: "Other",
};

export function documentFacts(input: {
  documentType: string | null;
  firstName: string;
  middleName: string;
  lastName: string;
  documentNumber: string;
  issuingCountry: string;
  issuingState: string;
  expiry: string;
  countryName: (code: string) => string;
}): ScanFact[] {
  if (!input.documentType) {
    return [];
  }
  const country = input.issuingCountry.trim().toUpperCase();
  const middleName = input.middleName.trim();
  return [
    { label: "First name", value: input.firstName.trim() || "Not read" },
    ...(middleName ? [{ label: "Middle name", value: middleName }] : []),
    { label: "Last name", value: input.lastName.trim() || "Not read" },
    { label: "Document type", value: documentLabels[input.documentType] ?? input.documentType },
    { label: "Document number", value: input.documentNumber.trim() || "Not read" },
    { label: "Issued country", value: country ? input.countryName(country) : "Not read" },
    ...(input.issuingState.trim() ? [{ label: "Issuing region", value: input.issuingState.trim() }] : []),
    ...(input.expiry.trim() ? [{ label: "Expiry date", value: input.expiry.trim() }] : []),
  ];
}
