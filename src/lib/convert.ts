import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";
import { NO_PDF_TOOL_MSG, pdfToDocx, pdfToolPython, pdfToXlsx } from "./pdftools";

/**
 * Tukar format fail tanpa AI.
 * - LibreOffice (mod tanpa paparan): Word/Excel/PowerPoint ke PDF, format lama ke baharu, PDF ke PowerPoint.
 * - Python pdf2docx / PyMuPDF (lihat pdftools.ts): PDF ke Word dan PDF ke Excel.
 */

export type Target = "pdf" | "docx" | "xlsx" | "pptx";

/** Format sumber -> format sasaran yang dibenarkan. */
export const CONVERT_TARGETS: Record<string, Target[]> = {
  docx: ["pdf"],
  doc: ["pdf", "docx"],
  odt: ["pdf", "docx"],
  rtf: ["pdf", "docx"],
  txt: ["pdf", "docx"],
  xlsx: ["pdf"],
  xls: ["pdf", "xlsx"],
  ods: ["pdf", "xlsx"],
  csv: ["xlsx", "pdf"],
  pptx: ["pdf"],
  ppt: ["pdf", "pptx"],
  odp: ["pdf", "pptx"],
  pdf: ["docx", "xlsx", "pptx"],
};

/** Penukaran yang dibuat oleh Python (pdftools.ts); selebihnya oleh LibreOffice. */
function usesPython(ext: string, to: Target): boolean {
  return ext === "pdf" && (to === "docx" || to === "xlsx");
}

/** Format lama yang ditukar ke format moden sebelum teksnya dibaca. */
export const LEGACY_TO_MODERN: Record<string, Target> = {
  doc: "docx",
  odt: "docx",
  rtf: "docx",
  xls: "xlsx",
  ods: "xlsx",
  ppt: "pptx",
  odp: "pptx",
};

const FILTER: Record<Target, string> = {
  pdf: "pdf",
  docx: "docx:MS Word 2007 XML",
  xlsx: "xlsx:Calc MS Excel 2007 XML",
  pptx: "pptx:Impress MS PowerPoint 2007 XML",
};

let cachedPath: string | null | undefined;

/** Cari program LibreOffice: SOFFICE_PATH, kemudian lokasi biasa, kemudian PATH. */
export function sofficePath(): string | null {
  if (cachedPath !== undefined) return cachedPath;
  const candidates = [
    process.env.SOFFICE_PATH,
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
    "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    "/usr/bin/soffice",
    "/usr/local/bin/soffice",
    "/usr/bin/libreoffice",
    "/opt/libreoffice/program/soffice",
    "/snap/bin/libreoffice",
  ].filter(Boolean) as string[];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, "soffice"), path.join(dir, "soffice.exe"), path.join(dir, "libreoffice"));
  }
  cachedPath = candidates.find((p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  }) ?? null;
  return cachedPath;
}

export function converterAvailable(): boolean {
  return sofficePath() !== null;
}

export const NO_CONVERTER_MSG =
  "LibreOffice belum dipasang pada server ini, jadi fungsi Tukar Format tidak tersedia. Pasang LibreOffice (percuma) dan mulakan semula sistem.";

// LibreOffice tidak suka dijalankan serentak; jalankan satu demi satu.
let queue: Promise<unknown> = Promise.resolve();

function run(bin: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, _stdout, stderr) => {
      if (err) reject(new Error(`LibreOffice gagal: ${stderr?.toString().trim() || err.message}`));
      else resolve();
    });
  });
}

/** Buka dan simpan semula .xlsx melalui LibreOffice supaya semua formula ada nilai terkira (untuk paparan sahaja). */
export function recalcXlsx(buf: Buffer): Promise<Buffer> {
  return convertFile(buf, "xlsx", "xlsx", true);
}

export async function convertFile(buf: Buffer, fromExt: string, to: Target, anyPair = false): Promise<Buffer> {
  const bin = sofficePath();
  if (!bin) throw new Error(NO_CONVERTER_MSG);
  const ext = fromExt.toLowerCase();
  if (!anyPair && !CONVERT_TARGETS[ext]?.includes(to) && LEGACY_TO_MODERN[ext] !== to) {
    throw new Error(`Tidak boleh tukar .${ext} ke .${to}.`);
  }

  const job = queue.then(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tukar-"));
    try {
      const input = path.join(dir, `dokumen.${ext}`);
      const outDir = path.join(dir, "hasil");
      fs.writeFileSync(input, buf);
      const args = [
        "--headless",
        "--norestore",
        "--nolockcheck",
        `-env:UserInstallation=${pathToFileURL(path.join(dir, "profil")).href}`,
      ];
      if (ext === "csv") args.push("--infilter=CSV:44,34,76"); // koma, petikan berganda, UTF-8
      if (ext === "pdf") args.push("--infilter=impress_pdf_import"); // setiap halaman jadi satu slaid
      args.push("--convert-to", FILTER[to], "--outdir", outDir, input);
      await run(bin, args, 180_000);
      const out = path.join(outDir, `dokumen.${to}`);
      if (!fs.existsSync(out)) throw new Error("LibreOffice tidak menghasilkan fail. Fail mungkin rosak atau dilindungi kata laluan.");
      return fs.readFileSync(out);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  queue = job.catch(() => undefined);
  return job;
}

/** Sasaran yang boleh digunakan sekarang bagi setiap jenis fail (mengikut penukar yang dipasang). */
export async function availableTargets(): Promise<Record<string, Target[]>> {
  const lo = converterAvailable();
  const py = (await pdfToolPython()) !== null;
  const out: Record<string, Target[]> = {};
  for (const [ext, targets] of Object.entries(CONVERT_TARGETS)) {
    const ok = targets.filter((t) => (usesPython(ext, t) ? py : lo));
    if (ok.length) out[ext] = ok;
  }
  return out;
}

/** Tukar mana-mana pasangan dalam CONVERT_TARGETS menggunakan penukar yang betul. */
export async function convertAny(buf: Buffer, fromExt: string, to: Target): Promise<Buffer> {
  const ext = fromExt.toLowerCase();
  if (!CONVERT_TARGETS[ext]?.includes(to)) throw new Error(`Tidak boleh tukar .${ext} ke .${to}.`);
  if (usesPython(ext, to)) {
    if (!(await pdfToolPython())) throw new Error(NO_PDF_TOOL_MSG);
    return to === "docx" ? pdfToDocx(buf) : pdfToXlsx(buf);
  }
  return convertFile(buf, ext, to);
}
