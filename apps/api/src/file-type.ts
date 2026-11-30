const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type AllowedDocumentType = "application/pdf" | "image/jpeg" | "image/png";

export function detectDocumentType(bytes: Buffer): AllowedDocumentType | null {
  if (bytes.length >= pngSignature.length && bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString("latin1") === "%PDF-") {
    return "application/pdf";
  }
  return null;
}

export function downloadName(contentType: string): string {
  if (contentType === "image/png") {
    return "document.png";
  }
  if (contentType === "image/jpeg") {
    return "document.jpg";
  }
  return "document.pdf";
}
