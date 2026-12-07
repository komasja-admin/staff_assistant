import fs from "fs";
import path from "path";
import { requireApiAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { REF_DIR } from "@/lib/paths";
import { isRefScope } from "@/lib/staff";

type Row = { id: string; nama: string; fail_simpan: string; jenis: string; teks: string };

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const { id } = await ctx.params;
  const row = db().prepare("SELECT id, nama, fail_simpan, jenis, teks FROM rujukan WHERE id = ?").get(id) as Row | undefined;
  if (!row) return Response.json({ ralat: "Tidak dijumpai." }, { status: 404 });
  if (new URL(req.url).searchParams.get("muat") === "1") {
    const buf = fs.readFileSync(path.join(REF_DIR, row.fail_simpan));
    return new Response(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.nama)}`,
      },
    });
  }
  return Response.json({ id: row.id, nama: row.nama, teks: row.teks });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { staf?: string; catatan?: string };
  if (body.staf !== undefined) {
    if (!isRefScope(body.staf)) return Response.json({ ralat: "Staf tidak sah." }, { status: 400 });
    db().prepare("UPDATE rujukan SET staf = ? WHERE id = ?").run(body.staf, id);
  }
  if (typeof body.catatan === "string") db().prepare("UPDATE rujukan SET catatan = ? WHERE id = ?").run(body.catatan.slice(0, 500), id);
  return Response.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const { id } = await ctx.params;
  const row = db().prepare("SELECT fail_simpan FROM rujukan WHERE id = ?").get(id) as { fail_simpan: string } | undefined;
  if (row) {
    fs.rmSync(path.join(REF_DIR, row.fail_simpan), { force: true });
    db().prepare("DELETE FROM rujukan WHERE id = ?").run(id);
  }
  return Response.json({ ok: true });
}
