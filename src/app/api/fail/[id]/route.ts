import fs from "fs";
import path from "path";
import { requireApiAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { OUTPUT_DIR } from "@/lib/paths";

const MIME: Record<string, string> = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const { id } = await ctx.params;
  const row = db().prepare("SELECT nama, format, fail_simpan FROM output WHERE id = ?").get(id) as
    | { nama: string; format: string; fail_simpan: string }
    | undefined;
  const p = row && path.join(OUTPUT_DIR, row.fail_simpan);
  if (!row || !p || !fs.existsSync(p)) return Response.json({ ralat: "Fail tidak dijumpai." }, { status: 404 });
  const inline = new URL(req.url).searchParams.get("lihat") === "1" && row.format === "pdf";
  return new Response(new Uint8Array(fs.readFileSync(p)), {
    headers: {
      "Content-Type": MIME[row.format] ?? "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.nama)}`,
    },
  });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const { id } = await ctx.params;
  const row = db().prepare("SELECT fail_simpan FROM output WHERE id = ?").get(id) as { fail_simpan: string } | undefined;
  if (row) {
    fs.rmSync(path.join(OUTPUT_DIR, row.fail_simpan), { force: true });
    db().prepare("DELETE FROM output WHERE id = ?").run(id);
  }
  return Response.json({ ok: true });
}
