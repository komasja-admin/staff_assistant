import { requireApiAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isStaffId } from "@/lib/staff";

export async function GET(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const staf = new URL(req.url).searchParams.get("staf");
  if (!isStaffId(staf)) return Response.json({ ralat: "Staf tidak sah." }, { status: 400 });
  const rows = db()
    .prepare("SELECT id, tajuk, dikemaskini FROM perbualan WHERE staf = ? ORDER BY dikemaskini DESC LIMIT 200")
    .all(staf);
  return Response.json({ perbualan: rows });
}
