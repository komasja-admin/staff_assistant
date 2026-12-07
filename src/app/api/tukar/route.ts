import { requireApiAuth } from "@/lib/auth";
import { CONVERT_TARGETS, convertFile, converterAvailable, NO_CONVERTER_MSG, type Target } from "@/lib/convert";
import { saveOutput, type OutputFile } from "@/lib/docs/generate";

export const runtime = "nodejs";
const MAX_BYTES = 50 * 1024 * 1024;

export async function GET() {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  return Response.json({ tersedia: converterAvailable(), sasaran: CONVERT_TARGETS });
}

export async function POST(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  if (!converterAvailable()) return Response.json({ ralat: NO_CONVERTER_MSG }, { status: 503 });

  const form = await req.formData();
  const ke = String(form.get("ke") ?? "") as Target;
  if (!["pdf", "docx", "xlsx", "pptx"].includes(ke)) return Response.json({ ralat: "Format sasaran tidak sah." }, { status: 400 });
  const files = form.getAll("fail").filter((f): f is File => f instanceof File);
  if (!files.length) return Response.json({ ralat: "Tiada fail dipilih." }, { status: 400 });

  const done: OutputFile[] = [];
  const errors: string[] = [];
  for (const file of files) {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const allowed = CONVERT_TARGETS[ext];
    if (!allowed) {
      errors.push(
        ext === "pdf"
          ? `${file.name}: PDF tidak boleh ditukar terus. Lampirkan PDF dalam chat staf dan minta dia bina semula dalam Word/Excel/PowerPoint.`
          : `${file.name}: jenis fail .${ext} tidak disokong.`,
      );
      continue;
    }
    if (!allowed.includes(ke)) {
      errors.push(`${file.name}: .${ext} boleh ditukar ke ${allowed.map((a) => a.toUpperCase()).join(" / ")} sahaja.`);
      continue;
    }
    if (file.size > MAX_BYTES) {
      errors.push(`${file.name}: fail melebihi 50MB.`);
      continue;
    }
    try {
      const out = await convertFile(Buffer.from(await file.arrayBuffer()), ext, ke);
      done.push(saveOutput(out, file.name.replace(/\.[^.]+$/, ""), ke, "tukar", null));
    } catch (e) {
      errors.push(`${file.name}: ${e instanceof Error ? e.message : "gagal ditukar"}`);
    }
  }
  return Response.json({ fail: done, ralat: errors }, { status: done.length ? 200 : 400 });
}
