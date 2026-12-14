/** Photos and scans are shrunk in the browser before upload: a JPG or PNG over this size is resized and re-saved as a JPG. PDFs are never changed. */
export const COMPRESS_ABOVE_BYTES = 1024 * 1024;
const MAX_SIDE = 2000;

export const shouldCompress = (file: { type: string; size: number }) => (file.type === "image/jpeg" || file.type === "image/png") && file.size > COMPRESS_ABOVE_BYTES;

/** `scan.png` becomes `scan.jpg`. */
export const compressedName = (name: string) => `${name.replace(/\.[^.]+$/, "")}.jpg`;

/** The scale that fits the longest side within MAX_SIDE, never enlarging. */
export const scaleFor = (width: number, height: number) => Math.min(1, MAX_SIDE / Math.max(width, height));

/** The compressed JPG, or the original file when it is not an image, is already small, or the browser can't do it. Only ever returns a smaller file. */
export async function compressImage(file: File): Promise<File> {
  if (!shouldCompress(file) || typeof createImageBitmap !== "function" || typeof document === "undefined") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = scaleFor(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (blob && blob.size <= COMPRESS_ABOVE_BYTES) return blob.size < file.size ? new File([blob], compressedName(file.name), { type: "image/jpeg" }) : file;
    }
    return file;
  } catch {
    return file;
  }
}
