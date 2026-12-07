import pptxgen from "pptxgenjs";
import { BRAND_HEX, BRAND_LIGHT_HEX } from "../brand";
import { fitLogo, type Letterhead } from "./letterhead";
import { inlineRuns, type Persembahan } from "./schema";

const FONT = "Arial";

function richText(text: string, opts: pptxgen.TextPropsOptions = {}): pptxgen.TextProps[] {
  return inlineRuns(text).map((r) => ({ text: r.text, options: { ...opts, bold: r.bold || opts.bold } }));
}

export async function buildPptx(p: Persembahan, lh: Letterhead): Promise<Buffer> {
  const pres = new pptxgen();
  pres.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 inci
  pres.title = p.tajuk;
  pres.author = lh.nama || "AI Staff Assistant";
  const W = 13.33;

  const logoData = lh.logo
    ? `data:${lh.logo.type === "png" ? "image/png" : "image/jpeg"};base64,${lh.logo.data.toString("base64")}`
    : undefined;

  pres.defineSlideMaster({
    title: "KANDUNGAN",
    background: { color: "FFFFFF" },
    objects: [
      { rect: { x: 0, y: 0, w: W, h: 0.12, fill: { color: BRAND_HEX } } },
      { rect: { x: 0, y: 7.05, w: W, h: 0.45, fill: { color: BRAND_LIGHT_HEX } } },
      {
        text: {
          text: lh.nama || "",
          options: { x: 0.5, y: 7.08, w: 9, h: 0.38, fontFace: FONT, fontSize: 10, color: BRAND_HEX },
        },
      },
    ],
    slideNumber: { x: 12.3, y: 7.1, w: 0.6, h: 0.3, fontFace: FONT, fontSize: 10, color: BRAND_HEX },
  });

  // Slaid tajuk
  const t = pres.addSlide();
  t.background = { color: BRAND_HEX };
  if (logoData && lh.logo) {
    const s = fitLogo(lh.logo.width, lh.logo.height, 1.8, 1.8);
    t.addShape("ellipse", { x: (W - 2.1) / 2, y: 0.75, w: 2.1, h: 2.1, fill: { color: "FFFFFF" } });
    t.addImage({ data: logoData, x: (W - s.width) / 2, y: 0.75 + (2.1 - s.height) / 2, w: s.width, h: s.height });
  }
  t.addText(p.tajuk, {
    x: 0.8, y: 3.1, w: W - 1.6, h: 1.6, align: "center", valign: "middle",
    fontFace: FONT, fontSize: 34, bold: true, color: "FFFFFF",
  });
  if (p.subtajuk) {
    t.addText(p.subtajuk, {
      x: 0.8, y: 4.7, w: W - 1.6, h: 0.8, align: "center", fontFace: FONT, fontSize: 18, color: "DDEEDD",
    });
  }
  if (lh.nama) {
    t.addText(lh.nama, { x: 0.8, y: 6.4, w: W - 1.6, h: 0.5, align: "center", fontFace: FONT, fontSize: 12, color: "FFFFFF" });
  }

  for (const s of p.slaid) {
    const slide = pres.addSlide({ masterName: "KANDUNGAN" });
    slide.addText(s.tajuk, {
      x: 0.5, y: 0.35, w: W - 1, h: 0.9, fontFace: FONT, fontSize: 26, bold: true, color: BRAND_HEX, valign: "middle",
    });
    let y = 1.4;
    const points = s.poin ?? [];
    if (points.length) {
      const h = s.jadual ? Math.min(2.2, 0.45 * points.length + 0.2) : 5.4;
      const body: pptxgen.TextProps[] = [];
      for (const pt of points) {
        const sub = /^\s{2,}|^-\s/.test(pt);
        // Sifat perenggan (bulet, inden) mesti ada pada setiap run dalam baris yang sama.
        const runs = richText(pt.replace(/^\s*-\s*/, "").trim(), {
          fontSize: sub ? 16 : 20,
          color: "333333",
          bullet: sub ? { indent: 20 } : true,
          indentLevel: sub ? 1 : 0,
        });
        runs[runs.length - 1].options = { ...runs[runs.length - 1].options, breakLine: true };
        body.push(...runs);
      }
      slide.addText(body, {
        x: 0.6, y, w: W - 1.2, h, fontFace: FONT, valign: "top", paraSpaceAfter: 8, fit: "shrink",
      });
      y += h + 0.2;
    }
    if (s.jadual) {
      const rows: pptxgen.TableRow[] = [
        s.jadual.lajur.map((c) => ({ text: c, options: { bold: true, color: "FFFFFF", fill: { color: BRAND_HEX } } })),
        ...s.jadual.baris.map((r, ri) =>
          s.jadual!.lajur.map((_, i) => ({
            text: String(r[i] ?? ""),
            options: {
              fill: { color: ri % 2 ? "FFFFFF" : "F5F8F5" },
              align: typeof r[i] === "number" ? ("right" as const) : ("left" as const),
            },
          })),
        ),
      ];
      slide.addTable(rows, {
        x: 0.6, y, w: W - 1.2, fontFace: FONT, fontSize: 13, border: { type: "solid", pt: 0.5, color: "BBBBBB" },
        autoPage: true, autoPageRepeatHeader: true, autoPageSlideStartY: 1.4,
      });
    }
    if (s.nota) slide.addNotes(s.nota);
  }

  const out = await pres.write({ outputType: "nodebuffer" });
  return out as Buffer;
}
