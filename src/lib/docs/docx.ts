import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  ImageRun,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  type FileChild,
} from "docx";
import { BRAND_HEX, BRAND_LIGHT_HEX } from "../brand";
import { fitLogo, type Letterhead } from "./letterhead";
import { inlineRuns, type Dokumen } from "./schema";

const FONT = "Arial";
const NONE = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const NO_BORDERS = { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE };
const THIN = { style: BorderStyle.SINGLE, size: 4, color: "808080" };
const THIN_BORDERS = { top: THIN, bottom: THIN, left: THIN, right: THIN, insideHorizontal: THIN, insideVertical: THIN };

function runs(text: string, opts: { bold?: boolean; size?: number; italics?: boolean; color?: string } = {}): TextRun[] {
  const out: TextRun[] = [];
  const lines = text.split("\n");
  lines.forEach((line, li) => {
    inlineRuns(line).forEach((seg, si) => {
      out.push(
        new TextRun({
          text: seg.text,
          bold: opts.bold || seg.bold,
          italics: opts.italics,
          size: opts.size,
          color: opts.color,
          font: FONT,
          break: li > 0 && si === 0 ? 1 : undefined,
        }),
      );
    });
  });
  return out;
}

function letterheadBlocks(lh: Letterhead): FileChild[] {
  const textParas = [
    new Paragraph({ children: runs(lh.nama.toUpperCase(), { bold: true, size: 28, color: BRAND_HEX }), spacing: { after: 40 } }),
    ...lh.barisInfo.map((l) => new Paragraph({ children: runs(l, { size: 17, color: "444444" }), spacing: { after: 0 } })),
  ];
  let head: FileChild;
  if (lh.logo) {
    const size = fitLogo(lh.logo.width, lh.logo.height, 80, 80); // piksel
    head = new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 14, type: WidthType.PERCENTAGE },
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.CENTER,
              children: [
                new Paragraph({
                  children: [new ImageRun({ type: lh.logo.type, data: lh.logo.data, transformation: size })],
                }),
              ],
            }),
            new TableCell({
              width: { size: 86, type: WidthType.PERCENTAGE },
              borders: NO_BORDERS,
              verticalAlign: VerticalAlign.CENTER,
              children: textParas,
            }),
          ],
        }),
      ],
    });
    return [head, rule()];
  }
  return [...textParas, rule()];
}

function rule(): Paragraph {
  return new Paragraph({
    border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: BRAND_HEX, space: 1 } },
    spacing: { after: 240 },
    children: [],
  });
}

const ALIGN = {
  kiri: AlignmentType.LEFT,
  tengah: AlignmentType.CENTER,
  kanan: AlignmentType.RIGHT,
  penuh: AlignmentType.JUSTIFIED,
} as const;

