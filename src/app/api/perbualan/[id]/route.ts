import { requireApiAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { conversationItems } from "@/lib/history";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const { id } = await ctx.params;
  const conv = db().prepare("SELECT id, staf, tajuk FROM perbualan WHERE id = ?").get(id);
  if (!conv) return Response.json({ ralat: "Perbualan tidak dijumpai." }, { status: 404 });
  return Response.json({ perbualan: conv, item: conversationItems(id) });
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const { id } = await ctx.params;
  const { tajuk } = (await req.json().catch(() => ({}))) as { tajuk?: string };
  if (!tajuk?.trim()) return Response.json({ ralat: "Tajuk kosong." }, { status: 400 });
  db().prepare("UPDATE perbualan SET tajuk = ? WHERE id = ?").run(tajuk.trim().slice(0, 100), id);
  return Response.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const { id } = await ctx.params;
  db().prepare("DELETE FROM perbualan WHERE id = ?").run(id);
  return Response.json({ ok: true });
}
