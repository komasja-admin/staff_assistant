import { DOMParser, XMLSerializer, type Document as XDoc, type Element as XEl } from "@xmldom/xmldom";
import JSZip from "jszip";
import path from "path";
import { z } from "zod";

/**
 * Edit fail PowerPoint (.pptx) asal secara terus pada XML: tema, susun atur, warna, gambar, logo,
 * animasi dan reka bentuk slaid kekal. Staf ubah teks, isi jadual dan susun slaid.
 *
 * Slaid S1..Sn ikut susunan pembentangan; bentuk (kotak teks / placeholder / jadual) B1..Bn dalam setiap slaid.
 * Operasi dijalankan mengikut urutan; nombor slaid merujuk keadaan SEMASA (selepas salin/padam/pindah sebelumnya).
 */

const P = "http://schemas.openxmlformats.org/presentationml/2006/main";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT = "http://schemas.openxmlformats.org/package/2006/content-types";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";

// ---------- Skema operasi ----------

const n = z.number().int().positive();
export const OperasiPptSchema = z.discriminatedUnion("jenis", [
  z.object({ jenis: z.literal("ganti_teks"), cari: z.string().min(1), ganti: z.string() }),
  z.object({ jenis: z.literal("isi_bentuk"), slaid: n, bentuk: n, teks: z.string() }),
  z.object({ jenis: z.literal("isi_sel"), slaid: n, bentuk: n, baris: n, lajur: n, teks: z.string() }),
  z.object({
    jenis: z.literal("tambah_baris"),
    slaid: n,
    bentuk: n,
    selepas_baris: n,
    baris: z.array(z.array(z.union([z.string(), z.number()]))).min(1),
  }),
  z.object({ jenis: z.literal("padam_baris"), slaid: n, bentuk: n, baris: z.array(n).min(1) }),
  z.object({ jenis: z.literal("salin_slaid"), slaid: n, letak_selepas: n.optional() }),
  z.object({ jenis: z.literal("padam_slaid"), slaid: n }),
  z.object({ jenis: z.literal("pindah_slaid"), slaid: n, ke: n }),
  z.object({ jenis: z.literal("nota"), slaid: n, teks: z.string() }),
]);
export type OperasiPpt = z.infer<typeof OperasiPptSchema>;

export const EditPptSchema = z.object({
  id: z.string().min(1),
  nama_fail: z.string().min(1),
  operasi: z.array(OperasiPptSchema).min(1),
  juga_pdf: z.boolean().optional(),
});

// ---------- Utiliti ----------

const is = (node: unknown, ns: string, local: string): boolean => {
  const e = node as XEl | null;
  return !!e && e.nodeType === 1 && e.namespaceURI === ns && e.localName === local;
};
function kids(el: XEl, ns?: string, local?: string): XEl[] {
  const out: XEl[] = [];
  for (let c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType !== 1) continue;
    if (!ns || is(c, ns, local!)) out.push(c as XEl);
  }
  return out;
}
const first = (el: XEl, ns: string, local: string) => kids(el, ns, local)[0] ?? null;
const all = (el: XDoc | XEl, ns: string, local: string) => Array.from(el.getElementsByTagNameNS(ns, local)) as XEl[];

