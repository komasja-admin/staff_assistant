import { DOMParser, XMLSerializer, type Document as XDoc, type Element as XEl, type Node as XNode } from "@xmldom/xmldom";
import JSZip from "jszip";
import { z } from "zod";

/**
 * Edit fail Word (.docx) asal secara terus pada XML: semua format, kepala surat, logo, gaya,
 * penomboran dan jadual kekal. Staf hanya ubah teks/perenggan/baris yang perlu.
 *
 * Penomboran: perenggan P1..Pn (ikut urutan dokumen, termasuk dalam jadual) dan jadual J1..Jn.
 * Semua operasi dalam satu panggilan merujuk nombor ASAL daripada struktur_word.
 */

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const W14 = "http://schemas.microsoft.com/office/word/2010/wordml";

// ---------- Skema operasi ----------

const n = z.number().int().positive();
export const OperasiSchema = z.discriminatedUnion("jenis", [
  z.object({ jenis: z.literal("ganti_teks"), cari: z.string().min(1), ganti: z.string(), semua: z.boolean().optional() }),
  z.object({ jenis: z.literal("ganti_perenggan"), p: n, teks: z.string() }),
  z.object({
    jenis: z.literal("tambah_perenggan"),
    selepas: n.optional(),
    sebelum: n.optional(),
    teks: z.union([z.string(), z.array(z.string()).min(1)]),
    gaya_dari: n.optional(),
  }),
  z.object({ jenis: z.literal("padam_perenggan"), p: n, hingga: n.optional() }),
  z.object({ jenis: z.literal("isi_sel"), jadual: n, baris: n, lajur: n, teks: z.string() }),
  z.object({
    jenis: z.literal("tambah_baris"),
    jadual: n,
    selepas_baris: n,
    baris: z.array(z.array(z.union([z.string(), z.number()]))).min(1),
    gaya_dari_baris: n.optional(),
  }),
  z.object({ jenis: z.literal("padam_baris"), jadual: n, baris: z.array(n).min(1) }),
  z.object({ jenis: z.literal("padam_jadual"), jadual: n }),
]);
export type Operasi = z.infer<typeof OperasiSchema>;

export const EditWordSchema = z.object({
  id: z.string().min(1),
  nama_fail: z.string().min(1),
  operasi: z.array(OperasiSchema).min(1),
  juga_pdf: z.boolean().optional(),
});
export type EditWord = z.infer<typeof EditWordSchema>;

// ---------- Utiliti DOM ----------

function isW(node: XNode | null | undefined, local: string): boolean {
  return !!node && node.nodeType === 1 && (node as XEl).namespaceURI === W && (node as XEl).localName === local;
}

function kids(el: XEl): XEl[] {
  const out: XEl[] = [];
  for (let c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) out.push(c as XEl);
  return out;
}

function kidsW(el: XEl, local: string): XEl[] {
  return kids(el).filter((c) => isW(c, local));
}

function firstW(el: XEl, local: string): XEl | null {
  return kidsW(el, local)[0] ?? null;
}

function closestW(node: XNode, local: string): XEl | null {
  for (let p = node.parentNode; p; p = p.parentNode) if (isW(p, local)) return p as XEl;
  return null;
}

function mk(doc: XDoc, local: string): XEl {
  return doc.createElementNS(W, `w:${local}`);
}

/** Semua elemen keturunan dengan nama tertentu, yang perenggan terdekatnya ialah p (abaikan kotak teks bersarang). */
function ownDescendants(p: XEl, local: string): XEl[] {
  const all = Array.from(p.getElementsByTagNameNS(W, local)) as XEl[];
  return all.filter((e) => closestW(e, "p") === p);
}

function hasGraphic(el: XEl): boolean {
  return ["drawing", "pict", "object"].some((t) => el.getElementsByTagNameNS(W, t).length > 0) || isW(el, "drawing");
}

