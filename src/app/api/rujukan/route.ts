import fs from "fs";
import path from "path";
import { requireApiAuth } from "@/lib/auth";
import { db, newId } from "@/lib/db";
import { extractText, SUPPORTED_EXT } from "@/lib/extract";
import { REF_DIR } from "@/lib/paths";
import { isRefScope, isStaffId } from "@/lib/staff";

export const runtime = "nodejs";
const MAX_BYTES = 30 * 1024 * 1024;

export async function GET(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const staf = new URL(req.url).searchParams.get("staf");
  const rows = isStaffId(staf)
    ? db()
        .prepare(
          "SELECT id, staf, nama, jenis, saiz, length(teks) AS aksara, catatan, dicipta FROM rujukan WHERE staf IN (?, 'semua') ORDER BY dicipta DESC",
        )
        .all(staf)
    : db()
        .prepare("SELECT id, staf, nama, jenis, saiz, length(teks) AS aksara, catatan, dicipta FROM rujukan ORDER BY dicipta DESC")
        .all();
  return Response.json({ rujukan: rows });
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

  const saved: { id: string; nama: string; aksara: number; amaran?: string }[] = [];
  const errors: string[] = [];
  for (const file of files) {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!(SUPPORTED_EXT as readonly string[]).includes(ext)) {
      errors.push(`${file.name}: jenis fail tidak disokong (guna ${SUPPORTED_EXT.join(", ")}). Fail .doc/.ppt/.xls lama perlu disimpan semula sebagai .docx/.pptx/.xlsx.`);
      continue;
    }
    if (file.size > MAX_BYTES) {
      errors.push(`${file.name}: fail melebihi 30MB.`);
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
    const id = newId();
    const stored = `${id}.${ext}`;
    fs.writeFileSync(path.join(REF_DIR, stored), buf);
    db()
      .prepare(
        "INSERT INTO rujukan (id, staf, nama, fail_simpan, jenis, saiz, teks, catatan, dicipta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, staf, file.name, stored, ext, buf.length, teks, catatan, Date.now());
    const meaningful = teks.replace(/--- (Halaman|Slaid|Helaian)[^\n]*---/g, "").trim().length;
    saved.push({
      id,
      nama: file.name,
      aksara: teks.length,
      amaran: meaningful < 50 ? "Hampir tiada teks dapat dibaca (mungkin PDF imbasan). Staf tidak dapat membaca isinya." : undefined,
    });
  }
  return Response.json({ disimpan: saved, ralat: errors }, { status: saved.length ? 200 : 400 });
}