function parseXml(xml: string): XDoc {
  const errors: string[] = [];
  const doc = new DOMParser({ onError: (lvl: string, msg: string) => void (lvl === "fatalError" && errors.push(msg)) }).parseFromString(xml, "text/xml");
  if (errors.length) throw new Error(`Fail PowerPoint rosak: ${errors[0]}`);
  return doc;
}
function serialize(doc: XDoc): string {
  const xml = new XMLSerializer().serializeToString(doc);
  return xml.startsWith("<?xml") ? xml : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n${xml}`;
}
const root = (doc: XDoc) => doc.documentElement as unknown as XEl;
function setText(el: XEl, text: string) {
  while (el.firstChild) el.removeChild(el.firstChild);
  el.appendChild((el.ownerDocument as XDoc).createTextNode(text));
}
const relsPathOf = (part: string) => path.posix.join(path.posix.dirname(part), "_rels", `${path.posix.basename(part)}.rels`);
const resolve = (base: string, target: string) =>
  target.startsWith("/") ? target.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(base), target));

// ---------- Teks ----------

function paraText(p: XEl): string {
  let out = "";
  for (const c of kids(p)) {
    if (is(c, A, "r") || is(c, A, "fld")) out += first(c, A, "t")?.textContent ?? "";
    else if (is(c, A, "br")) out += "\n";
  }
  return out;
}

function paraLevel(p: XEl): number {
  return Number(first(p, A, "pPr")?.getAttribute("lvl") ?? 0) || 0;
}

/** rPr untuk teks baharu: daripada run pertama, atau endParaRPr. */
function templateRPr(p: XEl | null, doc: XDoc): XEl {
  const r = p && kids(p, A, "r").find((x) => (first(x, A, "t")?.textContent ?? "").trim());
  const src = (r && first(r, A, "rPr")) || (p && first(p, A, "endParaRPr"));
  const rPr = doc.createElementNS(A, "a:rPr");
  if (src) {
    for (let i = 0; i < src.attributes.length; i++) {
      const at = src.attributes[i];
      rPr.setAttribute(at.name, at.value);
    }
    for (const k of kids(src)) rPr.appendChild(k.cloneNode(true));
  }
  rPr.removeAttribute("dirty");
  return rPr;
}

/** Bina perenggan baharu berdasarkan perenggan contoh. Sokong **tebal**. */
function makePara(doc: XDoc, tpl: XEl | null, text: string, lvl: number): XEl {
  const p = doc.createElementNS(A, "a:p");
  const pPr = tpl && first(tpl, A, "pPr");
  if (pPr) {
    const c = pPr.cloneNode(true) as XEl;
    if (lvl) c.setAttribute("lvl", String(lvl));
    else c.removeAttribute("lvl");
    p.appendChild(c);
  } else if (lvl) {
    const c = doc.createElementNS(A, "a:pPr");
    c.setAttribute("lvl", String(lvl));
    p.appendChild(c);
  }
  const base = templateRPr(tpl, doc);
  for (const part of text.split(/(\*\*[^*]+\*\*)/)) {
    if (!part) continue;
    const bold = /^\*\*[^*]+\*\*$/.test(part);
    const r = doc.createElementNS(A, "a:r");
    const rPr = base.cloneNode(true) as XEl;
    if (bold) rPr.setAttribute("b", "1");
    r.appendChild(rPr);
    const t = doc.createElementNS(A, "a:t");
    t.appendChild(doc.createTextNode(bold ? part.slice(2, -2) : part));
    r.appendChild(t);
    p.appendChild(r);
  }
  const end = tpl && first(tpl, A, "endParaRPr");
  if (end) p.appendChild(end.cloneNode(true));
  return p;
}

/**
 * Ganti seluruh teks dalam txBody. Setiap baris = satu perenggan; "- " di depan = aras poin lebih dalam.
 * Gaya setiap perenggan diambil daripada perenggan sedia ada pada aras yang sama.
 */
function setBodyText(txBody: XEl, text: string) {
  const doc = txBody.ownerDocument as XDoc;
  const old = kids(txBody, A, "p");
  const lines = text.split("\n").map((line) => {
    let lvl = 0;
    let rest = line;
    while (rest.startsWith("- ")) {
      lvl++;
      rest = rest.slice(2);
    }
    return { lvl, text: rest };
  });
  const baseLvl = old.length ? Math.min(...old.map(paraLevel)) : 0;
  for (const p of old) txBody.removeChild(p);
  for (const line of lines) {
    const lvl = baseLvl + line.lvl;
    const tpl = old.find((p) => paraLevel(p) === lvl) ?? old.find((p) => paraLevel(p) >= lvl) ?? old[old.length - 1] ?? null;
    txBody.appendChild(makePara(doc, tpl, line.text, lvl));
  }
}

function replaceInPara(p: XEl, find: string, repl: string): number {
  const ts = kids(p)
    .filter((c) => is(c, A, "r") || is(c, A, "fld"))
    .map((r) => first(r, A, "t"))
    .filter(Boolean) as XEl[];
  let count = 0;
  for (const t of ts) {
    const s = t.textContent ?? "";
    if (!s.includes(find)) continue;
    count += s.split(find).length - 1;
    setText(t, s.split(find).join(repl));
  }
  if (count || ts.length < 2) return count;
  const full = ts.map((t) => t.textContent ?? "").join("");
  if (!full.includes(find)) return 0;
  setText(ts[0], full.split(find).join(repl));
  ts.slice(1).forEach((t) => setText(t, ""));
  return full.split(find).length - 1;
}

// ---------- Pakej ----------

interface Slide {
  path: string;
  doc: XDoc;
  rels: XDoc;
}

interface Deck {
  zip: JSZip;
  pres: XDoc;
  presRels: XDoc;
  ct: XDoc;
  slides: Slide[];
  removed: string[];
}

async function loadXml(zip: JSZip, name: string): Promise<XDoc | null> {
  const f = zip.file(name);
  return f ? parseXml(await f.async("string")) : null;
}

function emptyRels(): XDoc {
  return parseXml(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PKG}"/>`);
}