/** Buang w14:paraId/textId daripada salinan supaya ID kekal unik. */
function stripIds(el: XEl) {
  const all = [el, ...(Array.from(el.getElementsByTagName("*")) as XEl[])];
  for (const e of all) {
    e.removeAttributeNS(W14, "paraId");
    e.removeAttributeNS(W14, "textId");
  }
}

// ---------- Teks perenggan ----------

function paragraphText(p: XEl): string {
  let out = "";
  let graphic = false;
  const walk = (node: XEl) => {
    for (const c of kids(node)) {
      if (isW(c, "p")) continue; // kotak teks bersarang
      if (isW(c, "t")) out += c.textContent ?? "";
      else if (isW(c, "tab")) out += "\t";
      else if (isW(c, "br") || isW(c, "cr")) out += "\n";
      else if (isW(c, "drawing") || isW(c, "pict") || isW(c, "object")) graphic = true;
      else if (isW(c, "delText") || isW(c, "instrText") || isW(c, "pPr") || isW(c, "rPr")) continue;
      else walk(c);
    }
  };
  walk(p);
  return (graphic ? "[gambar] " : "") + out;
}

/** rPr untuk teks baharu: daripada run pertama yang ada teks, atau tanda perenggan. */
function templateRPr(p: XEl): XEl | null {
  for (const r of ownDescendants(p, "r")) {
    if (kidsW(r, "t").some((t) => (t.textContent ?? "").trim())) {
      const rPr = firstW(r, "rPr");
      return rPr ? (rPr.cloneNode(true) as XEl) : null;
    }
  }
  const markRPr = firstW(firstW(p, "pPr") ?? p, "rPr");
  if (markRPr && closestW(markRPr, "pPr")) {
    const c = markRPr.cloneNode(true) as XEl;
    for (const k of kids(c)) if (["ins", "del", "moveFrom", "moveTo", "rPrChange"].includes(k.localName ?? "")) c.removeChild(k);
    return c;
  }
  return null;
}

function setBold(doc: XDoc, rPr: XEl) {
  for (const b of [...kidsW(rPr, "b"), ...kidsW(rPr, "bCs")]) rPr.removeChild(b);
  const before = kids(rPr).find((k) => !isW(k, "rStyle") && !isW(k, "rFonts")) ?? null;
  rPr.insertBefore(mk(doc, "b"), before);
  rPr.insertBefore(mk(doc, "bCs"), before);
}

/** Bina run baharu. Sokong **tebal**, \n (baris baharu) dan \t (tab). */
function makeRuns(doc: XDoc, text: string, rPr: XEl | null): XEl[] {
  const runs: XEl[] = [];
  const newRun = (bold: boolean) => {
    const r = mk(doc, "r");
    let rp = rPr ? (rPr.cloneNode(true) as XEl) : null;
    if (bold) {
      rp = rp ?? mk(doc, "rPr");
      setBold(doc, rp);
    }
    if (rp) r.appendChild(rp);
    return r;
  };
  text.split("\n").forEach((line, li) => {
    if (li > 0) {
      const r = newRun(false);
      r.appendChild(mk(doc, "br"));
      runs.push(r);
    }
    for (const part of line.split(/(\*\*[^*]+\*\*)/)) {
      if (!part) continue;
      const bold = /^\*\*[^*]+\*\*$/.test(part);
      const r = newRun(bold);
      (bold ? part.slice(2, -2) : part).split("\t").forEach((seg, i) => {
        if (i > 0) r.appendChild(mk(doc, "tab"));
        if (seg) {
          const t = mk(doc, "t");
          t.setAttributeNS(XML_NS, "xml:space", "preserve");
          t.appendChild(doc.createTextNode(seg));
          r.appendChild(t);
        }
      });
      runs.push(r);
    }
  });
  return runs;
}

const KEEP_IN_PARAGRAPH = ["pPr", "bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd"];

