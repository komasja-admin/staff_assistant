import mammoth from "mammoth";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { convertFile, converterAvailable, LEGACY_TO_MODERN, NO_CONVERTER_MSG } from "./convert";
import { IMAGE_MEDIA } from "./visual";

const BASE_EXT = ["docx", "pdf", "pptx", "xlsx", "txt", "md", "csv"];
const IMAGE_EXT = Object.keys(IMAGE_MEDIA);

/** Jenis fail yang boleh dijadikan rujukan. Format lama (.doc/.xls/.ppt) perlukan LibreOffice. */
export function supportedExt(): string[] {
  return [...BASE_EXT, ...IMAGE_EXT, ...(converterAvailable() ? Object.keys(LEGACY_TO_MODERN) : [])];
}

export function isImageExt(ext: string): boolean {
  return IMAGE_EXT.includes(ext.toLowerCase());
}
const MAX_CHARS = 400_000;

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
}

/** Tukar HTML ringkas dari mammoth kepada teks bergaya markdown supaya struktur (tajuk, senarai, jadual) kekal. */
function htmlToStructuredText(html: string): string {
  let s = html;
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n${"#".repeat(Number(n))} ${t}\n`);
  s = s.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (_, row: string) => {
    const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((m) =>
      m[1].replace(/<\/p>\s*<p[^>]*>/gi, " / ").replace(/<[^>]+>/g, "").trim(),
    );
    return `\n| ${cells.join(" | ")} |`;
  });
  s = s.replace(/<\/table>/gi, "\n\n");
  s = s.replace(/<li[^>]*>/gi, "\n- ");
  s = s.replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, "**$2**");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/p>/gi, "\n\n");
  s = s.replace(/<[^>]+>/g, "");
  s = decodeEntities(s);
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

async function fromDocx(buf: Buffer): Promise<string> {
  const { value } = await mammoth.convertToHtml({ buffer: buf });
  return htmlToStructuredText(value);
}

async function fromPdf(buf: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [text];
  return pages.map((t, i) => `--- Halaman ${i + 1} ---\n${t.trim()}`).join("\n\n");
}

async function fromPptx(buf: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const slides = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)![1]) - Number(b.match(/(\d+)\.xml$/)![1]));
  const out: string[] = [];
  for (const [i, name] of slides.entries()) {
    const xml = await zip.file(name)!.async("string");
    const paras = [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)]
      .map((p) => [...p[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((t) => decodeEntities(t[1])).join(""))
      .filter((t) => t.trim());
    out.push(`--- Slaid ${i + 1} ---\n${paras.join("\n")}`);
  }
  return out.join("\n\n");
}

async function fromXlsx(buf: Buffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const out: string[] = [];
  wb.eachSheet((ws) => {
    const rows: string[] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = (row.values as unknown[]).slice(1).map((v) => {
        if (v == null) return "";
        if (typeof v === "object") {
          const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[] };
          if (o.richText) return o.richText.map((r) => r.text).join("");
          if (o.result !== undefined) return String(o.result);
          if (o.text !== undefined) return String(o.text);
          if (v instanceof Date) return v.toISOString().slice(0, 10);
        }
        return String(v);
      });
      rows.push(vals.join("\t"));
    });
    out.push(`--- Helaian: ${ws.name} ---\n${rows.join("\n")}`);
  });
  return out.join("\n\n");
}

export async function extractText(filename: string, buf: Buffer): Promise<string> {
  let ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (isImageExt(ext)) return ""; // gambar dibaca secara visual oleh staf
  if (LEGACY_TO_MODERN[ext]) {
    if (!converterAvailable()) throw new Error(`Fail .${ext} perlukan LibreOffice. ${NO_CONVERTER_MSG}`);
    const to = LEGACY_TO_MODERN[ext];
    buf = await convertFile(buf, ext, to);
    ext = to;
  }
  let text: string;
  switch (ext) {
    case "docx":
      text = await fromDocx(buf);
      break;
    case "pdf":
      text = await fromPdf(buf);
      break;
    case "pptx":
      text = await fromPptx(buf);
      break;
    case "xlsx":
      text = await fromXlsx(buf);
      break;
    case "txt":
    case "md":
    case "csv":
      text = buf.toString("utf8");
      break;
    default:
      throw new Error(`Jenis fail .${ext} tidak disokong. Guna: ${supportedExt().join(", ")}`);
  }
  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS) + "\n\n[... dokumen terlalu panjang, selebihnya dipotong ...]";
  }
  return text;
}

/** Bilangan aksara sebenar (tanpa penanda halaman/slaid/helaian). Rendah = imbasan atau gambar. */
export function meaningfulLength(teks: string): number {
  return teks.replace(/--- (Halaman|Slaid|Helaian)[^\n]*---/g, "").replace(/\s+/g, "").length;
}