async function load(buf: Buffer): Promise<Deck> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buf);
  } catch {
    throw new Error("Fail ini bukan .pptx yang sah (mungkin rosak atau dilindungi kata laluan).");
  }
  const pres = await loadXml(zip, "ppt/presentation.xml");
  if (!pres) throw new Error("Fail ini bukan pembentangan PowerPoint (.pptx).");
  const presRels = (await loadXml(zip, relsPathOf("ppt/presentation.xml"))) ?? emptyRels();
  const ct = await loadXml(zip, "[Content_Types].xml");
  if (!ct) throw new Error("Fail PowerPoint tidak lengkap.");
  const slides: Slide[] = [];
  for (const sid of all(pres, P, "sldId")) {
    const rid = sid.getAttributeNS(R_NS, "id");
    const rel = all(presRels, PKG, "Relationship").find((r) => r.getAttribute("Id") === rid);
    if (!rel) continue;
    const p = resolve("ppt/presentation.xml", rel.getAttribute("Target") ?? "");
    const doc = await loadXml(zip, p);
    if (!doc) continue;
    slides.push({ path: p, doc, rels: (await loadXml(zip, relsPathOf(p))) ?? emptyRels() });
  }
  if (!slides.length) throw new Error("Tiada slaid dalam fail PowerPoint ini.");
  return { zip, pres, presRels, ct, slides, removed: [] };
}

// ---------- Bentuk ----------

interface Shape {
  el: XEl;
  kind: "teks" | "jadual";
  body?: XEl;
  tbl?: XEl;
  name: string;
  ph: string | null;
}

function shapesOf(slide: Slide): Shape[] {
  const tree = all(slide.doc, P, "spTree")[0];
  if (!tree) return [];
  const out: Shape[] = [];
  const walk = (el: XEl) => {
    for (const c of kids(el)) {
      if (is(c, P, "grpSp")) walk(c);
      else if (is(c, P, "sp")) {
        const body = first(c, P, "txBody");
        const nv = first(c, P, "nvSpPr");
        const phEl = nv && first(first(nv, P, "nvPr") ?? nv, P, "ph");
        const ph = phEl ? phEl.getAttribute("type") || "body" : null;
        if (ph && ["dt", "ftr", "sldNum"].includes(ph)) continue;
        if (!body && !ph) continue;
        out.push({ el: c, kind: "teks", body: body ?? undefined, name: first(nv ?? c, P, "cNvPr")?.getAttribute("name") ?? "", ph });
      } else if (is(c, P, "graphicFrame")) {
        const tbl = all(c, A, "tbl")[0];
        if (tbl) out.push({ el: c, kind: "jadual", tbl, name: all(c, P, "cNvPr")[0]?.getAttribute("name") ?? "", ph: null });
      }
    }
  };
  walk(tree);
  return out;
}

