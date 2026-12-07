import fs from "fs";
import path from "path";
import { db, newId } from "../db";
import { OUTPUT_DIR } from "../paths";
import type { StaffId } from "../staff";
import { buildDocx } from "./docx";
import { getLetterhead } from "./letterhead";
import { buildPdf } from "./pdf";
import { buildPptx } from "./pptx";
import { safeFileName, type Dokumen, type ExcelDoc, type Persembahan } from "./schema";
import { buildXlsx } from "./xlsx";

export interface OutputFile {
  id: string;
  nama: string;
  format: string;
  saiz: number;
}

/** Simpan fail output. Pemilik ialah staf, atau "tukar" untuk halaman Tukar Format. */
export function saveOutput(buf: Buffer, baseName: string, ext: string, staff: StaffId | "tukar", conversationId: string | null): OutputFile {
  const id = newId();
  const stored = `${id}.${ext}`;
  fs.writeFileSync(path.join(OUTPUT_DIR, stored), buf);
  const nama = `${safeFileName(baseName)}.${ext}`;
  db()
    .prepare(
      "INSERT INTO output (id, perbualan_id, staf, nama, format, fail_simpan, saiz, dicipta) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(id, conversationId, staff, nama, ext, stored, buf.length, Date.now());
  return { id, nama, format: ext, saiz: buf.length };
}

export async function generateDocument(d: Dokumen, staff: StaffId, conv: string | null): Promise<OutputFile[]> {
  const lh = getLetterhead();
  const out: OutputFile[] = [];
  if (d.format === "docx" || d.format === "docx_dan_pdf") out.push(saveOutput(await buildDocx(d, lh), d.nama_fail, "docx", staff, conv));
  if (d.format === "pdf" || d.format === "docx_dan_pdf") out.push(saveOutput(await buildPdf(d, lh), d.nama_fail, "pdf", staff, conv));
  return out;
}

export async function generatePresentation(p: Persembahan, staff: StaffId, conv: string | null): Promise<OutputFile[]> {
  return [saveOutput(await buildPptx(p, getLetterhead()), p.nama_fail, "pptx", staff, conv)];
}

export async function generateSpreadsheet(x: ExcelDoc, staff: StaffId, conv: string | null): Promise<OutputFile[]> {
  return [saveOutput(await buildXlsx(x, getLetterhead()), x.nama_fail, "xlsx", staff, conv)];
}
