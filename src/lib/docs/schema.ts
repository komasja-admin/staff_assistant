import { z } from "zod";

/** Buang nilai null (model kadang-kadang hantar medan kosong sebagai null). */
function stripNulls(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripNulls);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) if (val !== null) o[k] = stripNulls(val);
    return o;
  }
  return v;
}

const Sel = z.union([z.string(), z.number()]);

export const BlokSchema = z.discriminatedUnion("jenis", [
  z.object({ jenis: z.literal("tajuk"), teks: z.string(), aras: z.number().int().min(1).max(3).optional() }),
  z.object({
    jenis: z.literal("perenggan"),
    teks: z.string(),
    jajaran: z.enum(["kiri", "tengah", "kanan", "penuh"]).optional(),
  }),
  z.object({ jenis: z.literal("senarai"), item: z.array(z.string()).min(1), bernombor: z.boolean().optional() }),
  z.object({ jenis: z.literal("jadual"), lajur: z.array(z.string()).min(1), baris: z.array(z.array(Sel)) }),
  z.object({
    jenis: z.literal("medan"),
    medan: z.array(z.object({ label: z.string(), nilai: z.string() })).min(1),
  }),
  z.object({
    jenis: z.literal("tandatangan"),
    penutup: z.string().optional(),
    nama: z.string(),
    jawatan: z.string().optional(),
  }),
  z.object({ jenis: z.literal("pemisah_halaman") }),
  z.object({ jenis: z.literal("garisan") }),
]);
export type Blok = z.infer<typeof BlokSchema>;

export const DokumenSchema = z.object({
  format: z.enum(["docx", "pdf", "docx_dan_pdf"]),
  nama_fail: z.string().min(1),
  tajuk: z.string().min(1),
  kepala_surat: z.boolean().optional(),
  orientasi: z.enum(["potret", "landskap"]).optional(),
  blok: z.array(BlokSchema).min(1),
});
export type Dokumen = z.infer<typeof DokumenSchema>;

export const SlaidSchema = z.object({
  tajuk: z.string(),
  poin: z.array(z.string()).optional(),
  jadual: z.object({ lajur: z.array(z.string()).min(1), baris: z.array(z.array(Sel)) }).optional(),
  nota: z.string().optional(),
});
export const PersembahanSchema = z.object({
  nama_fail: z.string().min(1),
  tajuk: z.string().min(1),
  subtajuk: z.string().optional(),
  slaid: z.array(SlaidSchema).min(1),
});
export type Persembahan = z.infer<typeof PersembahanSchema>;

export const LajurSchema = z.object({
  tajuk: z.string(),
  lebar: z.number().optional(),
  format: z.enum(["teks", "nombor", "wang", "peratus", "tarikh"]).optional(),
});
export const HelaianSchema = z.object({
  nama: z.string().min(1),
  tajuk: z.string().optional(),
  lajur: z.array(LajurSchema).min(1),
  baris: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))),
  jumlah: z.boolean().optional(),
});
export const ExcelSchema = z.object({
  nama_fail: z.string().min(1),
  helaian: z.array(HelaianSchema).min(1),
});
export type ExcelDoc = z.infer<typeof ExcelSchema>;

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): { ok: true; data: T } | { ok: false; error: string } {
  const r = schema.safeParse(stripNulls(input));
  if (r.success) return { ok: true, data: r.data };
  const msg = r.error.issues
    .slice(0, 8)
    .map((i) => `${i.path.join(".") || "(akar)"}: ${i.message}`)
    .join("; ");
  return { ok: false, error: msg };
}

/** Pecahkan teks kepada segmen biasa dan **tebal**. */
export function inlineRuns(text: string): { text: string; bold: boolean }[] {
  const out: { text: string; bold: boolean }[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), bold: false });
    out.push({ text: m[1], bold: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), bold: false });
  return out.length ? out : [{ text: "", bold: false }];
}

export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/\.(docx|pdf|pptx|xlsx)$/i, "")
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 100)
    .replace(/^[._]+|[._]+$/g, "");
  return cleaned || "Dokumen";
}