const PH_LABEL: Record<string, string> = { title: "tajuk", ctrTitle: "tajuk", subTitle: "subtajuk", body: "kandungan", obj: "kandungan", pic: "gambar" };

/** Pastikan bentuk ada txBody (placeholder kosong kadangkala tiada). */
function ensureBody(sh: Shape): XEl {
  if (sh.body) return sh.body;
  const doc = sh.el.ownerDocument as XDoc;
  const body = doc.createElementNS(P, "p:txBody");
  body.appendChild(doc.createElementNS(A, "a:bodyPr"));
  body.appendChild(doc.createElementNS(A, "a:lstStyle"));
  body.appendChild(doc.createElementNS(A, "a:p"));
  sh.el.appendChild(body);
  sh.body = body;
  return body;
}

// ---------- Struktur ----------

export async function pptStructure(buf: Buffer, nama: string): Promise<string> {
  const deck = await load(buf);
  await preloadNotes(deck);
  const lines = [
    `Fail: ${nama}`,
    `${deck.slides.length} slaid. Setiap bentuk: [S<slaid> B<bentuk>] {jenis/placeholder} teks. Poin bertingkat ditunjukkan dengan "- " di depan.`,
  ];
  let size = 0;
  for (const [i, slide] of deck.slides.entries()) {
    const hidden = root(slide.doc).getAttribute("show") === "0" ? " (tersembunyi)" : "";
    lines.push("", `=== Slaid ${i + 1}${hidden} ===`);
    for (const [j, sh] of shapesOf(slide).entries()) {
      const tag = `[S${i + 1} B${j + 1}]`;
      if (sh.kind === "jadual") {
        const rows = kids(sh.tbl!, A, "tr");
        const cols = Math.max(0, ...rows.map((r) => kids(r, A, "tc").length));
        lines.push(`${tag} {jadual ${rows.length} baris x ${cols} lajur}`);
        rows.forEach((tr, ri) => {
          const cells = kids(tr, A, "tc").map((tc, ci) => {
            const t = (first(tc, A, "txBody") ? kids(first(tc, A, "txBody")!, A, "p").map(paraText).join(" / ") : "").trim();
            return `L${ci + 1}: ${t || "(kosong)"}`;
          });
          lines.push(`    Baris ${ri + 1}: ${cells.join(" | ")}`);
        });
      } else {
        const label = sh.ph ? `placeholder ${PH_LABEL[sh.ph] ?? sh.ph}` : `kotak teks "${sh.name}"`;
        const paras = sh.body ? kids(sh.body, A, "p") : [];
        const texts = paras.map((p) => "- ".repeat(paraLevel(p)) + paraText(p).replace(/\n/g, "⏎"));
        if (!texts.some((t) => t.replace(/[- ]/g, "").trim())) lines.push(`${tag} {${label}} (kosong)`);
        else if (texts.length === 1) lines.push(`${tag} {${label}} ${texts[0]}`);
        else lines.push(`${tag} {${label}}`, ...texts.map((t) => `    ${t}`));
      }
    }
    const notes = notesBody(deck, slide);
    const nt = notes ? kids(notes, A, "p").map(paraText).join(" ").trim() : "";
    if (nt) lines.push(`Nota penceramah: ${nt}`);
    size = lines.join("\n").length;
    if (size > 60_000) {
      lines.push(`(Dipotong selepas slaid ${i + 1} kerana panjang.)`);
      break;
    }
  }
  return lines.join("\n");
}

function relsOf(doc: XDoc) {
  return all(doc, PKG, "Relationship");
}