/** Ganti seluruh teks perenggan. Gaya perenggan, format run pertama dan gambar dikekalkan. */
function setParagraphText(p: XEl, text: string) {
  const doc = p.ownerDocument as XDoc;
  const rPr = templateRPr(p);
  const removable: XEl[] = [];
  for (const c of kids(p)) {
    if (KEEP_IN_PARAGRAPH.some((k) => isW(c, k))) continue;
    if (hasGraphic(c)) {
      // Kekalkan gambar, buang teks di dalam run yang sama.
      for (const r of [c, ...(Array.from(c.getElementsByTagNameNS(W, "r")) as XEl[])]) {
        for (const t of [...kidsW(r, "t"), ...kidsW(r, "tab"), ...kidsW(r, "br")]) r.removeChild(t);
      }
      continue;
    }
    removable.push(c);
  }
  const anchor = removable[0] ?? null;
  for (const r of makeRuns(doc, text, rPr)) p.insertBefore(r, anchor);
  for (const c of removable) p.removeChild(c);
}

/** Perenggan baharu dengan gaya perenggan tpl (tanpa sectPr, tanpa gambar). */
function newParagraphLike(tpl: XEl, text: string): XEl {
  const doc = tpl.ownerDocument as XDoc;
  const p = mk(doc, "p");
  const pPr = firstW(tpl, "pPr");
  if (pPr) {
    const c = pPr.cloneNode(true) as XEl;
    for (const k of kids(c)) if (isW(k, "sectPr") || isW(k, "pPrChange")) c.removeChild(k);
    p.appendChild(c);
  }
  for (const r of makeRuns(doc, text, templateRPr(tpl))) p.appendChild(r);
  return p;
}

/** Ganti teks dalam satu perenggan walaupun teks itu terpecah kepada beberapa run. Format run pertama dikekalkan. */
function replaceInParagraph(p: XEl, find: string, repl: string, all: boolean): number {
  const ts = ownDescendants(p, "t");
  if (!ts.length) return 0;
  const texts = ts.map((t) => t.textContent ?? "");
  const full = texts.join("");
  const hits: number[] = [];
  for (let i = full.indexOf(find); i !== -1; i = full.indexOf(find, i + find.length)) {
    hits.push(i);
    if (!all) break;
  }
  if (!hits.length) return 0;

  const locate = (pos: number, end: boolean) => {
    let acc = 0;
    for (let k = 0; k < texts.length; k++) {
      const len = texts[k].length;
      if (end ? pos <= acc + len : pos < acc + len) return { k, off: pos - acc };
      acc += len;
    }
    return { k: texts.length - 1, off: texts[texts.length - 1].length };
  };

  for (const start of hits.reverse()) {
    const a = locate(start, false);
    const b = locate(start + find.length, true);
    if (a.k === b.k) {
      texts[a.k] = texts[a.k].slice(0, a.off) + repl + texts[a.k].slice(b.off);
    } else {
      texts[a.k] = texts[a.k].slice(0, a.off) + repl;
      for (let k = a.k + 1; k < b.k; k++) texts[k] = "";
      texts[b.k] = texts[b.k].slice(b.off);
    }
  }
  const doc = p.ownerDocument as XDoc;
  ts.forEach((t, k) => {
    if ((t.textContent ?? "") === texts[k]) return;
    while (t.firstChild) t.removeChild(t.firstChild);
    t.appendChild(doc.createTextNode(texts[k]));
    t.setAttributeNS(XML_NS, "xml:space", "preserve");
  });
  return hits.length;
}

// ---------- Indeks dokumen ----------

interface TableInfo {
  el: XEl;
  rows: XEl[];
}

interface Index {
  paras: XEl[];
  tables: TableInfo[];
  /** Urutan blok peringkat atas untuk paparan struktur. */
  blocks: ({ kind: "p"; p: number } | { kind: "t"; t: number })[];
}

