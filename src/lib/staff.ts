export type StaffId = "hr" | "admin" | "it";
export type RefScope = StaffId | "semua";

export interface StaffDef {
  id: StaffId;
  nama: string;
  jawatan: string;
  ringkas: string;
  kod: string;
  warna: string; // kelas Tailwind untuk avatar
  skop: string;
  contoh: string[];
}

export const STAFF: Record<StaffId, StaffDef> = {
  hr: {
    id: "hr",
    nama: "Staf HR",
    jawatan: "Pegawai Sumber Manusia",
    ringkas: "Memo HR, surat tawaran, surat amaran, polisi, rekod cuti",
    kod: "HR",
    warna: "bg-rose-600",
    skop:
      "Urusan sumber manusia: memo dalaman HR, surat tawaran kerja, surat pengesahan jawatan, surat amaran dan surat tunjuk sebab, " +
      "notis kepada staf, polisi dan SOP HR, iklan jawatan kosong, borang dan laporan penilaian prestasi, rekod cuti dan kehadiran (Excel), " +
      "pengiraan elaun atau gaji ringkas (Excel), dan kertas cadangan latihan staf.",
    contoh: [
      "Sediakan memo kepada semua staf: pejabat tutup 24 Disember untuk gotong-royong, mula 8 pagi.",
      "Buat surat tawaran kerja untuk jawatan Pembantu Tadbir, gaji RM2,200, lapor diri 5 Januari 2027.",
      "Sediakan templat rekod cuti tahunan staf dalam Excel untuk tahun 2027.",
    ],
  },
  admin: {
    id: "admin",
    nama: "Staf Admin",
    jawatan: "Pegawai Tadbir",
    ringkas: "Kertas kerja, minit mesyuarat, surat rasmi, slaid, bajet",
    kod: "AD",
    warna: "bg-sky-700",
    skop:
      "Urusan pentadbiran: kertas kerja dan kertas cadangan program, minit mesyuarat, notis dan agenda mesyuarat, surat rasmi kepada pihak luar, " +
      "memo pentadbiran, laporan aktiviti/program, anggaran bajet program (Excel), dan slaid pembentangan (PowerPoint).",
    contoh: [
      "Guna kertas kerja program tahun lepas sebagai rujukan, sediakan kertas kerja baharu untuk program 2027.",
      "Tulis minit mesyuarat daripada nota kasar ini: ...",
      "Sediakan slaid pembentangan 8 muka surat untuk kertas kerja tadi.",
    ],
  },
  it: {
    id: "it",
    nama: "Staf IT",
    jawatan: "Pegawai Teknologi Maklumat",
    ringkas: "Laporan insiden, SOP IT, perolehan, inventori aset ICT",
    kod: "IT",
    warna: "bg-emerald-700",
    skop:
      "Urusan jabatan IT: laporan insiden dan kerosakan, permohonan perolehan peralatan ICT, SOP dan garis panduan IT, polisi keselamatan siber, " +
      "senarai inventori aset ICT (Excel), laporan penyelenggaraan, kertas cadangan sistem atau projek IT, dan notis gangguan atau penyelenggaraan sistem.",
    contoh: [
      "Sediakan laporan insiden: server fail down 3 jam pagi tadi sebab bekalan elektrik terputus.",
      "Buat kertas cadangan perolehan 10 unit laptop baharu untuk staf pentadbiran.",
      "Sediakan templat inventori aset ICT dalam Excel.",
    ],
  },
};

export const STAFF_IDS: StaffId[] = ["hr", "admin", "it"];

export function isStaffId(v: unknown): v is StaffId {
  return v === "hr" || v === "admin" || v === "it";
}

export function isRefScope(v: unknown): v is RefScope {
  return isStaffId(v) || v === "semua";
}

export const SCOPE_LABEL: Record<RefScope, string> = {
  hr: "Staf HR",
  admin: "Staf Admin",
  it: "Staf IT",
  semua: "Semua staf",
};
