import { DOMParser, XMLSerializer, type Document as XDoc, type Element as XEl } from "@xmldom/xmldom";
import JSZip from "jszip";
import path from "path";
import { z } from "zod";

/**
 * Edit fail Excel (.xlsx) asal secara terus pada XML: gaya sel, warna, sempadan, lebar lajur,
 * sel bergabung, formula, format bersyarat, carta dan helaian lain semuanya kekal.
 *
 * Operasi dijalankan satu demi satu; nombor baris merujuk keadaan SEMASA (selepas operasi sebelumnya).
 * Apabila baris disisip/dipadam, rujukan formula, sel bergabung, jadual, format bersyarat,
 * pengesahan data, nama julat dan carta dikemas kini seperti Excel.
 */

const S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT = "http://schemas.openxmlformats.org/package/2006/content-types";
const C_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const XML_NS = "http://www.w3.org/XML/1998/namespace";

// ---------- Skema operasi ----------

const n = z.number().int().positive();
const Nilai = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const Sel = z.string().regex(/^\$?[A-Za-z]{1,3}\$?\d+$/, "rujukan sel seperti B5");
const Helaian = z.string().optional();

export const OperasiExcelSchema = z.discriminatedUnion("jenis", [
  z.object({ jenis: z.literal("isi_sel"), helaian: Helaian, sel: Sel, nilai: Nilai }),
  z.object({ jenis: z.literal("isi_julat"), helaian: Helaian, mula: Sel, nilai: z.array(z.array(Nilai)).min(1) }),
  z.object({ jenis: z.literal("kosongkan"), helaian: Helaian, julat: z.string().min(2) }),
  z.object({
    jenis: z.literal("sisip_baris"),
    helaian: Helaian,
    sebelum_baris: n,
    bilangan: n.optional(),
    nilai: z.array(z.array(Nilai)).optional(),
    lajur_mula: z.string().regex(/^[A-Za-z]{1,3}$/).optional(),
    gaya_dari_baris: n.optional(),
  }),
  z.object({ jenis: z.literal("padam_baris"), helaian: Helaian, dari: n, hingga: n.optional() }),
  z.object({ jenis: z.literal("ganti_teks"), cari: z.string().min(1), ganti: z.string() }),
]);
export type OperasiExcel = z.infer<typeof OperasiExcelSchema>;

export const EditExcelSchema = z.object({
  id: z.string().min(1),
  nama_fail: z.string().min(1),
  operasi: z.array(OperasiExcelSchema).min(1),
  juga_pdf: z.boolean().optional(),
});

// ---------- Utiliti ----------

const kids = (el: XEl, local?: string, ns = S): XEl[] => {
  const out: XEl[] = [];
  for (let c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType !== 1) continue;
    const e = c as XEl;
    if (!local || (e.localName === local && e.namespaceURI === ns)) out.push(e);
  }
  return out;
};
const first = (el: XEl, local: string, ns = S) => kids(el, local, ns)[0] ?? null;
const all = (el: XDoc | XEl, local: string, ns = S) => Array.from(el.getElementsByTagNameNS(ns, local)) as XEl[];

function parseXml(xml: string): XDoc {
  const errors: string[] = [];
  const doc = new DOMParser({ onError: (lvl: string, msg: string) => void (lvl === "fatalError" && errors.push(msg)) }).parseFromString(xml, "text/xml");
  if (errors.length) throw new Error(`Fail Excel rosak: ${errors[0]}`);
  return doc;
}
function serialize(doc: XDoc): string {
  const xml = new XMLSerializer().serializeToString(doc);
  return xml.startsWith("<?xml") ? xml : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${xml}`;
}

export function colNum(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
export function colName(n: number): string {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
function parseCell(ref: string): { c: number; r: number } {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) throw new Error(`Rujukan sel tidak sah: ${ref}`);
  return { c: colNum(m[1]), r: Number(m[2]) };
}
function parseRange(ref: string): { c1: number; r1: number; c2: number; r2: number } {
  const [a, b] = ref.split(":");
  const p = parseCell(a);
  const q = b ? parseCell(b) : p;
  return { c1: Math.min(p.c, q.c), r1: Math.min(p.r, q.r), c2: Math.max(p.c, q.c), r2: Math.max(p.r, q.r) };
}

// ---------- Rujukan dalam formula ----------

/** Fungsi pemetaan julat baris: pulangkan [r1, r2] baharu, atau null jika rujukan hilang (#REF!). */
type RowMap = (r1: number, r2: number, ctx: { selfRow?: number; noExpand?: boolean }) => [number, number] | null;

const SHEET_PREFIX = String.raw`(?:'((?:[^']|'')+)'|([A-Za-z0-9_.À-￿]+))!`;
const REF_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9_.$\]'])(?:${SHEET_PREFIX})?` +
    String.raw`(?:(\$?)([A-Z]{1,3})(\$?)(\d+)(?::(\$?)([A-Z]{1,3})(\$?)(\d+))?|(\$?)(\d+):(\$?)(\d+)|(\$?[A-Z]{1,3}:\$?[A-Z]{1,3}))(?![\w(!])`,
  "g",
);

/**
 * Ubah setiap rujukan sel dalam formula. fn menerima nama helaian (null = helaian sendiri)
 * dan kedudukan; pulangkan null untuk biarkan, atau rentetan baharu.
 */