function cellsOf(tr: XEl): XEl[] {
  const out: XEl[] = [];
  for (const c of kids(tr)) {
    if (isW(c, "tc")) out.push(c);
    else if (isW(c, "sdt") || isW(c, "customXml")) {
      const content = firstW(c, "sdtContent") ?? c;
      out.push(...kidsW(content, "tc"));
    }
  }
  return out;
}

function rowsOf(tbl: XEl): XEl[] {
  const out: XEl[] = [];
  for (const c of kids(tbl)) {
    if (isW(c, "tr")) out.push(c);
    else if (isW(c, "sdt") || isW(c, "customXml")) out.push(...kidsW(firstW(c, "sdtContent") ?? c, "tr"));
  }
  return out;
}

function buildIndex(body: XEl): Index {
  const idx: Index = { paras: [], tables: [], blocks: [] };
  const walk = (el: XEl, top: boolean) => {
    for (const c of kids(el)) {
      if (isW(c, "p")) {
        idx.paras.push(c);
        if (top) idx.blocks.push({ kind: "p", p: idx.paras.length });
      } else if (isW(c, "tbl")) {
        idx.tables.push({ el: c, rows: rowsOf(c) });
        if (top) idx.blocks.push({ kind: "t", t: idx.tables.length });
        walk(c, false);
      } else if (!isW(c, "sectPr")) {
        // sdt, customXml, tr, tc dsb.
        walk(c, top && !isW(c, "tr") && !isW(c, "tc"));
      }
    }
  };
  walk(body, true);
  return idx;
}

// ---------- Muat & simpan ----------

interface Loaded {
  zip: JSZip;
  doc: XDoc;
  body: XEl;
  idx: Index;
  styles: Map<string, string>;
  parts: { name: string; doc: XDoc }[];
}

function parseXml(xml: string): XDoc {
  const errors: string[] = [];
  const doc = new DOMParser({
    onError: (level: string, msg: string) => {
      if (level === "fatalError") errors.push(msg);
    },
  }).parseFromString(xml, "text/xml");
  if (errors.length) throw new Error(`Fail Word rosak: ${errors[0]}`);
  return doc;
}

async function load(buf: Buffer): Promise<Loaded> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch {
    throw new Error("Fail ini bukan .docx yang sah (mungkin rosak atau dilindungi kata laluan).");
  }
  const main = zip.file("word/document.xml");
  if (!main) throw new Error("Fail ini bukan dokumen Word (.docx).");
  const doc = parseXml(await main.async("string"));
  const body = doc.getElementsByTagNameNS(W, "body")[0] as XEl | undefined;
  if (!body) throw new Error("Dokumen Word tiada kandungan.");

  const styles = new Map<string, string>();
  const st = zip.file("word/styles.xml");
  if (st) {
    const sdoc = parseXml(await st.async("string"));
    for (const s of Array.from(sdoc.getElementsByTagNameNS(W, "style")) as XEl[]) {
      const id = s.getAttributeNS(W, "styleId");
      const name = firstW(s, "name")?.getAttributeNS(W, "val");
      if (id && name) styles.set(id, name);
    }
  }

  const parts: Loaded["parts"] = [];
  for (const name of Object.keys(zip.files).filter((f) => /^word\/(header|footer)\d*\.xml$/.test(f)).sort()) {
    parts.push({ name, doc: parseXml(await zip.file(name)!.async("string")) });
  }
  return { zip, doc, body, idx: buildIndex(body), styles, parts };
}

