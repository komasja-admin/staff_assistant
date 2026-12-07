import fs from "fs";
import path from "path";

export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), "data"));
export const REF_DIR = path.join(DATA_DIR, "rujukan");
export const OUTPUT_DIR = path.join(DATA_DIR, "output");
export const ASSET_DIR = path.join(DATA_DIR, "aset");

for (const dir of [DATA_DIR, REF_DIR, OUTPUT_DIR, ASSET_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}
