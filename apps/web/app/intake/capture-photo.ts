/** Phone cameras return multi-megabyte pictures. The intake upload and the reader both need a smaller JPEG. */
export const captureLongEdge = 2000;
export const captureMaxBytes = 900_000;
const uploadLimit = 10_485_760;

export function capturePixelSize(width: number, height: number, longEdge = captureLongEdge): { width: number; height: number } {
  if (width < 1 || height < 1) {
    return { width: 1, height: 1 };
  }
  const longest = Math.max(width, height);
  if (longest <= longEdge) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = longEdge / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** The first word is the given name. Further words are the middle name when that box is on the form. */
export function splitGivenNames(given: string): { firstName: string; middleName: string } {
  const parts = given.trim().split(/\s+/).filter((part) => part.length > 0);
  if (parts.length === 0) {
    return { firstName: "", middleName: "" };
  }
  const firstName = parts[0] ?? "";
  if (parts.length === 1) {
    return { firstName, middleName: "" };
  }
  return { firstName, middleName: parts.slice(1).join(" ") };
}

export async function prepareCapturePhoto(file: File): Promise<{ file: File } | { error: string }> {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    return file.size > uploadLimit ? { error: "This file is too large. Use a smaller PDF." } : { file };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await decodePhoto(file);
  } catch {
    if (file.size > uploadLimit) {
      return { error: "This picture is too large. Take it again." };
    }
    if (file.type === "image/jpeg" || file.type === "image/jpg" || file.type === "image/png") {
      return { file };
    }
    return { error: "Use a JPEG or PNG picture." };
  }
  try {
    const size = capturePixelSize(bitmap.width, bitmap.height);
    const typed = file.type === "image/jpeg" || file.type === "image/jpg" || file.type === "image/png";
    if (typed && file.size <= captureMaxBytes && size.width === bitmap.width && size.height === bitmap.height) {
      return { file };
    }
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) {
      return file.size > uploadLimit ? { error: "This picture is too large. Take it again." } : { file };
    }
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    let quality = 0.82;
    let blob = await jpegBlob(canvas, quality);
    while (blob && blob.size > captureMaxBytes && quality > 0.46) {
      quality = Math.round((quality - 0.12) * 100) / 100;
      blob = await jpegBlob(canvas, quality);
    }
    if (!blob || blob.size > uploadLimit) {
      return { error: "This picture is too large. Take it again." };
    }
    return { file: new File([blob], "document.jpg", { type: "image/jpeg", lastModified: Date.now() }) };
  } finally {
    bitmap.close();
  }
}

async function decodePhoto(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return createImageBitmap(file);
  }
}

function jpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
  });
}