function serialize(doc: XDoc): string {
  const xml = new XMLSerializer().serializeToString(doc);
  return xml.startsWith("<?xml") ? xml : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${xml}`;
}

// ---------- Struktur untuk staf AI ----------

const STRUKTUR_MAX = 60_000;

function paraLabel(L: Loaded, p: XEl): string {
  const pPr = firstW(p, "pPr");
  const tags: string[] = [];
  const styleId = pPr && firstW(pPr, "pStyle")?.getAttributeNS(W, "val");
  if (styleId) {
    const name = L.styles.get(styleId) ?? styleId;
    if (!/^normal$/i.test(name)) tags.push(name);
  }
  if (pPr && firstW(pPr, "numPr")) tags.push("senarai");
  const jc = pPr && firstW(pPr, "jc")?.getAttributeNS(W, "val");
  if (jc === "center") tags.push("tengah");
  else if (jc === "right" || jc === "end") tags.push("kanan");
  const runs = ownDescendants(p, "r").filter((r) => kidsW(r, "t").some((t) => (t.textContent ?? "").trim()));
  if (runs.length && runs.every((r) => {
    const b = firstW(firstW(r, "rPr") ?? r, "b");
    return b && !["0", "false"].includes(b.getAttributeNS(W, "val") ?? "");
  })) tags.push("tebal");
  return tags.length ? `{${tags.join(", ")}} ` : "";
}

function showText(s: string): string {
  return s.replace(/\n/g, "⏎").replace(/\t/g, "⇥");
}

export async function wordStructure(buf: Buffer, nama: string, mula = 1): Promise<string> {
  const L = await load(buf);
  const { idx } = L;
  const pos = new Map(idx.paras.map((p, i) => [p, i + 1]));

  const entries: { first: number; text: string }[] = [];
  for (const b of idx.blocks) {
    if (b.kind === "p") {
      const p = idx.paras[b.p - 1];
      const t = paragraphText(p);
      entries.push({ first: b.p, text: `[P${b.p}] ${paraLabel(L, p)}${t.trim() ? showText(t) : "(kosong)"}` });
    } else {
      const tb = idx.tables[b.t - 1];
      const cols = Math.max(0, ...tb.rows.map((r) => cellsOf(r).length));
      const lines = [`[J${b.t}] Jadual ${tb.rows.length} baris x ${cols} lajur:`];
      let first = Infinity;
      tb.rows.forEach((tr, ri) => {
        const cells = cellsOf(tr).map((tc, ci) => {
          const ps = (Array.from(tc.getElementsByTagNameNS(W, "p")) as XEl[]).filter((p) => pos.has(p));
          for (const p of ps) first = Math.min(first, pos.get(p)!);
          const body = ps.map((p) => `[P${pos.get(p)}] ${showText(paragraphText(p)) || "(kosong)"}`).join(" / ");
          return `L${ci + 1}: ${body}`;
        });
        lines.push(`  B${ri + 1}: ${cells.join(" | ")}`);
      });
      entries.push({ first: Number.isFinite(first) ? first : 0, text: lines.join("\n") });
    }
  }

  const head = [
    `Fail: ${nama}`,
    `${idx.paras.length} perenggan (P1-P${idx.paras.length}), ${idx.tables.length} jadual${idx.tables.length ? ` (J1-J${idx.tables.length})` : ""}.`,
    "Tanda: {gaya} = gaya perenggan; ⏎ = baris baharu dalam perenggan; ⇥ = tab; [gambar] = ada gambar/logo (dikekalkan semasa edit).",
  ];
  const hf = L.parts
    .map((pt) => {
      const text = (Array.from(pt.doc.getElementsByTagNameNS(W, "p")) as XEl[])
        .map((p) => paragraphText(p).trim())
        .filter(Boolean)
        .join(" / ");
      return text ? `  ${pt.name.replace("word/", "").replace(".xml", "")}: ${showText(text)}` : null;
    })
    .filter(Boolean);
  if (hf.length) head.push("Kepala/kaki halaman (ubah dengan ganti_teks sahaja):", ...(hf as string[]));

  const out: string[] = [head.join("\n"), ""];
  let size = out[0].length;
  for (const e of entries) {
    if (e.first && e.first < mula) continue;
    if (size + e.text.length > STRUKTUR_MAX) {
      out.push(`\n(Struktur dipotong kerana panjang. Panggil semula struktur_word dengan mula=${e.first} untuk bahagian seterusnya.)`);
      break;
    }
    out.push(e.text);
    size += e.text.length + 1;
  }
  return out.join("\n");
}

// ---------- Edit ----------

export async function editWord(buf: Buffer, ops: Operasi[]): Promise<{ buf: Buffer; laporan: string[]; amaran: string[] }> {
  const L = await load(buf);
  const { idx } = L;
  const laporan: string[] = [];
  const amaran: string[] = [];

  const para = (no: number): XEl => {
    const p = idx.paras[no - 1];
    if (!p) throw new Error(`Perenggan P${no} tiada (dokumen ada P1-P${idx.paras.length}).`);
    if (!p.parentNode) throw new Error(`Perenggan P${no} sudah dipadam oleh operasi terdahulu.`);
    return p;
  };
  const table = (no: number): TableInfo => {
    const t = idx.tables[no - 1];
    if (!t) throw new Error(`Jadual J${no} tiada (dokumen ada ${idx.tables.length} jadual).`);
    if (!t.el.parentNode) throw new Error(`Jadual J${no} sudah dipadam.`);
    return t;
  };
  const row = (t: TableInfo, no: number, j: number): XEl => {
    const r = t.rows[no - 1];
    if (!r) throw new Error(`Baris B${no} tiada dalam J${j} (ada ${t.rows.length} baris).`);
    if (!r.parentNode) throw new Error(`Baris B${no} dalam J${j} sudah dipadam.`);
    return r;
  };
  const setCell = (tc: XEl, text: string) => {
    const ps = kidsW(tc, "p");
    if (!ps.length) {
      const p = mk(L.doc, "p");
      tc.appendChild(p);
      ps.push(p);
    }
    setParagraphText(ps[0], text);
    for (const p of ps.slice(1)) tc.removeChild(p);
  };
  /** Padam perenggan, atau kosongkan jika ia wajib ada (penanda seksyen, perenggan terakhir dalam sel). */
  const removePara = (p: XEl) => {
    const parent = p.parentNode as XEl;
    const pPr = firstW(p, "pPr");
    const lastInCell = isW(parent, "tc") && kids(parent).filter((k) => !isW(k, "tcPr")).pop() === p;
    if ((pPr && firstW(pPr, "sectPr")) || lastInCell) setParagraphText(p, "");
    else parent.removeChild(p);
  };

  ops.forEach((op, i) => {
    const no = `Operasi ${i + 1} (${op.jenis})`;
    try {
      switch (op.jenis) {
        case "ganti_teks": {
          const all = op.semua !== false;
          let count = 0;
          const docs = [L.doc, ...L.parts.map((p) => p.doc)];
          for (const d of docs) {
            for (const p of Array.from(d.getElementsByTagNameNS(W, "p")) as XEl[]) {
              if (!all && count) break;
              count += replaceInParagraph(p, op.cari, op.ganti.replace(/\n/g, " "), all);
            }
          }
          if (count) laporan.push(`${no}: "${op.cari}" diganti di ${count} tempat.`);
          else amaran.push(`${no}: teks "${op.cari}" tidak dijumpai. Semak ejaan, jarak dan huruf besar/kecil seperti dalam struktur_word.`);
          break;
        }
        case "ganti_perenggan":
          setParagraphText(para(op.p), op.teks);
          laporan.push(`${no}: P${op.p} diganti.`);
          break;
        case "tambah_perenggan": {
          if (!op.selepas === !op.sebelum) throw new Error("Beri salah satu: 'selepas' atau 'sebelum'.");
          const anchor = para((op.selepas ?? op.sebelum)!);
          const tpl = op.gaya_dari ? para(op.gaya_dari) : anchor;
          const texts = Array.isArray(op.teks) ? op.teks : [op.teks];
          const parent = anchor.parentNode as XEl;
          const ref: XNode | null = op.selepas ? anchor.nextSibling : anchor;
          for (const t of texts) parent.insertBefore(newParagraphLike(tpl, t), ref);
          laporan.push(`${no}: ${texts.length} perenggan ditambah ${op.selepas ? `selepas P${op.selepas}` : `sebelum P${op.sebelum}`}.`);
          break;
        }
        case "padam_perenggan": {
          const end = op.hingga ?? op.p;
          if (end < op.p) throw new Error("'hingga' mesti sama atau lebih besar daripada 'p'.");
          const targets = [];
          for (let k = op.p; k <= end; k++) targets.push(para(k));
          targets.forEach(removePara);
          laporan.push(`${no}: P${op.p}${end > op.p ? `-P${end}` : ""} dipadam.`);
          break;
        }
        case "isi_sel": {
          const t = table(op.jadual);
          const tc = cellsOf(row(t, op.baris, op.jadual))[op.lajur - 1];
          if (!tc) throw new Error(`Lajur L${op.lajur} tiada dalam J${op.jadual} B${op.baris}.`);
          setCell(tc, op.teks);
          laporan.push(`${no}: J${op.jadual} B${op.baris} L${op.lajur} diisi.`);
          break;
        }
        case "tambah_baris": {
          const t = table(op.jadual);
          const after = row(t, op.selepas_baris, op.jadual);
          const tplNo = op.gaya_dari_baris ?? (op.selepas_baris === 1 && t.rows.length > 1 ? 2 : op.selepas_baris);
          const tpl = row(t, tplNo, op.jadual);
          let ref: XNode | null = after.nextSibling;
          for (const data of op.baris) {
            const tr = tpl.cloneNode(true) as XEl;
            stripIds(tr);
            const trPr = firstW(tr, "trPr");
            if (trPr) for (const h of kidsW(trPr, "tblHeader")) trPr.removeChild(h);
            const cells = cellsOf(tr);
            cells.forEach((tc, ci) => {
              const tcPr = firstW(tc, "tcPr");
              if (tcPr) for (const v of kidsW(tcPr, "vMerge")) tcPr.removeChild(v);
              setCell(tc, data[ci] === undefined ? "" : String(data[ci]));
            });
            if (data.length > cells.length) amaran.push(`${no}: baris ada ${data.length} nilai tetapi jadual hanya ${cells.length} lajur; nilai lebihan diabaikan.`);
            (after.parentNode as XEl).insertBefore(tr, ref);
            ref = tr.nextSibling;
          }
          laporan.push(`${no}: ${op.baris.length} baris ditambah dalam J${op.jadual} selepas B${op.selepas_baris}.`);
          break;
        }
        case "padam_baris": {
          const t = table(op.jadual);
          const rows = op.baris.map((b) => row(t, b, op.jadual));
          if (rows.length >= t.rows.filter((r) => r.parentNode).length) throw new Error("Tidak boleh padam semua baris; guna padam_jadual.");
          for (const r of rows) (r.parentNode as XEl).removeChild(r);
          laporan.push(`${no}: ${rows.length} baris dipadam daripada J${op.jadual}.`);
          break;
        }
        case "padam_jadual": {
          const t = table(op.jadual);
          const parent = t.el.parentNode as XEl;
          // Sel mesti berakhir dengan perenggan; jika jadual bersarang ialah elemen terakhir, tambah perenggan kosong.
          if (isW(parent, "tc") && kids(parent).pop() === t.el) parent.appendChild(mk(L.doc, "p"));
          parent.removeChild(t.el);
          laporan.push(`${no}: J${op.jadual} dipadam.`);
          break;
        }
      }
    } catch (e) {
      amaran.push(`${no}: GAGAL - ${e instanceof Error ? e.message : String(e)}`);
    }
  });

  L.zip.file("word/document.xml", serialize(L.doc));
  for (const pt of L.parts) L.zip.file(pt.name, serialize(pt.doc));
  const out = await L.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { buf: out, laporan, amaran };
}