export async function buildDocx(doc: Dokumen, lh: Letterhead): Promise<Buffer> {
  const children: FileChild[] = [];
  if (doc.kepala_surat !== false && lh.nama) children.push(...letterheadBlocks(lh));

  let listInstance = 0;
  for (const b of doc.blok) {
    switch (b.jenis) {
      case "tajuk": {
        const aras = b.aras ?? 1;
        const size = aras === 1 ? 26 : aras === 2 ? 24 : 22;
        children.push(
          new Paragraph({
            children: runs(b.teks, { bold: true, size, italics: aras === 3 }),
            alignment: aras === 1 ? AlignmentType.CENTER : AlignmentType.LEFT,
            spacing: { before: aras === 1 ? 120 : 200, after: 120 },
            keepNext: true,
          }),
        );
        break;
      }
      case "perenggan": {
        // Setiap baris jadi perenggan sendiri: baris dengan "line break" dalam perenggan sejajar penuh akan meregang.
        const lines = b.teks.split("\n");
        lines.forEach((line, i) =>
          children.push(
            new Paragraph({
              children: runs(line),
              alignment: ALIGN[b.jajaran ?? "penuh"],
              spacing: { after: i === lines.length - 1 ? 160 : 40, line: 300 },
            }),
          ),
        );
        break;
      }
      case "senarai": {
        listInstance += 1;
        for (const item of b.item) {
          children.push(
            new Paragraph({
              children: runs(item),
              alignment: AlignmentType.JUSTIFIED,
              spacing: { after: 80, line: 300 },
              ...(b.bernombor
                ? { numbering: { reference: "bernombor", level: 0, instance: listInstance } }
                : { numbering: { reference: "bulet", level: 0 } }),
            }),
          );
        }
        children.push(new Paragraph({ children: [], spacing: { after: 80 } }));
        break;
      }
      case "jadual": {
        const header = new TableRow({
          tableHeader: true,
          children: b.lajur.map(
            (h) =>
              new TableCell({
                shading: { type: ShadingType.CLEAR, fill: BRAND_LIGHT_HEX, color: "auto" },
                verticalAlign: VerticalAlign.CENTER,
                children: [new Paragraph({ children: runs(h, { bold: true, size: 20 }), spacing: { before: 40, after: 40 } })],
              }),
          ),
        });
        const rows = b.baris.map(
          (r) =>
            new TableRow({
              children: b.lajur.map(
                (_, i) =>
                  new TableCell({
                    children: [
                      new Paragraph({
                        children: runs(String(r[i] ?? ""), { size: 20 }),
                        alignment: typeof r[i] === "number" ? AlignmentType.RIGHT : AlignmentType.LEFT,
                        spacing: { before: 30, after: 30 },
                      }),
                    ],
                  }),
              ),
            }),
        );
        children.push(
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: THIN_BORDERS, rows: [header, ...rows] }),
          new Paragraph({ children: [], spacing: { after: 160 } }),
        );
        break;
      }
      case "medan":
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: NO_BORDERS,
            rows: b.medan.map(
              (m) =>
                new TableRow({
                  children: [
                    new TableCell({
                      width: { size: 20, type: WidthType.PERCENTAGE },
                      borders: NO_BORDERS,
                      children: [new Paragraph({ children: runs(m.label, { bold: true }), spacing: { after: 60 } })],
                    }),
                    new TableCell({
                      width: { size: 3, type: WidthType.PERCENTAGE },
                      borders: NO_BORDERS,
                      children: [new Paragraph({ children: runs(":"), spacing: { after: 60 } })],
                    }),
                    new TableCell({
                      width: { size: 77, type: WidthType.PERCENTAGE },
                      borders: NO_BORDERS,
                      children: [new Paragraph({ children: runs(m.nilai), spacing: { after: 60 } })],
                    }),
                  ],
                }),
            ),
          }),
          new Paragraph({ children: [], spacing: { after: 120 } }),
        );
        break;
      case "tandatangan":
        if (b.penutup) children.push(new Paragraph({ children: runs(b.penutup), spacing: { before: 240, after: 0 } }));
        children.push(
          new Paragraph({ children: [], spacing: { after: 900 } }),
          new Paragraph({ children: runs(b.nama.startsWith("(") ? b.nama : `(${b.nama})`, { bold: true }), spacing: { after: 0 } }),
        );
        if (b.jawatan) children.push(new Paragraph({ children: runs(b.jawatan), spacing: { after: 160 } }));
        break;
      case "pemisah_halaman":
        children.push(new Paragraph({ children: [new PageBreak()] }));
        break;
      case "garisan":
        children.push(rule());
        break;
    }
  }

  const document = new Document({
    title: doc.tajuk,
    creator: lh.nama || "AI Staff Assistant",
    styles: { default: { document: { run: { font: FONT, size: 22 } } } },
    numbering: {
      config: [
        {
          reference: "bernombor",
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "%1.",
              alignment: AlignmentType.START,
              style: { paragraph: { indent: { left: 567, hanging: 425 } } },
            },
          ],
        },
        {
          reference: "bulet",
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: "•",
              alignment: AlignmentType.START,
              style: { paragraph: { indent: { left: 567, hanging: 283 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: doc.orientasi === "landskap" ? { orientation: PageOrientation.LANDSCAPE } : undefined,
            margin: { top: 1134, bottom: 1134, left: 1304, right: 1134 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ children: [PageNumber.CURRENT], size: 18, font: FONT, color: "666666" }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(document);
}