function mapFormula(
  formula: string,
  fn: (sheet: string | null, ref: { c1?: number; r1?: number; c2?: number; r2?: number; abs: boolean[] }) => string | null,
): string {
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((seg, i) => {
      if (i % 2 === 1) return seg; // rentetan dalam petikan
      return seg.replace(REF_RE, (whole, q, uq, a1, c1, a2, r1, a3, c2, a4, r2, b1, rr1, b2, rr2, colRange) => {
        if (colRange) return whole; // A:A, tidak terjejas oleh baris
        const sheet = q ? q.replace(/''/g, "'") : uq ?? null;
        const prefix = q ? `'${q}'!` : uq ? `${uq}!` : "";
        let ref;
        if (c1) {
          ref = { c1: colNum(c1), r1: +r1, c2: c2 ? colNum(c2) : undefined, r2: r2 ? +r2 : undefined, abs: [!!a1, !!a2, !!a3, !!a4] };
        } else {
          ref = { r1: +rr1, r2: +rr2, abs: [false, !!b1, false, !!b2] };
        }
        const out = fn(sheet, ref);
        if (out === null) return whole;
        if (out === "#REF!") return `${prefix}#REF!`;
        return prefix + out;
      });
    })
    .join("");
}

function refText(ref: { c1?: number; r1?: number; c2?: number; r2?: number; abs: boolean[] }): string {
  const [a1, a2, a3, a4] = ref.abs;
  if (ref.c1 === undefined) return `${a2 ? "$" : ""}${ref.r1}:${a4 ? "$" : ""}${ref.r2}`;
  const one = `${a1 ? "$" : ""}${colName(ref.c1)}${a2 ? "$" : ""}${ref.r1}`;
  if (ref.c2 === undefined) return one;
  return `${one}:${a3 ? "$" : ""}${colName(ref.c2)}${a4 ? "$" : ""}${ref.r2}`;
}

/** Anjak rujukan relatif (tanpa $) sebanyak dr/dc: untuk menukar formula kongsi kepada formula biasa. */
function translateFormula(formula: string, dr: number, dc: number): string {
  if (!dr && !dc) return formula;
  return mapFormula(formula, (_s, ref) => {
    const out = { ...ref };
    const [a1, a2, a3, a4] = ref.abs;
    if (out.c1 !== undefined && !a1) out.c1 += dc;
    if (out.r1 !== undefined && !a2) out.r1 += dr;
    if (out.c2 !== undefined && !a3) out.c2 += dc;
    if (out.r2 !== undefined && !a4) out.r2 += dr;
    return refText(out);
  });
}

function shiftFormula(formula: string, ownSheet: string | null, target: string, map: RowMap, selfRow?: number): string {
  return mapFormula(formula, (sheet, ref) => {
    const sh = sheet ?? ownSheet;
    if (!sh || sh.toLowerCase() !== target.toLowerCase()) return null;
    const r1 = ref.r1!;
    const r2 = ref.r2 ?? r1;
    const res = map(r1, r2, { selfRow });
    if (!res) return "#REF!";
    if (res[0] === r1 && res[1] === r2) return null;
    return refText({ ...ref, r1: res[0], r2: ref.r2 === undefined ? undefined : res[1] });
  });
}

/** Anjak teks julat biasa (cth "A5:F10" atau senarai "A1:B2 D4") tanpa nama helaian. */
function shiftRangeList(text: string, map: RowMap, noExpand = false): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => {
      const g = parseRange(part);
      const res = map(g.r1, g.r2, { noExpand });
      if (!res) return null;
      return res[0] === res[1] && g.c1 === g.c2 ? `${colName(g.c1)}${res[0]}` : `${colName(g.c1)}${res[0]}:${colName(g.c2)}${res[1]}`;
    })
    .filter(Boolean)
    .join(" ");
}

/**
 * expandAdjacent: baris baharu menyambung senarai di atasnya, jadi julat yang berakhir tepat di atas
 * baris sisipan (cth SUM(E5:E10) dengan jumlah di baris 11, format bersyarat, jadual, carta) dipanjangkan
 * untuk merangkumi baris baharu. Formula dalam helaian yang sama hanya dipanjangkan jika ia berada di bawah.
 */
function insertMap(at: number, count: number, expandAdjacent: boolean): RowMap {
  return (r1, r2, ctx) => {
    let a = r1 >= at ? r1 + count : r1;
    let b = r2 >= at ? r2 + count : r2;
    // Formula dalam helaian sama: panjangkan jika ia di bawah sisipan atau di atas julat (cth jumlah di kepala),
    // tetapi bukan jumlah berjalan di dalam julat itu sendiri.
    const grow = ctx.selfRow !== undefined ? ctx.selfRow >= at || (expandAdjacent && ctx.selfRow < r1) : expandAdjacent && !ctx.noExpand;
    if (r2 === at - 1 && r1 < r2 && grow) b = r2 + count;
    if (a > b) [a, b] = [b, a];
    return [a, b];
  };
}

function deleteMap(from: number, to: number): RowMap {
  const count = to - from + 1;
  return (r1, r2) => {
    if (r2 < from) return [r1, r2];
    if (r1 > to) return [r1 - count, r2 - count];
    const a = r1 < from ? r1 : from;
    const b = r2 > to ? r2 - count : from - 1;
    return b < a ? null : [a, b];
  };
}

