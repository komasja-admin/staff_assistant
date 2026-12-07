import {
  checkCredentials,
  clearLoginFailures,
  loginBlocked,
  masterUsername,
  recordLoginFailure,
  requireApiAuth,
  setMasterPassword,
} from "@/lib/auth";

const KUNCI_HAD = "tukar-kata-laluan";

export async function POST(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const blocked = loginBlocked(KUNCI_HAD);
  if (blocked) {
    return Response.json({ ralat: `Terlalu banyak cubaan. Cuba lagi dalam ${blocked} minit.` }, { status: 429 });
  }
  const body = (await req.json().catch(() => ({}))) as { lama?: unknown; baru?: unknown };
  const lama = String(body.lama ?? "");
  const baru = String(body.baru ?? "");
  if (!(await checkCredentials(masterUsername(), lama))) {
    recordLoginFailure(KUNCI_HAD);
    return Response.json({ ralat: "Kata laluan semasa salah." }, { status: 400 });
  }
  if (baru.length < 8) return Response.json({ ralat: "Kata laluan baharu mesti sekurang-kurangnya 8 aksara." }, { status: 400 });
  if (baru.length > 200) return Response.json({ ralat: "Kata laluan baharu terlalu panjang." }, { status: 400 });
  if (baru === lama) return Response.json({ ralat: "Kata laluan baharu sama dengan yang lama." }, { status: 400 });
  clearLoginFailures(KUNCI_HAD);
  await setMasterPassword(baru);
  return Response.json({ ok: true });
}
