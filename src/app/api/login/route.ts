import { checkCredentials, clearLoginFailures, createSession, loginBlocked, recordLoginFailure } from "@/lib/auth";

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  const blocked = loginBlocked(ip);
  if (blocked) {
    return Response.json({ ralat: `Terlalu banyak cubaan. Cuba lagi dalam ${blocked} minit.` }, { status: 429 });
  }
  const body = (await req.json().catch(() => ({}))) as { username?: string; password?: string };
  const ok = await checkCredentials(String(body.username ?? ""), String(body.password ?? ""));
  if (!ok) {
    recordLoginFailure(ip);
    return Response.json({ ralat: "Nama pengguna atau kata laluan salah." }, { status: 401 });
  }
  clearLoginFailures(ip);
  await createSession(String(body.username));
  return Response.json({ ok: true });
}