// ---------- Buku kerja ----------

interface Sheet {
  name: string;
  path: string;
  doc: XDoc;
  data: XEl;
}

interface Book {
  zip: JSZip;
  wb: XDoc;
  sheets: Sheet[];
  sst: XDoc | null;
  sstPath: string | null;
  strings: string[];
  dateXf: Set<number>;
  textXf: Set<number>;
  date1904: boolean;
  tables: { path: string; doc: XDoc; sheet: string }[];
  charts: { path: string; doc: XDoc }[];
}

function resolveTarget(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  return path.posix.normalize(path.posix.join(path.posix.dirname(base), target));
}

async function readRels(zip: JSZip, part: string): Promise<{ id: string; type: string; target: string }[]> {
  const relsPath = path.posix.join(path.posix.dirname(part), "_rels", `${path.posix.basename(part)}.rels`);
  const f = zip.file(relsPath);
  if (!f) return [];
  const doc = parseXml(await f.async("string"));
  return all(doc, "Relationship", PKG).map((r) => ({
    id: r.getAttribute("Id") ?? "",
    type: r.getAttribute("Type") ?? "",
    target: r.getAttribute("TargetMode") === "External" ? "" : resolveTarget(part, r.getAttribute("Target") ?? ""),
  }));
}

function siText(si: XEl): string {
  return all(si, "t")
    .filter((t) => !(t.parentNode && (t.parentNode as XEl).localName === "rPh"))
    .map((t) => t.textContent ?? "")
    .join("");
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

async function load(buf: Buffer): Promise<Book> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch {
    throw new Error("Fail ini bukan .xlsx yang sah (mungkin rosak atau dilindungi kata laluan).");
  }
  const wbPath = "xl/workbook.xml";
  const wbFile = zip.file(wbPath);
  if (!wbFile) throw new Error("Fail ini bukan buku kerja Excel (.xlsx).");
  const wb = parseXml(await wbFile.async("string"));
  const rels = await readRels(zip, wbPath);

  const sheets: Sheet[] = [];
  for (const s of all(wb, "sheet")) {
    const rel = rels.find((r) => r.id === s.getAttributeNS(R_NS, "id"));
    if (!rel || !rel.type.endsWith("/worksheet")) continue;
    const f = zip.file(rel.target);
    if (!f) continue;
    const doc = parseXml(await f.async("string"));
    const data = all(doc, "sheetData")[0];
    if (!data) continue;
    sheets.push({ name: s.getAttribute("name") ?? rel.target, path: rel.target, doc, data });
  }
  if (!sheets.length) throw new Error("Tiada helaian dijumpai dalam fail Excel ini.");

  const sstRel = rels.find((r) => r.type.endsWith("/sharedStrings"));
  const sstFile = sstRel && zip.file(sstRel.target);
  const sst = sstFile ? parseXml(await sstFile.async("string")) : null;
  const strings = sst ? kids(sst.documentElement as unknown as XEl, "si").map(siText) : [];

  const dateXf = new Set<number>();
  const textXf = new Set<number>();
  const stRel = rels.find((r) => r.type.endsWith("/styles"));
  const stFile = stRel && zip.file(stRel.target);
  if (stFile) {
    const st = parseXml(await stFile.async("string"));
    const custom = new Map<number, string>();
    for (const nf of all(st, "numFmt")) custom.set(Number(nf.getAttribute("numFmtId")), nf.getAttribute("formatCode") ?? "");
    const cellXfs = all(st, "cellXfs")[0];
    if (cellXfs) {
      kids(cellXfs, "xf").forEach((xf, i) => {
        const id = Number(xf.getAttribute("numFmtId") ?? 0);
        const code = (custom.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
        if (BUILTIN_DATE.has(id) || (custom.has(id) && /[dy]/i.test(code) && !/^(General|@)$/i.test(code))) dateXf.add(i);
        if (id === 49 || code === "@") textXf.add(i);
      });
    }
  }

  const tables: Book["tables"] = [];
  for (const sh of sheets) {
    for (const r of await readRels(zip, sh.path)) {
      if (!r.type.endsWith("/table")) continue;
      const f = zip.file(r.target);
      if (f) tables.push({ path: r.target, doc: parseXml(await f.async("string")), sheet: sh.name });
    }
  }
  const charts: Book["charts"] = [];
  for (const name of Object.keys(zip.files).filter((f) => /^xl\/charts\/chart\d+\.xml$/.test(f))) {
    charts.push({ path: name, doc: parseXml(await zip.file(name)!.async("string")) });
  }

  const wbPr = all(wb, "workbookPr")[0];
  const book: Book = {
    zip,
    wb,
    sheets,
    sst,
    sstPath: sstRel?.target ?? null,
    strings,
    dateXf,
    textXf,
    date1904: ["1", "true"].includes(wbPr?.getAttribute("date1904") ?? ""),
    tables,
    charts,
  };
  for (const sh of sheets) normalize(sh);
  return book;
}

/** Pastikan setiap baris/sel ada atribut r, dan tukar formula kongsi kepada formula biasa. */
function normalize(sh: Sheet) {
  let r = 0;
  const masters = new Map<string, { text: string; r: number; c: number }>();
  const dependents: { f: XEl; r: number; c: number }[] = [];
  for (const row of kids(sh.data, "row")) {
    r = Number(row.getAttribute("r")) || r + 1;
    row.setAttribute("r", String(r));
    let c = 0;
    for (const cell of kids(row, "c")) {
      const ref = cell.getAttribute("r");
      c = ref ? parseCell(ref).c : c + 1;
      cell.setAttribute("r", `${colName(c)}${r}`);
      const f = first(cell, "f");
      if (f && f.getAttribute("t") === "shared") {
        const si = f.getAttribute("si") ?? "";
        if (f.getAttribute("ref") && (f.textContent ?? "").trim()) masters.set(si, { text: f.textContent ?? "", r, c });
        else dependents.push({ f, r, c });
      }
    }
  }
  for (const d of dependents) {
    const m = masters.get(d.f.getAttribute("si") ?? "");
    if (!m) continue;
    setText(d.f, translateFormula(m.text, d.r - m.r, d.c - m.c));
  }
  for (const f of all(sh.data, "f")) {
    if (f.getAttribute("t") === "shared" && masters.has(f.getAttribute("si") ?? "")) {
      f.removeAttribute("t");
      f.removeAttribute("si");
      f.removeAttribute("ref");
    }
  }
}

function setText(el: XEl, text: string) {
  while (el.firstChild) el.removeChild(el.firstChild);
  el.appendChild((el.ownerDocument as XDoc).createTextNode(text));
}

function sheetByName(book: Book, name?: string): Sheet {
  if (!name) return book.sheets[0];
  const sh = book.sheets.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
  if (!sh) throw new Error(`Helaian "${name}" tiada. Helaian yang ada: ${book.sheets.map((s) => `"${s.name}"`).join(", ")}.`);
  return sh;
}

// ---------- Baca nilai ----------

function cellValue(book: Book, cell: XEl): string {
  const t = cell.getAttribute("t");
  const v = first(cell, "v")?.textContent ?? "";
  if (t === "s") return book.strings[Number(v)] ?? "";
  if (t === "inlineStr") {
    const is = first(cell, "is");
    return is ? siText(is) : "";
  }
  if (t === "b") return v === "1" ? "TRUE" : v === "" ? "" : "FALSE";
  return v;
}

function excelDate(serial: number, date1904: boolean): string {
  const ms = Math.round((serial + (date1904 ? 1462 : 0)) * 86400000) + Date.UTC(1899, 11, 30);
  return new Date(ms).toISOString().slice(0, 10);
}

function displayCell(book: Book, cell: XEl, computed?: Map<string, string>): string | null {
  const ref = cell.getAttribute("r")!;
  const f = first(cell, "f");
  const s = Number(cell.getAttribute("s") ?? 0);
  let v = cellValue(book, cell);
  if (f && !v && computed?.has(ref)) v = computed.get(ref)!;
  const t = cell.getAttribute("t");
  const isText = t === "s" || t === "inlineStr" || t === "str";
  let shown: string;
  if (v === "") shown = "";
  else if (isText) shown = JSON.stringify(v);
  else if (book.dateXf.has(s) && /^-?\d+(\.\d+)?$/.test(v)) shown = `${excelDate(Number(v), book.date1904)} (tarikh)`;
  else shown = v;
  if (f) return `${ref}: =${f.textContent ?? ""} → ${shown || "?"}`;
  return shown ? `${ref}: ${shown}` : null;
}

const STRUKTUR_MAX = 60_000;

/**
 * Struktur buku kerja untuk staf AI. computed: nilai formula yang dikira semula (pilihan),
 * ikut helaian -> sel -> nilai, untuk formula yang belum ada nilai tersimpan.
 */
export async function excelStructure(
  buf: Buffer,
  nama: string,
  opts: { helaian?: string; mula_baris?: number; computed?: Map<string, Map<string, string>> } = {},
): Promise<string> {
  const book = await load(buf);
  const lines: string[] = [`Fail: ${nama}`];
  lines.push(
    `Helaian: ${book.sheets.map((s) => `"${s.name}" (${all(s.doc, "dimension")[0]?.getAttribute("ref") ?? "?"})`).join(", ")}`,
    'Format: "teks" dalam petikan, nombor tanpa petikan, =formula → nilai, (tarikh) = sel bertarikh. "Kosong bergaya" = baris kosong yang sudah ada format (sedia diisi).',
  );
  const targets = opts.helaian ? [sheetByName(book, opts.helaian)] : book.sheets;
  let size = lines.join("\n").length;
  let cut = false;
  for (const sh of targets) {
    if (cut) break;
    const merges = all(sh.doc, "mergeCell").map((m) => m.getAttribute("ref"));
    const tbls = book.tables.filter((t) => t.sheet === sh.name).map((t) => `${t.doc.documentElement?.getAttribute("displayName")} ${t.doc.documentElement?.getAttribute("ref")}`);
    lines.push("", `=== Helaian "${sh.name}" ===`);
    if (merges.length) lines.push(`Sel bergabung: ${merges.slice(0, 40).join(", ")}${merges.length > 40 ? " ..." : ""}`);
    if (tbls.length) lines.push(`Jadual Excel: ${tbls.join(", ")}`);
    const computed = opts.computed?.get(sh.name);
    let emptyRun: [number, number] | null = null;
    const flushEmpty = () => {
      if (emptyRun) lines.push(emptyRun[0] === emptyRun[1] ? `Baris ${emptyRun[0]}: (kosong bergaya)` : `Baris ${emptyRun[0]}-${emptyRun[1]}: (kosong bergaya)`);
      emptyRun = null;
    };
    for (const row of kids(sh.data, "row")) {
      const r = Number(row.getAttribute("r"));
      if (opts.mula_baris && r < opts.mula_baris) continue;
      const cells = kids(row, "c")
        .map((c) => displayCell(book, c, computed))
        .filter(Boolean) as string[];
      if (!cells.length) {
        if (kids(row, "c").some((c) => c.getAttribute("s") && c.getAttribute("s") !== "0")) {
          if (emptyRun && emptyRun[1] === r - 1) emptyRun[1] = r;
          else {
            flushEmpty();
            emptyRun = [r, r];
          }
        }
        continue;
      }
      flushEmpty();
      const line = `Baris ${r}: ${cells.join(" | ")}`;
      if (size + line.length > STRUKTUR_MAX) {
        lines.push(`(Dipotong kerana panjang. Panggil semula struktur_excel dengan helaian="${sh.name}" dan mula_baris=${r}.)`);
        cut = true;
        break;
      }
      lines.push(line);
      size += line.length + 1;
    }
    if (!cut) flushEmpty();
  }
  return lines.join("\n");
}

/** Nilai formula daripada salinan yang sudah dikira semula (cth melalui LibreOffice). */
export async function cachedFormulaValues(buf: Buffer): Promise<Map<string, Map<string, string>>> {
  const book = await load(buf);
  const out = new Map<string, Map<string, string>>();
  for (const sh of book.sheets) {
    const m = new Map<string, string>();
    for (const c of all(sh.data, "c")) if (first(c, "f")) m.set(c.getAttribute("r")!, cellValue(book, c));
    out.set(sh.name, m);
  }
  return out;
}

export async function hasUncachedFormulas(buf: Buffer): Promise<boolean> {
  const book = await load(buf);
  return book.sheets.some((sh) => all(sh.data, "c").some((c) => first(c, "f") && !first(c, "v")));
}

// ---------- Tulis sel ----------

function findRow(sh: Sheet, r: number, create: boolean): XEl | null {
  let before: XEl | null = null;
  for (const row of kids(sh.data, "row")) {
    const rr = Number(row.getAttribute("r"));
    if (rr === r) return row;
    if (rr > r) {
      before = row;
      break;
    }
  }
  if (!create) return null;
  const row = sh.doc.createElementNS(S, "row");
  row.setAttribute("r", String(r));
  sh.data.insertBefore(row, before);
  return row;
}

function findCell(sh: Sheet, c: number, r: number, create: boolean): XEl | null {
  const row = findRow(sh, r, create);
  if (!row) return null;
  let before: XEl | null = null;
  for (const cell of kids(row, "c")) {
    const cc = parseCell(cell.getAttribute("r")!).c;
    if (cc === c) return cell;
    if (cc > c) {
      before = cell;
      break;
    }
  }
  if (!create) return null;
  const cell = sh.doc.createElementNS(S, "c");
  cell.setAttribute("r", `${colName(c)}${r}`);
  // Gaya: lajur (cols) atau baris, supaya sel baharu tidak kelihatan janggal.
  const style = row.getAttribute("customFormat") === "1" ? row.getAttribute("s") : colStyle(sh, c);
  if (style && style !== "0") cell.setAttribute("s", style);
  row.insertBefore(cell, before);
  row.removeAttribute("spans");
  return cell;
}

function colStyle(sh: Sheet, c: number): string | null {
  for (const col of all(sh.doc, "col")) {
    if (c >= Number(col.getAttribute("min")) && c <= Number(col.getAttribute("max"))) return col.getAttribute("style");
  }
  return null;
}

type Val = string | number | boolean | null;

function setCellValue(book: Book, sh: Sheet, cell: XEl, val: Val) {
  for (const k of kids(cell)) if (["v", "f", "is"].includes(k.localName ?? "")) cell.removeChild(k);
  cell.removeAttribute("t");
  const doc = sh.doc;
  const s = Number(cell.getAttribute("s") ?? 0);
  const add = (local: string, text: string) => {
    const e = doc.createElementNS(S, local);
    e.appendChild(doc.createTextNode(text));
    cell.appendChild(e);
    return e;
  };
  if (val === null || val === "") return;
  if (typeof val === "boolean") {
    cell.setAttribute("t", "b");
    add("v", val ? "1" : "0");
    return;
  }
  if (typeof val === "number") {
    add("v", String(val));
    return;
  }
  if (val.startsWith("=") && val.length > 1) {
    add("f", val.slice(1));
    return;
  }
  if (!book.textXf.has(s)) {
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
    if (iso && book.dateXf.has(s)) {
      const serial = (Date.UTC(+iso[1], +iso[2] - 1, +iso[3]) - Date.UTC(1899, 11, 30)) / 86400000 - (book.date1904 ? 1462 : 0);
      add("v", String(serial));
      return;
    }
    // Nombor dalam bentuk teks (bukan kod bermula 0 atau nombor panjang seperti no. KP)
    if (/^-?(0|[1-9]\d{0,10})(\.\d+)?$/.test(val)) {
      add("v", String(Number(val)));
      return;
    }
  }
  cell.setAttribute("t", "inlineStr");
  const is = doc.createElementNS(S, "is");
  const t = doc.createElementNS(S, "t");
  t.setAttributeNS(XML_NS, "xml:space", "preserve");
  t.appendChild(doc.createTextNode(val));
  is.appendChild(t);
  cell.appendChild(is);
}

// ---------- Sisip / padam baris ----------

function applyRowMap(book: Book, sh: Sheet, map: RowMap, rowShift: (r: number) => number | null) {
  // 1. Kedudukan baris dan sel dalam helaian sasaran
  for (const row of kids(sh.data, "row")) {
    const r = Number(row.getAttribute("r"));
    const nr = rowShift(r);
    if (nr === null) {
      sh.data.removeChild(row);
      continue;
    }
    if (nr !== r) {
      row.setAttribute("r", String(nr));
      for (const c of kids(row, "c")) c.setAttribute("r", `${colName(parseCell(c.getAttribute("r")!).c)}${nr}`);
    }
  }

  // 2. Formula dalam semua helaian
  for (const other of book.sheets) {
    for (const cell of all(other.data, "c")) {
      const f = first(cell, "f");
      if (!f) continue;
      // Untuk helaian sasaran, baris sel formula sudah dianjak; guna baris asal untuk peraturan jumlah (insertMap).
      const selfRow = other === sh ? originalRow(parseCell(cell.getAttribute("r")!).r, rowShift) : undefined;
      const ref = f.getAttribute("ref");
      const text = f.textContent ?? "";
      if (text) {
        const next = shiftFormula(text, other.name, sh.name, map, selfRow);
        if (next !== text) {
          setText(f, next);
          const v = first(cell, "v");
          if (v) cell.removeChild(v);
        }
      }
      if (ref && other === sh) f.setAttribute("ref", shiftRangeList(ref, map, true) || ref);
    }
  }

  // 3. Nama julat (definedNames), termasuk kawasan cetakan
  for (const dn of all(book.wb, "definedName")) {
    const text = dn.textContent ?? "";
    const next = shiftFormula(text, null, sh.name, map);
    if (next !== text) setText(dn, next);
  }

  // 4. Sel bergabung, pautan, penapis, format bersyarat, pengesahan data
  for (const m of all(sh.doc, "mergeCell")) {
    const next = shiftRangeList(m.getAttribute("ref") ?? "", map, true);
    if (next && next.includes(":")) m.setAttribute("ref", next);
    else m.parentNode?.removeChild(m);
  }
  const mc = all(sh.doc, "mergeCells")[0];
  if (mc) {
    const count = kids(mc, "mergeCell").length;
    if (count) mc.setAttribute("count", String(count));
    else mc.parentNode?.removeChild(mc);
  }
  for (const h of all(sh.doc, "hyperlink")) {
    const next = shiftRangeList(h.getAttribute("ref") ?? "", map, true);
    if (next) h.setAttribute("ref", next);
    else h.parentNode?.removeChild(h);
  }
  for (const af of all(sh.doc, "autoFilter")) {
    const next = shiftRangeList(af.getAttribute("ref") ?? "", map);
    if (next) af.setAttribute("ref", next);
  }
  for (const tag of ["conditionalFormatting", "dataValidation"]) {
    for (const el of all(sh.doc, tag)) {
      const next = shiftRangeList(el.getAttribute("sqref") ?? "", map);
      if (!next) {
        el.parentNode?.removeChild(el);
        continue;
      }
      el.setAttribute("sqref", next);
      for (const fe of [...all(el, "formula"), ...all(el, "formula1"), ...all(el, "formula2")]) {
        const text = fe.textContent ?? "";
        const nt = shiftFormula(text, sh.name, sh.name, map);
        if (nt !== text) setText(fe, nt);
      }
    }
  }
  const dvs = all(sh.doc, "dataValidations")[0];
  if (dvs) dvs.setAttribute("count", String(kids(dvs, "dataValidation").length));
  for (const brk of all(sh.doc, "rowBreaks").flatMap((rb) => all(rb, "brk"))) {
    const id = Number(brk.getAttribute("id"));
    const res = map(id, id, { noExpand: true });
    if (res) brk.setAttribute("id", String(res[0]));
  }

  // 5. Jadual Excel (ListObject)
  for (const t of book.tables.filter((x) => x.sheet === sh.name)) {
    const root = t.doc.documentElement as unknown as XEl;
    const next = shiftRangeList(root.getAttribute("ref") ?? "", map);
    if (next) root.setAttribute("ref", next);
    for (const af of all(t.doc, "autoFilter")) {
      const n2 = shiftRangeList(af.getAttribute("ref") ?? "", map);
      if (n2) af.setAttribute("ref", n2);
    }
  }

  // 6. Carta yang merujuk helaian ini
  for (const ch of book.charts) {
    for (const f of all(ch.doc, "f", C_NS)) {
      const text = f.textContent ?? "";
      const next = shiftFormula(text, null, sh.name, map);
      if (next !== text) setText(f, next);
    }
  }
}

/** Cari baris asal daripada baris semasa (fungsi anjakan adalah monotonik). */
function originalRow(current: number, rowShift: (r: number) => number | null): number {
  for (let r = current; r >= 1; r--) if (rowShift(r) === current) return r;
  return current;
}

function insertRows(book: Book, sh: Sheet, at: number, count: number, styleFrom?: number): void {
  const tplNo = styleFrom ?? (at > 1 ? at - 1 : at);
  const tpl = findRow(sh, tplNo, false);
  const tplAttrs: [string, string][] = [];
  const tplCells: [number, string][] = [];
  if (tpl) {
    for (const a of ["s", "customFormat", "ht", "customHeight", "outlineLevel"]) {
      const v = tpl.getAttribute(a);
      if (v !== null && v !== "") tplAttrs.push([a, v]);
    }
    for (const c of kids(tpl, "c")) {
      const s = c.getAttribute("s");
      if (s) tplCells.push([parseCell(c.getAttribute("r")!).c, s]);
    }
  }
  const extendsListAbove = at > 1 && tplNo === at - 1;
  applyRowMap(book, sh, insertMap(at, count, extendsListAbove), (r) => (r >= at ? r + count : r));
  for (let k = 0; k < count; k++) {
    const row = findRow(sh, at + k, true)!;
    for (const [a, v] of tplAttrs) row.setAttribute(a, v);
    for (const [c, s] of tplCells) findCell(sh, c, at + k, true)!.setAttribute("s", s);
  }
}

function deleteRows(book: Book, sh: Sheet, from: number, to: number): void {
  const count = to - from + 1;
  applyRowMap(book, sh, deleteMap(from, to), (r) => (r < from ? r : r > to ? r - count : null));
}

// ---------- Ganti teks ----------

function replaceIn(nodes: XEl[], find: string, repl: string): number {
  let count = 0;
  for (const t of nodes) {
    const text = t.textContent ?? "";
    if (!text.includes(find)) continue;
    count += text.split(find).length - 1;
    setText(t, text.split(find).join(repl));
  }
  if (count) return count;
  // Teks terpecah antara beberapa run format: satukan ke run pertama.
  const full = nodes.map((t) => t.textContent ?? "").join("");
  if (!full.includes(find)) return 0;
  setText(nodes[0], full.split(find).join(repl));
  nodes.slice(1).forEach((t) => setText(t, ""));
  return full.split(find).length - 1;
}

// ---------- Edit ----------

function updateDimension(sh: Sheet) {
  let minR = Infinity, maxR = 0, minC = Infinity, maxC = 0;
  for (const c of all(sh.data, "c")) {
    const p = parseCell(c.getAttribute("r")!);
    minR = Math.min(minR, p.r);
    maxR = Math.max(maxR, p.r);
    minC = Math.min(minC, p.c);
    maxC = Math.max(maxC, p.c);
  }
  const dim = all(sh.doc, "dimension")[0];
  if (dim && maxR) dim.setAttribute("ref", `${colName(minC)}${minR}:${colName(maxC)}${maxR}`);
}

/** Excel kira semula semua formula semasa dibuka; buang calcChain yang mungkin sudah lapuk. */
async function forceRecalc(book: Book) {
  const wbRoot = book.wb.documentElement as unknown as XEl;
  let calcPr = first(wbRoot, "calcPr");
  if (!calcPr) {
    calcPr = book.wb.createElementNS(S, "calcPr");
    const after = ["oleSize", "customWorkbookViews", "pivotCaches", "smartTagPr", "smartTagTypes", "webPublishing", "fileRecoveryPr", "webPublishObjects", "extLst"];
    const before = kids(wbRoot).find((k) => after.includes(k.localName ?? "")) ?? null;
    wbRoot.insertBefore(calcPr, before);
  }
  calcPr.setAttribute("fullCalcOnLoad", "1");

  const chain = Object.keys(book.zip.files).find((f) => /^xl\/calcChain\.xml$/i.test(f));
  if (!chain) return;
  book.zip.remove(chain);
  const relsPath = "xl/_rels/workbook.xml.rels";
  const relsFile = book.zip.file(relsPath);
  if (relsFile) {
    const rels = parseXml(await relsFile.async("string"));
    for (const r of all(rels, "Relationship", PKG)) if ((r.getAttribute("Type") ?? "").endsWith("/calcChain")) r.parentNode?.removeChild(r);
    book.zip.file(relsPath, serialize(rels));
  }
  const ctFile = book.zip.file("[Content_Types].xml");
  if (ctFile) {
    const ct = parseXml(await ctFile.async("string"));
    for (const o of all(ct, "Override", CT)) if (/calcChain/i.test(o.getAttribute("PartName") ?? "")) o.parentNode?.removeChild(o);
    book.zip.file("[Content_Types].xml", serialize(ct));
  }
}

export async function editExcel(buf: Buffer, ops: OperasiExcel[]): Promise<{ buf: Buffer; laporan: string[]; amaran: string[] }> {
  const book = await load(buf);
  const laporan: string[] = [];
  const amaran: string[] = [];

  const fillBlock = (sh: Sheet, c0: number, r0: number, rows: Val[][]) => {
    rows.forEach((vals, i) => vals.forEach((v, j) => setCellValue(book, sh, findCell(sh, c0 + j, r0 + i, true)!, v)));
  };

  ops.forEach((op, i) => {
    const no = `Operasi ${i + 1} (${op.jenis})`;
    try {
      switch (op.jenis) {
        case "isi_sel": {
          const sh = sheetByName(book, op.helaian);
          const p = parseCell(op.sel);
          setCellValue(book, sh, findCell(sh, p.c, p.r, true)!, op.nilai);
          laporan.push(`${no}: ${sh.name}!${colName(p.c)}${p.r} diisi.`);
          break;
        }
        case "isi_julat": {
          const sh = sheetByName(book, op.helaian);
          const p = parseCell(op.mula);
          fillBlock(sh, p.c, p.r, op.nilai);
          const w = Math.max(...op.nilai.map((r) => r.length));
          laporan.push(`${no}: ${sh.name}!${colName(p.c)}${p.r}:${colName(p.c + w - 1)}${p.r + op.nilai.length - 1} diisi.`);
          break;
        }
        case "kosongkan": {
          const sh = sheetByName(book, op.helaian);
          const g = parseRange(op.julat);
          let cleared = 0;
          for (let r = g.r1; r <= g.r2; r++) {
            for (let c = g.c1; c <= g.c2; c++) {
              const cell = findCell(sh, c, r, false);
              if (cell) {
                setCellValue(book, sh, cell, null);
                cleared++;
              }
            }
          }
          laporan.push(`${no}: ${sh.name}!${op.julat} dikosongkan (${cleared} sel, format kekal).`);
          break;
        }
        case "sisip_baris": {
          const sh = sheetByName(book, op.helaian);
          const count = op.nilai?.length ?? op.bilangan ?? 1;
          if (count > 1000) throw new Error("Maksimum 1000 baris sekali sisip.");
          insertRows(book, sh, op.sebelum_baris, count, op.gaya_dari_baris);
          if (op.nilai) fillBlock(sh, colNum(op.lajur_mula ?? "A"), op.sebelum_baris, op.nilai);
          laporan.push(
            `${no}: ${count} baris disisip di ${sh.name} baris ${op.sebelum_baris}-${op.sebelum_baris + count - 1}. ` +
              `Baris ${op.sebelum_baris} dan ke bawah yang asal kini turun ${count} baris; formula dan julat sudah dikemas kini.`,
          );
          break;
        }
        case "padam_baris": {
          const sh = sheetByName(book, op.helaian);
          const to = op.hingga ?? op.dari;
          if (to < op.dari) throw new Error("'hingga' mesti sama atau lebih besar daripada 'dari'.");
          deleteRows(book, sh, op.dari, to);
          laporan.push(`${no}: baris ${op.dari}${to > op.dari ? `-${to}` : ""} dipadam dari ${sh.name}; baris di bawahnya naik ${to - op.dari + 1}.`);
          break;
        }
        case "ganti_teks": {
          let count = 0;
          if (book.sst) for (const si of all(book.sst, "si")) count += replaceIn(all(si, "t"), op.cari, op.ganti);
          for (const sh of book.sheets) {
            for (const is of all(sh.data, "is")) count += replaceIn(all(is, "t"), op.cari, op.ganti);
            for (const tag of ["oddHeader", "oddFooter", "evenHeader", "evenFooter", "firstHeader", "firstFooter"]) {
              for (const h of all(sh.doc, tag)) count += replaceIn([h], op.cari, op.ganti);
            }
          }
          if (count) laporan.push(`${no}: "${op.cari}" diganti di ${count} tempat.`);
          else amaran.push(`${no}: teks "${op.cari}" tidak dijumpai.`);
          break;
        }
      }
    } catch (e) {
      amaran.push(`${no}: GAGAL - ${e instanceof Error ? e.message : String(e)}`);
    }
  });

  // Nilai formula tersimpan mungkin sudah lapuk; buang supaya dikira semula.
  for (const sh of book.sheets) {
    for (const c of all(sh.data, "c")) {
      if (!first(c, "f")) continue;
      const v = first(c, "v");
      if (v) c.removeChild(v);
      if (["str", "b", "e"].includes(c.getAttribute("t") ?? "")) c.removeAttribute("t");
    }
    updateDimension(sh);
    book.zip.file(sh.path, serialize(sh.doc));
  }
  if (book.sst && book.sstPath) book.zip.file(book.sstPath, serialize(book.sst));
  for (const t of book.tables) book.zip.file(t.path, serialize(t.doc));
  for (const ch of book.charts) book.zip.file(ch.path, serialize(ch.doc));
  await forceRecalc(book);
  book.zip.file("xl/workbook.xml", serialize(book.wb));

  const out = await book.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { buf: out, laporan, amaran };
}

/** Teks biasa (dipisah tab) bagi setiap helaian, untuk teks rujukan. Tidak bergantung pada exceljs. */
export async function excelPlainText(buf: Buffer): Promise<string> {
  const book = await load(buf);
  return book.sheets
    .map((sh) => {
      const rows = kids(sh.data, "row")
        .map((row) => {
          const vals: string[] = [];
          for (const c of kids(row, "c")) {
            const col = parseCell(c.getAttribute("r")!).c;
            let v = cellValue(book, c);
            const t = c.getAttribute("t");
            if (!v && first(c, "f")) v = `=${first(c, "f")!.textContent ?? ""}`;
            else if (v && (!t || t === "n") && book.dateXf.has(Number(c.getAttribute("s") ?? 0)) && /^-?\d+(\.\d+)?$/.test(v)) v = excelDate(Number(v), book.date1904);
            vals[col - 1] = v;
          }
          return Array.from(vals, (v) => v ?? "").join("\t");
        })
        .filter((line) => line.trim());
      return `--- Helaian: ${sh.name} ---\n${rows.join("\n")}`;
    })
    .join("\n\n");
}
