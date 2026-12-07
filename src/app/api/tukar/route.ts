import { requireApiAuth } from "@/lib/auth";
import { availableTargets, CONVERT_TARGETS, convertAny, converterAvailable, NO_CONVERTER_MSG, type Target } from "@/lib/convert";
import { saveOutput, type OutputFile } from "@/lib/docs/generate";
import { NO_PDF_TOOL_MSG, pdfToolPython } from "@/lib/pdftools";

export const runtime = "nodejs";
const MAX_BYTES = 50 * 1024 * 1024;

export async function GET() {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;
  return Response.json({
    sasaran: await availableTargets(),
    libreoffice: converterAvailable(),
    penukarPdf: (await pdfToolPython()) !== null,
  });
}

export async function POST(req: Request) {
  const unauth = await requireApiAuth();
  if (unauth) return unauth;

  const form = await req.formData();
  const ke = String(form.get("ke") ?? "") as Target;
  if (!["pdf", "docx", "xlsx", "pptx"].includes(ke)) return Response.json({ ralat: "Format sasaran tidak sah." }, { status: 400 });
  const files = form.getAll("fail").filter((f): f is File => f instanceof File);
  if (!files.length) return Response.json({ ralat: "Tiada fail dipilih." }, { status: 400 });

  const available = await availableTargets();
  const done: OutputFile[] = [];
  const errors: string[] = [];
  for (const file of files) {
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const possible = CONVERT_TARGETS[ext];
    if (!possible) {
      errors.push(`${file.name}: jenis fail .${ext} tidak disokong.`);
      continue;
    }
    if (!possible.includes(ke)) {
      errors.push(`${file.name}: .${ext} boleh ditukar ke ${possible.map((a) => a.toUpperCase()).join(" / ")} sahaja.`);
      continue;
    }
    if (!available[ext]?.includes(ke)) {
      errors.push(`${file.name}: ${ext === "pdf" && ke !== "pptx" ? NO_PDF_TOOL_MSG : NO_CONVERTER_MSG}`);
      continue;
    }
    if (file.size > MAX_BYTES) {
      errors.push(`${file.name}: fail melebihi 50MB.`);
      continue;
    }
    try {
      const out = await convertAny(Buffer.from(await file.arrayBuffer()), ext, ke);
      done.push(saveOutput(out, file.name.replace(/\.[^.]+$/, ""), ke, "tukar", null));
    } catch (e) {
      errors.push(`${file.name}: ${e instanceof Error ? e.message : "gagal ditukar"}`);
    }
  }
  return Response.json({ fail: done, ralat: errors }, { status: done.length ? 200 : 400 });
}
