import fs from "fs";
import path from "path";
import { requireApiAuth } from "@/lib/auth";
import { imageSize } from "@/lib/docs/letterhead";
import { ASSET_DIR } from "@/lib/paths";
import { getSettings, setSettings } from "@/lib/settings";

export const runtime = "nodejs";

/** Papar logo semasa (yang dimuat naik, atau logo tetap dalam public/). */
export async function GET() {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const s = getSettings();
  const p = s.logo_fail ? path.join(ASSET_DIR, s.logo_fail) : path.join(/* turbopackIgnore: true */ process.cwd(), "public", "logo-organisasi.png");
  if (!fs.existsSync(p)) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(fs.readFileSync(p)), {
    headers: { "Content-Type": p.endsWith(".png") ? "image/png" : "image/jpeg", "Cache-Control": "no-store" },
  });
}

/** Ganti logo (pilihan; logo KOMASJA sudah dimasukkan secara lalai). */
export async function POST(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const file = (await req.formData()).get("logo");
  if (!(file instanceof File)) return Response.json({ ralat: "Tiada fail." }, { status: 400 });
  const buf = Buffer.from(await file.arrayBuffer());
  const size = imageSize(buf);
  if (!size) return Response.json({ ralat: "Logo mesti fail PNG atau JPG." }, { status: 400 });
  const old = getSettings().logo_fail;
  if (old) fs.rmSync(path.join(ASSET_DIR, old), { force: true });
  const name = `logo-${Date.now()}.${size.type}`;
  fs.writeFileSync(path.join(ASSET_DIR, name), buf);
  setSettings({ logo_fail: name });
  return Response.json({ ok: true });
}

/** Kembali kepada logo lalai. */
export async function DELETE() {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const old = getSettings().logo_fail;
  if (old) fs.rmSync(path.join(ASSET_DIR, old), { force: true });
  setSettings({ logo_fail: "" });
  return Response.json({ ok: true });
}
