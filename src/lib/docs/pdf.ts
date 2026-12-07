import type { Content, TDocumentDefinitions, TableCell } from "pdfmake/interfaces";
import { BRAND_HEX, BRAND_LIGHT_HEX } from "../brand";
import { fitLogo, type Letterhead } from "./letterhead";
import { inlineRuns, type Dokumen } from "./schema";

// pdfmake 0.2 (Node): guna fon standard PDF (Helvetica) supaya tiada fail fon tambahan diperlukan.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PdfPrinter = require("pdfmake");
const printer = new PdfPrinter({
  Helvetica: {
    normal: "Helvetica",
    bold: "Helvetica-Bold",
    italics: "Helvetica-Oblique",
    bolditalics: "Helvetica-BoldOblique",
  },
});

const BRAND = `#${BRAND_HEX}`;

function rich(text: string): Content {
  return inlineRuns(text).map((r) => ({ text: r.text, bold: r.bold || undefined }));
}

function letterhead(lh: Letterhead): Content[] {
  const textStack: Content = {
    stack: [
      { text: lh.nama.toUpperCase(), bold: true, fontSize: 14, color: BRAND },
      ...lh.barisInfo.map((l) => ({ text: l, fontSize: 8.5, color: "#444444", margin: [0, 2, 0, 0] as [number, number, number, number] })),
    ],
  };
  const line: Content = {
    canvas: [{ type: "line", x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1.5, lineColor: BRAND }],
    margin: [0, 8, 0, 14],
  };
  if (lh.logo) {
    const size = fitLogo(lh.logo.width, lh.logo.height, 60, 60);
    const mime = lh.logo.type === "png" ? "image/png" : "image/jpeg";
    return [
      {
        columns: [
          { image: `data:${mime};base64,${lh.logo.data.toString("base64")}`, ...size, width: size.width },
          { ...textStack, margin: [10, 6, 0, 0] },
        ],
        columnGap: 0,
      } as Content,
      line,
    ];
  }
  return [textStack, line];
}

export async function buildPdf(doc: Dokumen, lh: Letterhead): Promise<Buffer> {
  const content: Content[] = [];
  if (doc.kepala_surat !== false && lh.nama) content.push(...letterhead(lh));

  for (const b of doc.blok) {
    switch (b.jenis) {
      case "tajuk": {
        const aras = b.aras ?? 1;
        content.push({
          text: rich(b.teks),
          bold: true,
          italics: aras === 3,
          fontSize: aras === 1 ? 13 : aras === 2 ? 12 : 11,
          alignment: aras === 1 ? "center" : "left",
          margin: [0, aras === 1 ? 4 : 10, 0, 6],
        });
        break;
      }
      case "perenggan": {
        const map = { kiri: "left", tengah: "center", kanan: "right", penuh: "justify" } as const;
        content.push({ text: rich(b.teks), alignment: map[b.jajaran ?? "penuh"], lineHeight: 1.25, margin: [0, 0, 0, 8] });
        break;
      }
      case "senarai":
        content.push(
          b.bernombor
            ? { ol: b.item.map((i) => ({ text: rich(i), alignment: "justify" })), margin: [10, 0, 0, 8], lineHeight: 1.2 }
            : { ul: b.item.map((i) => ({ text: rich(i), alignment: "justify" })), margin: [10, 0, 0, 8], lineHeight: 1.2 },
        );
        break;
      case "jadual": {
        const head: TableCell[] = b.lajur.map((h) => ({ text: rich(h), bold: true, fillColor: `#${BRAND_LIGHT_HEX}`, fontSize: 9.5 }));
        const body: TableCell[][] = b.baris.map((r) =>
          b.lajur.map((_, i) => ({
            text: rich(String(r[i] ?? "")),
            fontSize: 9.5,
            alignment: typeof r[i] === "number" ? ("right" as const) : ("left" as const),
          })),
        );
        content.push({
          table: { headerRows: 1, widths: b.lajur.map(() => "*"), body: [head, ...body] },
          layout: {
            hLineColor: () => "#808080",
            vLineColor: () => "#808080",
            hLineWidth: () => 0.5,
            vLineWidth: () => 0.5,
            paddingTop: () => 3,
            paddingBottom: () => 3,
          },
          margin: [0, 0, 0, 10],
        });
        break;
      }
      case "medan":
        content.push({
          table: {
            widths: [90, 8, "*"],
            body: b.medan.map((m) => [{ text: rich(m.label), bold: true }, ":", { text: rich(m.nilai) }]),
          },
          layout: "noBorders",
          margin: [0, 0, 0, 8],
        });
        break;
      case "tandatangan":
        if (b.penutup) content.push({ text: rich(b.penutup), margin: [0, 12, 0, 0] });
        content.push({ text: b.nama.startsWith("(") ? b.nama : `(${b.nama})`, bold: true, margin: [0, 44, 0, 0] });
        if (b.jawatan) content.push({ text: rich(b.jawatan), margin: [0, 0, 0, 8] });
        break;
      case "pemisah_halaman":
        content.push({ text: "", pageBreak: "after" });
        break;
      case "garisan":
        content.push({
          canvas: [{ type: "line", x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1, lineColor: BRAND }],
          margin: [0, 4, 0, 10],
        });
        break;
    }
  }

  const def: TDocumentDefinitions = {
    info: { title: doc.tajuk, author: lh.nama || "AI Staff Assistant" },
    pageSize: "A4",
    pageOrientation: doc.orientasi === "landskap" ? "landscape" : "portrait",
    pageMargins: [62, 56, 56, 56],
    defaultStyle: { font: "Helvetica", fontSize: 10.5 },
    footer: (current: number, total: number) => ({
      text: `${current} / ${total}`,
      alignment: "center",
      fontSize: 8,
      color: "#666666",
      margin: [0, 20, 0, 0],
    }),
    content,
  };

  const pdfDoc = printer.createPdfKitDocument(def);
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    pdfDoc.on("data", (c: Buffer) => chunks.push(c));
    pdfDoc.on("end", () => resolve(Buffer.concat(chunks)));
    pdfDoc.on("error", reject);
    pdfDoc.end();
  });
}
