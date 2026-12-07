import { PDFDocument } from "pdf-lib";

/** Had untuk satu bacaan visual supaya kos dan saiz permintaan terkawal. */
export const VISUAL_MAX_PAGES = 20;
export const VISUAL_MAX_BYTES = 8 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export const IMAGE_MEDIA: Record<string, "image/jpeg" | "image/png" | "image/webp" | "image/gif"> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

export async function pdfPageCount(buf: Buffer): Promise<number | null> {
  try {
    const doc = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPageCount();
  } catch {
    return null;
  }
}

/** Ambil halaman from..to (bermula 1, termasuk) sebagai PDF baharu. */
export async function pdfSlice(buf: Buffer, from: number, to: number): Promise<Buffer> {
  const src = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
  const total = src.getPageCount();
  if (from === 1 && to >= total) return buf;
  const out = await PDFDocument.create({ updateMetadata: false });
  const idx = Array.from({ length: Math.min(to, total) - from + 1 }, (_, i) => from - 1 + i);
  const pages = await out.copyPages(src, idx);
  pages.forEach((p) => out.addPage(p));
  return Buffer.from(await out.save());
}
