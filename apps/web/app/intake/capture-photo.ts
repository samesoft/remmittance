/** The extraction upload uses the original capture. A smaller file is made only when the original is over the upload limit. */
export const uploadByteLimit = 10_485_760;
const reduceLongEdges = [4000, 3200, 2800, 2400];
const reduceQuality = 0.85;

export function capturePixelSize(width: number, height: number, longEdge: number): { width: number; height: number } {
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

/** A JPEG or PNG that already fits is sent as captured. It is not replaced by a preview thumbnail. */
export function captureUploadPlan(input: { byteSize: number; contentType: string }): "original" | "reduce" | "too-large" {
  const typed = input.contentType === "image/jpeg"
    || input.contentType === "image/jpg"
    || input.contentType === "image/png"
    || input.contentType === "application/pdf";
  if (typed && input.byteSize > 0 && input.byteSize <= uploadByteLimit) {
    return "original";
  }
  if (input.contentType === "application/pdf") {
    return "too-large";
  }
  if (input.contentType.startsWith("image/")) {
    return "reduce";
  }
  return "too-large";
}

/** A given name stays whole. A space is not a middle name when the document does not print one. */
export function splitGivenNames(given: string): { firstName: string; middleName: string } {
  return { firstName: given.trim().replace(/\s+/g, " "), middleName: "" };
}

export async function prepareCapturePhoto(file: File): Promise<{ file: File } | { error: string }> {
  const plan = captureUploadPlan({ byteSize: file.size, contentType: file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "") });
  if (plan === "original") {
    return { file };
  }
  if (plan === "too-large" && (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf"))) {
    return { error: "This file is too large. Use a smaller PDF." };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await decodePhoto(file);
  } catch {
    if (file.size > uploadByteLimit) {
      return { error: "This picture is too large. Take it again." };
    }
    if (file.type === "image/jpeg" || file.type === "image/jpg" || file.type === "image/png") {
      return { file };
    }
    return { error: "Use a JPEG or PNG picture." };
  }
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      return file.size > uploadByteLimit ? { error: "This picture is too large. Take it again." } : { file };
    }
    for (const edge of reduceLongEdges) {
      const size = capturePixelSize(bitmap.width, bitmap.height, edge);
      canvas.width = size.width;
      canvas.height = size.height;
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      const blob = await jpegBlob(canvas, reduceQuality);
      if (blob && blob.size <= uploadByteLimit) {
        return { file: new File([blob], "document.jpg", { type: "image/jpeg", lastModified: Date.now() }) };
      }
    }
    return { error: "This picture is too large. Take it again." };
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
