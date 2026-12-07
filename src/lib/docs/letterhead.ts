import fs from "fs";
import path from "path";
import { ASSET_DIR } from "../paths";
import { getSettings } from "../settings";

export interface Letterhead {
  nama: string;
  barisInfo: string[]; // alamat, telefon, emel, laman
  logo?: { data: Buffer; type: "png" | "jpg"; width: number; height: number };
}

/** Baca saiz piksel PNG/JPEG terus dari bait fail. */
export function imageSize(buf: Buffer): { width: number; height: number; type: "png" | "jpg" } | null {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), type: "png" };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), type: "jpg" };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Logo: guna yang dimuat naik dalam Tetapan; jika tiada, guna logo tetap dalam public/logo-organisasi.(png|jpg). */
function loadLogo(fileName: string): Letterhead["logo"] {
  const candidates = [
    fileName ? path.join(ASSET_DIR, fileName) : "",
    path.join(/* turbopackIgnore: true */ process.cwd(), "public", "logo-organisasi.png"),
    path.join(/* turbopackIgnore: true */ process.cwd(), "public", "logo-organisasi.jpg"),
  ].filter(Boolean);
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    const data = fs.readFileSync(p);
    const size = imageSize(data);
    if (size) return { data, ...size };
  }
  return undefined;
}

export function getLetterhead(): Letterhead {
  const s = getSettings();
  const info = [
    s.org_alamat.replace(/\s*\n\s*/g, ", "),
    [s.org_telefon && `Tel: ${s.org_telefon}`, s.org_emel && `E-mel: ${s.org_emel}`, s.org_laman]
      .filter(Boolean)
      .join("  |  "),
  ].filter(Boolean);
  return {
    nama: s.org_nama,
    barisInfo: info,
    logo: loadLogo(s.logo_fail),
  };
}

/** Skala logo supaya muat dalam kotak maksimum (unit ikut pemanggil). */
export function fitLogo(w: number, h: number, maxW: number, maxH: number) {
  const r = Math.min(maxW / w, maxH / h);
  return { width: Math.round(w * r), height: Math.round(h * r) };
}
