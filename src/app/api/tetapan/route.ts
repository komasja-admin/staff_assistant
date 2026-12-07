import { requireApiAuth } from "@/lib/auth";
import { EDITABLE_KEYS, getSettings, setSettings } from "@/lib/settings";

export async function GET() {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  return Response.json(getSettings());
}

export async function PUT(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Record<string, string> = {};
  for (const k of EDITABLE_KEYS) if (typeof body[k] === "string") patch[k] = (body[k] as string).slice(0, 5000);
  setSettings(patch);
  return Response.json(getSettings());
}
