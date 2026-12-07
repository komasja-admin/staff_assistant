import { requireApiAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isStaffId } from "@/lib/staff";

export async function GET(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  const staf = new URL(req.url).searchParams.get("staf");
  const sql = `SELECT o.id, o.staf, o.nama, o.format, o.saiz, o.dicipta, o.perbualan_id, p.tajuk AS perbualan_tajuk
     FROM output o LEFT JOIN perbualan p ON p.id = o.perbualan_id
     ${isStaffId(staf) ? "WHERE o.staf = ?" : ""} ORDER BY o.dicipta DESC LIMIT 500`;
  const rows = isStaffId(staf) ? db().prepare(sql).all(staf) : db().prepare(sql).all();
  return Response.json({ fail: rows });
}
