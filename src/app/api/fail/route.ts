import { requireApiAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isStaffId } from "@/lib/staff";

export async function GET(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const param = new URL(req.url).searchParams.get("staf");
  const staf = isStaffId(param) || param === "tukar" ? param : null;
  const sql = `SELECT o.id, o.staf, o.nama, o.format, o.saiz, o.dicipta, o.perbualan_id, p.tajuk AS perbualan_tajuk
     FROM output o LEFT JOIN perbualan p ON p.id = o.perbualan_id
     ${staf ? "WHERE o.staf = ?" : ""} ORDER BY o.dicipta DESC LIMIT 500`;
  const rows = staf ? db().prepare(sql).all(staf) : db().prepare(sql).all();
  return Response.json({ fail: rows });
}
