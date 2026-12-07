import ExcelJS from "exceljs";
import { execFile } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { BRAND_HEX, BRAND_LIGHT_HEX } from "./brand";

/**
 * PDF ke Word / Excel tanpa AI, melalui skrip Python scripts/pdf_tukar.py
 * (pdf2docx untuk Word, PyMuPDF untuk jadual). Pilihan: sistem tetap berjalan tanpanya.
 */

const SCRIPT = path.join(/* turbopackIgnore: true */ process.cwd(), "scripts", "pdf_tukar.py");

export const NO_PDF_TOOL_MSG =
  "Penukar PDF belum dipasang pada server ini. Pasang Python dan jalankan 'pip install pdf2docx', kemudian mulakan semula sistem.";

export const SCANNED_MSG =
  "PDF ini imbasan (gambar sahaja, tiada teks), jadi tidak boleh ditukar terus. Lampirkan PDF ini dalam chat staf dan minta dia baca secara visual dan bina semula.";

function run(bin: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(stderr?.toString().trim().split("\n").pop() || err.message));
      else resolve(stdout.toString());
    });
  });
}

let pythonCheck: Promise<string | null> | null = null;

/** Cari Python yang ada pdf2docx: PYTHON_PATH, kemudian python3, python, py. Keputusan disimpan. */
export function pdfToolPython(): Promise<string | null> {
  if (!pythonCheck) {
    pythonCheck = (async () => {
      if (!fs.existsSync(SCRIPT)) return null;
      const candidates = [process.env.PYTHON_PATH, "python3", "python", "py"].filter(Boolean) as string[];
      for (const bin of candidates) {
        try {
          if ((await run(bin, [SCRIPT, "semak"], 60_000)).trim() === "ok") return bin;
        } catch {
          // cuba calon seterusnya
        }
      }
      return null;
    })();
  }
  return pythonCheck;
}

async function withTempPdf<T>(buf: Buffer, fn: (dir: string, input: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pdf-"));
  try {
    const input = path.join(dir, "dokumen.pdf");
    fs.writeFileSync(input, buf);
    return await fn(dir, input);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** PDF imbasan: purata kurang daripada 30 aksara bermakna setiap halaman. */
function isScanned(chars: number, pages: number): boolean {
  return chars < Math.max(50, pages * 30);
}

export async function pdfToDocx(buf: Buffer): Promise<Buffer> {
  const py = await pdfToolPython();
  if (!py) throw new Error(NO_PDF_TOOL_MSG);
  return withTempPdf(buf, async (dir, input) => {
    const output = path.join(dir, "hasil.docx");
    const info = JSON.parse(await run(py, [SCRIPT, "docx", input, output], 300_000)) as { halaman: number; aksara: number };
    if (isScanned(info.aksara, info.halaman)) throw new Error(SCANNED_MSG);
    return fs.readFileSync(output);
  });
}

type TableData = { aksara: number; halaman: { halaman: number; jadual: string[][][]; baris: string[][] }[] };

export async function pdfTables(buf: Buffer): Promise<TableData> {
  const py = await pdfToolPython();
  if (!py) throw new Error(NO_PDF_TOOL_MSG);
  return withTempPdf(buf, async (_dir, input) => JSON.parse(await run(py, [SCRIPT, "jadual", input], 300_000)) as TableData);
}

/** Tukar teks sel kepada nombor jika ia jelas nombor (cth "2,500.00", "RM 150", "12.5%", "(300.00)"). */
function toCell(raw: string): { v: string | number; fmt?: string } {
  const s = raw.trim();
  const m = /^(\()?(-)?(?:RM\s?)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\))?(%)?$/i.exec(s);
  if (!m || (m[1] && !m[5]) || (!m[1] && m[5])) return { v: raw };
  const intPart = m[3].replace(/,/g, "");
  // Nombor bermula dengan 0 (cth no. telefon / kod) atau terlalu panjang kekal sebagai teks.
  if ((intPart.length > 1 && intPart.startsWith("0") && !m[4]) || intPart.length > 12) return { v: raw };
  let n = Number(intPart + (m[4] ?? ""));
  if (m[1] || m[2]) n = -n;
  if (m[6]) return { v: n / 100, fmt: "0.00%" };
  const dec = m[4] ? m[4].length - 1 : 0;
  return { v: n, fmt: m[3].includes(",") || dec ? `#,##0${dec ? "." + "0".repeat(Math.min(dec, 4)) : ""}` : undefined };
}

/** Gabung jadual yang bersambung ke halaman seterusnya (bilangan lajur sama). Pengepala berulang dibuang. */
function collectTables(data: TableData): { halaman: number; rows: string[][] }[] {
  const tables: { halaman: number; rows: string[][] }[] = [];
  let prevPage = -1;
  let prevWasLastOnPage = false;
  for (const pg of data.halaman) {
    pg.jadual.forEach((rows, i) => {
      const last = tables[tables.length - 1];
      const cols = Math.max(...rows.map((r) => r.length));
      const lastCols = last ? Math.max(...last.rows.map((r) => r.length)) : -1;
      if (last && i === 0 && prevWasLastOnPage && pg.halaman === prevPage + 1 && cols === lastCols) {
        const header = last.rows[0].join("|");
        last.rows.push(...(rows[0].join("|") === header ? rows.slice(1) : rows));
      } else {
        tables.push({ halaman: pg.halaman, rows });
      }
    });
    prevWasLastOnPage = pg.jadual.length > 0;
    prevPage = pg.halaman;
  }
  return tables;
}

export async function pdfToXlsx(buf: Buffer): Promise<Buffer> {
  const data = await pdfTables(buf);
  if (isScanned(data.aksara, data.halaman.length)) throw new Error(SCANNED_MSG);

  const wb = new ExcelJS.Workbook();
  wb.creator = "AI Staff Assistant";
  const border = { style: "thin" as const, color: { argb: "FFBFBFBF" } };
  const tables = collectTables(data);

  const fill = (ws: ExcelJS.Worksheet, rows: string[][], header: boolean) => {
    const widths: number[] = [];
    rows.forEach((r, ri) => {
      const row = ws.addRow([]);
      r.forEach((raw, ci) => {
        const cell = row.getCell(ci + 1);
        const isHeader = header && ri === 0;
        const { v, fmt } = isHeader ? { v: raw, fmt: undefined } : toCell(raw);
        cell.value = v;
        if (fmt) cell.numFmt = fmt;
        if (header) cell.border = { top: border, left: border, bottom: border, right: border };
        if (isHeader) {
          cell.font = { bold: true, color: { argb: `FF${BRAND_HEX}` } };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${BRAND_LIGHT_HEX}` } };
        }
        cell.alignment = { vertical: "top", wrapText: true };
        widths[ci] = Math.max(widths[ci] ?? 8, Math.min(60, String(raw).length + 2));
      });
    });
    widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
  };

  if (tables.length) {
    tables.forEach((t, i) => {
      const ws = wb.addWorksheet(tables.length === 1 ? "Jadual" : `Jadual ${i + 1} (hal ${t.halaman})`.slice(0, 31));
      fill(ws, t.rows, true);
      ws.views = [{ state: "frozen", ySplit: 1 }];
    });
  } else {
    // Tiada jadual bergaris: salin teks baris demi baris, dipecah kepada lajur mengikut jarak.
    const ws = wb.addWorksheet("Teks");
    const rows: string[][] = [];
    for (const pg of data.halaman) {
      if (rows.length) rows.push([]);
      rows.push(...pg.baris);
    }
    fill(ws, rows, false);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