function notesPath(slide: Slide): string | null {
  const r = relsOf(slide.rels).find((x) => (x.getAttribute("Type") ?? "").endsWith("/notesSlide"));
  return r ? resolve(slide.path, r.getAttribute("Target") ?? "") : null;
}

const notesCache = new WeakMap<Deck, Map<string, XDoc>>();
function notesDoc(deck: Deck, slide: Slide): XDoc | null {
  const p = notesPath(slide);
  if (!p) return null;
  let cache = notesCache.get(deck);
  if (!cache) notesCache.set(deck, (cache = new Map()));
  return cache.get(p) ?? null;
}
function notesBody(deck: Deck, slide: Slide): XEl | null {
  const doc = notesDoc(deck, slide);
  if (!doc) return null;
  const sp = all(doc, P, "sp").find((s) => all(s, P, "ph")[0]?.getAttribute("type") === "body");
  return sp ? first(sp, P, "txBody") : null;
}
async function preloadNotes(deck: Deck) {
  const cache = new Map<string, XDoc>();
  notesCache.set(deck, cache);
  for (const s of deck.slides) {
    const p = notesPath(s);
    if (p && !cache.has(p)) {
      const d = await loadXml(deck.zip, p);
      if (d) cache.set(p, d);
    }
  }
}

// ---------- Operasi slaid ----------

function nextFreeName(deck: Deck, dir: string, prefix: string, ext: string): string {
  const used = new Set(Object.keys(deck.zip.files));
  for (let i = 1; ; i++) {
    const name = `${dir}/${prefix}${i}.${ext}`;
    if (!used.has(name) && !deck.slides.some((s) => s.path === name)) return name;
  }
}

function addOverride(deck: Deck, partName: string, contentType: string) {
  const o = deck.ct.createElementNS(CT, "Override");
  o.setAttribute("PartName", `/${partName}`);
  o.setAttribute("ContentType", contentType);
  root(deck.ct).appendChild(o);
}
function removeOverride(deck: Deck, partName: string) {
  for (const o of all(deck.ct, CT, "Override")) if (o.getAttribute("PartName") === `/${partName}`) o.parentNode?.removeChild(o);
}

function newRelId(doc: XDoc): string {
  const ids = new Set(relsOf(doc).map((r) => r.getAttribute("Id")));
  for (let i = 1; ; i++) if (!ids.has(`rId${i}`)) return `rId${i}`;
}

function sldIds(deck: Deck): XEl[] {
  return all(deck.pres, P, "sldId");
}

