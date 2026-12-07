import ExcelJS from "exceljs";
import { BRAND_HEX, BRAND_LIGHT_HEX } from "../brand";
import type { Letterhead } from "./letterhead";
import type { ExcelDoc } from "./schema";

const NUMFMT = {
  nombor: "#,##0.##",
  wang: '"RM" #,##0.00',
  peratus: "0.0%",
  tarikh: "dd/mm/yyyy",
} as const;

function colLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function toCell(v: string | number | boolean, format?: string): ExcelJS.CellValue {
  if (typeof v === "string") {
    if (v.startsWith("=")) return { formula: v.slice(1) };
    if (format === "tarikh") {
      const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/) ?? null;
      const d = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
      if (d) return new Date(Date.UTC(+d[3], +d[2] - 1, +d[1]));
    }
    if ((format === "nombor" || format === "wang" || format === "peratus") && /^-?[\d,]+(\.\d+)?$/.test(v.trim())) {
      return Number(v.replace(/,/g, ""));
    }
  }
  return v;
}

export async function buildXlsx(x: ExcelDoc, lh: Letterhead): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = lh.nama || "AI Staff Assistant";
  wb.created = new Date();

  for (const h of x.helaian) {
    const ws = wb.addWorksheet(h.nama.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
    const n = h.lajur.length;
    let r = 1;

    if (lh.nama) {
      ws.mergeCells(r, 1, r, n);
      const c = ws.getCell(r, 1);
      c.value = lh.nama.toUpperCase();
      c.font = { bold: true, size: 12, color: { argb: `FF${BRAND_HEX}` } };
      r++;
    }
    if (h.tajuk) {
      ws.mergeCells(r, 1, r, n);
      const c = ws.getCell(r, 1);
      c.value = h.tajuk;
      c.font = { bold: true, size: 14 };
      r++;
    }
    if (r > 1) r++; // baris kosong

    const headerRow = r;
    h.lajur.forEach((col, i) => {
      const c = ws.getCell(headerRow, i + 1);
      c.value = col.tajuk;
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${BRAND_HEX}` } };
      c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      c.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
    });
    ws.getRow(headerRow).height = 22;

    h.baris.forEach((row, ri) => {
      const rr = headerRow + 1 + ri;
      h.lajur.forEach((col, ci) => {
        const c = ws.getCell(rr, ci + 1);
        const v = row[ci];
        if (v !== undefined && v !== "") c.value = toCell(v, col.format);
        if (col.format && col.format !== "teks") c.numFmt = NUMFMT[col.format];
        c.border = {
          top: { style: "thin", color: { argb: "FFCCCCCC" } },
          bottom: { style: "thin", color: { argb: "FFCCCCCC" } },
          left: { style: "thin", color: { argb: "FFCCCCCC" } },
          right: { style: "thin", color: { argb: "FFCCCCCC" } },
        };
        c.alignment = { vertical: "top", wrapText: !col.format || col.format === "teks" };
        if (ri % 2 === 1) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7FAF7" } };
      });
    });

    const lastData = headerRow + h.baris.length;
    if (h.jumlah && h.baris.length) {
      const tr = lastData + 1;
      ws.getCell(tr, 1).value = "JUMLAH";
      h.lajur.forEach((col, ci) => {
        const c = ws.getCell(tr, ci + 1);
        if (ci > 0 && (col.format === "nombor" || col.format === "wang")) {
          const L = colLetter(ci + 1);
          c.value = { formula: `SUM(${L}${headerRow + 1}:${L}${lastData})` };
          c.numFmt = NUMFMT[col.format];
        }
        c.font = { bold: true };
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${BRAND_LIGHT_HEX}` } };
        c.border = { top: { style: "thin" }, bottom: { style: "double" } };
      });
    }

    // Lebar lajur
    h.lajur.forEach((col, ci) => {
      const longest = Math.max(
        col.tajuk.length,
        ...h.baris.map((row) => String(row[ci] ?? "").length),
      );
      ws.getColumn(ci + 1).width = col.lebar ?? Math.min(60, Math.max(10, longest + 3));
    });

    ws.views = [{ state: "frozen", ySplit: headerRow }];
    if (h.baris.length) {
      ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: lastData, column: n } };
    }
    ws.pageSetup = { paperSize: 9, orientation: n > 6 ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}
