import { db } from "./db";

export interface Settings {
  org_nama: string;
  org_alamat: string;
  org_telefon: string;
  org_emel: string;
  org_laman: string;
  arahan_hr: string;
  arahan_admin: string;
  arahan_it: string;
  logo_fail: string;
  logo_lebar: string;
  logo_tinggi: string;
}

const DEFAULTS: Settings = {
  org_nama: "Koperasi Masja Kuching Berhad",
  org_alamat: "",
  org_telefon: "",
  org_emel: "",
  org_laman: "",
  arahan_hr: "",
  arahan_admin: "",
  arahan_it: "",
  logo_fail: "",
  logo_lebar: "",
  logo_tinggi: "",
};

export const EDITABLE_KEYS = [
  "org_nama",
  "org_alamat",
  "org_telefon",
  "org_emel",
  "org_laman",
  "arahan_hr",
  "arahan_admin",
  "arahan_it",
] as const;

export function getSettings(): Settings {
  const rows = db().prepare("SELECT kunci, nilai FROM tetapan").all() as { kunci: string; nilai: string }[];
  const s: Settings = { ...DEFAULTS };
  for (const r of rows) {
    if (r.kunci in s) (s as unknown as Record<string, string>)[r.kunci] = r.nilai;
  }
  return s;
}

export function setSettings(patch: Partial<Settings>) {
  const stmt = db().prepare(
    "INSERT INTO tetapan (kunci, nilai) VALUES (?, ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai",
  );
  const tx = db().transaction((entries: [string, string][]) => {
    for (const [k, v] of entries) stmt.run(k, v);
  });
  tx(Object.entries(patch).filter(([k, v]) => k in DEFAULTS && typeof v === "string") as [string, string][]);
}