async function duplicateSlide(deck: Deck, index: number, after: number) {
  const src = deck.slides[index];
  const name = nextFreeName(deck, "ppt/slides", "slide", "xml");
  const doc = parseXml(serialize(src.doc));
  for (const el of Array.from(doc.getElementsByTagName("*")) as XEl[]) {
    if (el.localName === "creationId") el.setAttribute("val", String(Math.floor(Math.random() * 2 ** 31)));
  }
  const rels = parseXml(serialize(src.rels));
  for (const r of relsOf(rels)) {
    const type = r.getAttribute("Type") ?? "";
    if (type.endsWith("/notesSlide")) {
      // Nota penceramah disalin dan dipautkan ke slaid baharu.
      const srcNotes = notesDoc(deck, src);
      const srcNotesPath = notesPath(src);
      if (!srcNotes || !srcNotesPath) {
        r.parentNode?.removeChild(r);
        continue;
      }
      const notesName = nextFreeName(deck, "ppt/notesSlides", "notesSlide", "xml");
      const notesCopy = parseXml(serialize(srcNotes));
      notesCache.get(deck)!.set(notesName, notesCopy);
      const nrFile = deck.zip.file(relsPathOf(srcNotesPath));
      const nr = nrFile ? parseXml(await nrFile.async("string")) : emptyRels();
      for (const x of relsOf(nr)) {
        if ((x.getAttribute("Type") ?? "").endsWith("/slide")) x.setAttribute("Target", `../slides/${path.posix.basename(name)}`);
      }
      deck.zip.file(relsPathOf(notesName), serialize(nr));
      deck.zip.file(notesName, ""); // tempah nama; kandungan ditulis semasa simpan
      addOverride(deck, notesName, "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml");
      r.setAttribute("Target", `../notesSlides/${path.posix.basename(notesName)}`);
    } else if (/comment/i.test(type)) {
      r.parentNode?.removeChild(r);
    } else if (type.endsWith("/chart")) {
      // Carta disalin supaya setiap slaid ada carta sendiri.
      const chartPath = resolve(src.path, r.getAttribute("Target") ?? "");
      const data = deck.zip.file(chartPath);
      if (!data) continue;
      const copy = nextFreeName(deck, "ppt/charts", "chart", "xml");
      deck.zip.file(copy, await data.async("string"));
      const chartRels = deck.zip.file(relsPathOf(chartPath));
      if (chartRels) deck.zip.file(relsPathOf(copy), await chartRels.async("string"));
      addOverride(deck, copy, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml");
      r.setAttribute("Target", `../charts/${path.posix.basename(copy)}`);
    }
  }
  addOverride(deck, name, "application/vnd.openxmlformats-officedocument.presentationml.slide+xml");
  const rid = newRelId(deck.presRels);
  const rel = deck.presRels.createElementNS(PKG, "Relationship");
  rel.setAttribute("Id", rid);
  rel.setAttribute("Type", `${REL}/slide`);
  rel.setAttribute("Target", `slides/${path.posix.basename(name)}`);
  root(deck.presRels).appendChild(rel);

  const ids = sldIds(deck);
  const sid = deck.pres.createElementNS(P, "p:sldId");
  sid.setAttribute("id", String(Math.max(255, ...ids.map((s) => Number(s.getAttribute("id")))) + 1));
  sid.setAttributeNS(R_NS, "r:id", rid);
  const ref = ids[after];
  ids[0].parentNode!.insertBefore(sid, ref ? ref.nextSibling : null);
  // Bahagian (sections) PowerPoint: letak salinan dalam bahagian yang sama dengan slaid asal.
  const srcId = ids[index].getAttribute("id");
  for (const s of all(deck.pres, P14, "sldId")) {
    if (s.getAttribute("id") !== srcId) continue;
    const copy = deck.pres.createElementNS(P14, "p14:sldId");
    copy.setAttribute("id", sid.getAttribute("id")!);
    s.parentNode!.insertBefore(copy, s.nextSibling);
  }
  deck.slides.splice(after + 1, 0, { path: name, doc, rels });
}

function deleteSlide(deck: Deck, index: number) {
  const ids = sldIds(deck);
  const sid = ids[index];
  const rid = sid.getAttributeNS(R_NS, "id");
  for (const s of all(deck.pres, P14, "sldId")) if (s.getAttribute("id") === sid.getAttribute("id")) s.parentNode?.removeChild(s);
  sid.parentNode!.removeChild(sid);
  for (const r of relsOf(deck.presRels)) if (r.getAttribute("Id") === rid) r.parentNode?.removeChild(r);
  const slide = deck.slides[index];
  const np = notesPath(slide);
  for (const part of [slide.path, np].filter(Boolean) as string[]) {
    deck.removed.push(part, relsPathOf(part));
    removeOverride(deck, part);
  }
  deck.slides.splice(index, 1);
}

function moveSlide(deck: Deck, from: number, to: number) {
  const ids = sldIds(deck);
  const sid = ids[from];
  const parent = sid.parentNode!;
  parent.removeChild(sid);
  const rest = sldIds(deck);
  parent.insertBefore(sid, rest[to] ?? null);
  const [s] = deck.slides.splice(from, 1);
  deck.slides.splice(to, 0, s);
}

// ---------- Edit ----------

export async function editPpt(buf: Buffer, ops: OperasiPpt[]): Promise<{ buf: Buffer; laporan: string[]; amaran: string[] }> {
  const deck = await load(buf);
  await preloadNotes(deck);
  const laporan: string[] = [];
  const amaran: string[] = [];

  const slideAt = (no: number) => {
    const s = deck.slides[no - 1];
    if (!s) throw new Error(`Slaid S${no} tiada (ada ${deck.slides.length} slaid).`);
    return s;
  };
  const shapeAt = (sNo: number, bNo: number) => {
    const sh = shapesOf(slideAt(sNo))[bNo - 1];
    if (!sh) throw new Error(`Bentuk B${bNo} tiada dalam slaid S${sNo}.`);
    return sh;
  };
  const tableAt = (sNo: number, bNo: number) => {
    const sh = shapeAt(sNo, bNo);
    if (sh.kind !== "jadual") throw new Error(`S${sNo} B${bNo} bukan jadual.`);
    return sh;
  };
  const cellBody = (tc: XEl): XEl => {
    let body = first(tc, A, "txBody");
    if (!body) {
      const doc = tc.ownerDocument as XDoc;
      body = doc.createElementNS(A, "a:txBody");
      body.appendChild(doc.createElementNS(A, "a:bodyPr"));
      body.appendChild(doc.createElementNS(A, "a:lstStyle"));
      body.appendChild(doc.createElementNS(A, "a:p"));
      tc.insertBefore(body, tc.firstChild);
    }
    return body;
  };
  const frameHeight = (sh: Shape, delta: number) => {
    const ext = all(sh.el, A, "ext").find((e) => is(e.parentNode, P, "xfrm"));
    if (ext && delta) ext.setAttribute("cy", String(Math.max(0, Number(ext.getAttribute("cy") ?? 0) + delta)));
  };

  for (const [i, op] of ops.entries()) {
    const no = `Operasi ${i + 1} (${op.jenis})`;
    try {
      switch (op.jenis) {
        case "ganti_teks": {
          let count = 0;
          for (const s of deck.slides) for (const p of all(s.doc, A, "p")) count += replaceInPara(p, op.cari, op.ganti.replace(/\n/g, " "));
          if (count) laporan.push(`${no}: "${op.cari}" diganti di ${count} tempat.`);
          else amaran.push(`${no}: teks "${op.cari}" tidak dijumpai.`);
          break;
        }
        case "isi_bentuk": {
          const sh = shapeAt(op.slaid, op.bentuk);
          if (sh.kind !== "teks") throw new Error(`S${op.slaid} B${op.bentuk} ialah jadual; guna isi_sel.`);
          setBodyText(ensureBody(sh), op.teks);
          laporan.push(`${no}: S${op.slaid} B${op.bentuk} diisi.`);
          break;
        }
        case "isi_sel": {
          const sh = tableAt(op.slaid, op.bentuk);
          const tr = kids(sh.tbl!, A, "tr")[op.baris - 1];
          if (!tr) throw new Error(`Baris ${op.baris} tiada dalam jadual.`);
          const tc = kids(tr, A, "tc")[op.lajur - 1];
          if (!tc) throw new Error(`Lajur ${op.lajur} tiada dalam baris ${op.baris}.`);
          setBodyText(cellBody(tc), op.teks);
          laporan.push(`${no}: S${op.slaid} B${op.bentuk} baris ${op.baris} lajur ${op.lajur} diisi.`);
          break;
        }
        case "tambah_baris": {
          const sh = tableAt(op.slaid, op.bentuk);
          const rows = kids(sh.tbl!, A, "tr");
          const after = rows[op.selepas_baris - 1];
          if (!after) throw new Error(`Baris ${op.selepas_baris} tiada dalam jadual (ada ${rows.length}).`);
          const tpl = op.selepas_baris === 1 && rows.length > 1 ? rows[1] : after;
          let ref = after.nextSibling;
          let added = 0;
          for (const data of op.baris) {
            const tr = tpl.cloneNode(true) as XEl;
            for (const e of kids(tr, A, "extLst")) tr.removeChild(e);
            kids(tr, A, "tc").forEach((tc, ci) => {
              tc.removeAttribute("vMerge");
              setBodyText(cellBody(tc), data[ci] === undefined ? "" : String(data[ci]));
            });
            sh.tbl!.insertBefore(tr, ref);
            ref = tr.nextSibling;
            added += Number(tr.getAttribute("h") ?? 0);
          }
          frameHeight(sh, added);
          laporan.push(`${no}: ${op.baris.length} baris ditambah selepas baris ${op.selepas_baris} (S${op.slaid} B${op.bentuk}).`);
          if (op.baris.length > 3) amaran.push(`${no}: jadual makin panjang; semak sama ada ia masih muat dalam slaid.`);
          break;
        }
        case "padam_baris": {
          const sh = tableAt(op.slaid, op.bentuk);
          const rows = kids(sh.tbl!, A, "tr");
          const targets = op.baris.map((b) => {
            const r = rows[b - 1];
            if (!r) throw new Error(`Baris ${b} tiada dalam jadual.`);
            return r;
          });
          if (targets.length >= rows.length) throw new Error("Tidak boleh padam semua baris jadual.");
          let removed = 0;
          for (const r of targets) {
            removed += Number(r.getAttribute("h") ?? 0);
            sh.tbl!.removeChild(r);
          }
          frameHeight(sh, -removed);
          laporan.push(`${no}: ${targets.length} baris dipadam (S${op.slaid} B${op.bentuk}).`);
          break;
        }
        case "salin_slaid": {
          slideAt(op.slaid);
          const after = (op.letak_selepas ?? op.slaid) - 1;
          if (after >= deck.slides.length) throw new Error(`letak_selepas melebihi bilangan slaid (${deck.slides.length}).`);
          await duplicateSlide(deck, op.slaid - 1, after);
          laporan.push(`${no}: salinan S${op.slaid} diletak sebagai slaid ${after + 2}. Slaid selepasnya bergerak satu nombor.`);
          break;
        }
        case "padam_slaid": {
          slideAt(op.slaid);
          if (deck.slides.length === 1) throw new Error("Tidak boleh padam satu-satunya slaid.");
          deleteSlide(deck, op.slaid - 1);
          laporan.push(`${no}: slaid ${op.slaid} dipadam. Slaid selepasnya naik satu nombor.`);
          break;
        }
        case "pindah_slaid": {
          slideAt(op.slaid);
          if (op.ke > deck.slides.length) throw new Error(`'ke' melebihi bilangan slaid (${deck.slides.length}).`);
          moveSlide(deck, op.slaid - 1, op.ke - 1);
          laporan.push(`${no}: slaid ${op.slaid} dipindah ke kedudukan ${op.ke}.`);
          break;
        }
        case "nota": {
          const body = notesBody(deck, slideAt(op.slaid));
          if (!body) throw new Error(`Slaid ${op.slaid} tiada ruang nota penceramah dalam fail ini.`);
          setBodyText(body, op.teks);
          laporan.push(`${no}: nota penceramah slaid ${op.slaid} dikemas kini.`);
          break;
        }
      }
    } catch (e) {
      amaran.push(`${no}: GAGAL - ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  for (const s of deck.slides) {
    deck.zip.file(s.path, serialize(s.doc));
    deck.zip.file(relsPathOf(s.path), serialize(s.rels));
  }
  for (const [p, d] of notesCache.get(deck) ?? []) if (!deck.removed.includes(p)) deck.zip.file(p, serialize(d));
  for (const p of deck.removed) deck.zip.remove(p);
  deck.zip.file("ppt/presentation.xml", serialize(deck.pres));
  deck.zip.file(relsPathOf("ppt/presentation.xml"), serialize(deck.presRels));
  deck.zip.file("[Content_Types].xml", serialize(deck.ct));
  const out = await deck.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { buf: out, laporan, amaran };
}
