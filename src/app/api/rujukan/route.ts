import fs from "fs";
import path from "path";
import { requireApiAuth } from "@/lib/auth";
import { db, newId } from "@/lib/db";
import { converterAvailable } from "@/lib/convert";
import { extractText, isImageExt, meaningfulLength, supportedExt } from "@/lib/extract";
import { REF_DIR } from "@/lib/paths";
import { isRefScope, isStaffId } from "@/lib/staff";
import { IMAGE_MAX_BYTES, pdfPageCount } from "@/lib/visual";

export const runtime = "nodejs";
const MAX_BYTES = 30 * 1024 * 1024;

export async function GET(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const staf = new URL(req.url).searchParams.get("staf");
  const rows = isStaffId(staf)
    ? db()
        .prepare(
          "SELECT id, staf, nama, jenis, saiz, length(teks) AS aksara, COALESCE(bermakna, length(teks)) AS bermakna, halaman, catatan, dicipta FROM rujukan WHERE staf IN (?, 'semua') ORDER BY dicipta DESC",
        )
        .all(staf)
    : db()
        .prepare("SELECT id, staf, nama, jenis, saiz, length(teks) AS aksara, COALESCE(bermakna, length(teks)) AS bermakna, halaman, catatan, dicipta FROM rujukan ORDER BY dicipta DESC")
        .all();
  return Response.json({ rujukan: rows, jenis: supportedExt(), penukar: converterAvailable() });
}

export async function POST(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const form = await req.formData();
  const staf = String(form.get("staf") ?? "");
  const catatan = String(form.get("catatan") ?? "").slice(0, 500);
  if (!isRefScope(staf)) return Response.json({ ralat: "Pilih staf untuk rujukan ini." }, { status: 400 });

  const files = form.getAll("fail").filter((f): f is File => f instanceof File);
  if (!files.length) return Response.json({ ralat: "Tiada fail dipilih." }, { status: 400 });

  const allowed = supportedExt();
  const saved: { id: string; nama: string; aksara: number; amaran?: string }[] = [];
  const errors: string[] = [];
  for (const file of files) {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!allowed.includes(ext)) {
      const legacy = ["doc", "xls", "ppt", "odt", "ods", "odp", "rtf"].includes(ext);
      errors.push(
        legacy
          ? `${file.name}: format lama perlukan LibreOffice pada server, atau simpan semula sebagai .docx/.xlsx/.pptx.`
          : `${file.name}: jenis fail tidak disokong (guna ${allowed.join(", ")}).`,
      );
      continue;
    }
    if (file.size > MAX_BYTES) {
      errors.push(`${file.name}: fail melebihi 30MB.`);
      continue;
    }
    if (isImageExt(ext) && file.size > IMAGE_MAX_BYTES) {
      errors.push(`${file.name}: gambar melebihi 5MB. Kecilkan saiz gambar dahulu.`);
      continue;
    }
    const buf = Buffer.from(await file.arrayBuffer());
    let teks: string;
    try {
      teks = await extractText(file.name, buf);
    } catch (e) {
      errors.push(`${file.name}: gagal dibaca (${e instanceof Error ? e.message : "ralat"}).`);
      continue;
    }
    const halaman = ext === "pdf" ? await pdfPageCount(buf) : null;
    const id = newId();
    const stored = `${id}.${ext}`;
    fs.writeFileSync(path.join(REF_DIR, stored), buf);
    db()
      .prepare(
        "INSERT INTO rujukan (id, staf, nama, fail_simpan, jenis, saiz, teks, catatan, dicipta, halaman, bermakna) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, staf, file.name, stored, ext, buf.length, teks, catatan, Date.now(), halaman, meaningfulLength(teks));
    const meaningful = meaningfulLength(teks);
    let amaran: string | undefined;
    if (meaningful < 50 && (ext === "pdf" || isImageExt(ext))) {
      amaran = "Tiada teks (imbasan/gambar). Staf akan membacanya secara visual.";
    } else if (meaningful < 20) {
      amaran = "Hampir tiada teks dapat dibaca daripada fail ini.";
    }
    saved.push({ id, nama: file.name, aksara: teks.length, amaran });
  }
  return Response.json({ disimpan: saved, ralat: errors }, { status: saved.length ? 200 : 400 });
}
