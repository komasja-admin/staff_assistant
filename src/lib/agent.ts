import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaImageBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaRequestDocumentBlock,
  BetaTextBlockParam,
  BetaTool,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import fs from "fs";
import path from "path";
import { availableTargets, CONVERT_TARGETS, convertAny, convertFile, converterAvailable, NO_CONVERTER_MSG, recalcXlsx, type Target } from "./convert";
import { cachedFormulaValues, editExcel, EditExcelSchema, excelStructure, hasUncachedFormulas } from "./docs/exceledit";
import { db, newId } from "./db";
import { extractText, meaningfulLength } from "./extract";
import { generateDocument, generatePresentation, generateSpreadsheet, saveOutput, type OutputFile } from "./docs/generate";
import { editPpt, EditPptSchema, pptStructure } from "./docs/pptedit";
import { editWord, EditWordSchema, wordStructure } from "./docs/wordedit";
import { OUTPUT_DIR, REF_DIR } from "./paths";
import { IMAGE_MEDIA, pdfPageCount, pdfSlice, VISUAL_MAX_BYTES, VISUAL_MAX_PAGES } from "./visual";
import { DokumenSchema, ExcelSchema, parseInput, PersembahanSchema } from "./docs/schema";
import { getSettings } from "./settings";
import { STAFF, type StaffId } from "./staff";
import { TOOL_LABEL } from "./toolLabels";

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
const EFFORT = (process.env.ANTHROPIC_EFFORT || "medium") as "low" | "medium" | "high";
const MAX_STEPS = 20;
const READ_CHUNK = 60_000;

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  if (!client) client = new Anthropic();
  return client;
}

/** Peristiwa yang dihantar ke pelayar semasa staf sedang bekerja. */
export type ChatEvent =
  | { type: "perbualan"; id: string; tajuk: string }
  | { type: "teks"; teks: string }
  | { type: "alat"; label: string }
  | { type: "fail"; fail: OutputFile }
  | { type: "ralat"; mesej: string }
  | { type: "selesai" };

// ---------- Alat (tools) ----------

const BLOK_ITEM = {
  type: "object",
  description:
    "Satu blok kandungan. Isi medan yang berkaitan dengan 'jenis' sahaja. " +
    "tajuk: teks + aras (1=tajuk utama di tengah, 2=tajuk bahagian, 3=sub-bahagian). " +
    "perenggan: teks (+ jajaran, lalai 'penuh'). senarai: item + bernombor. jadual: lajur + baris. " +
    "medan: medan [{label, nilai}] untuk baris seperti Kepada/Daripada/Tarikh/Perkara/No. Rujukan. " +
    "tandatangan: penutup (cth 'Yang benar,' atau 'Sekian, terima kasih.'), nama, jawatan. " +
    "pemisah_halaman dan garisan tiada medan lain. Guna **teks** untuk huruf tebal dan \\n untuk baris baharu.",
  properties: {
    jenis: {
      type: "string",
      enum: ["tajuk", "perenggan", "senarai", "jadual", "medan", "tandatangan", "pemisah_halaman", "garisan"],
    },
    teks: { type: "string" },
    aras: { type: "integer", enum: [1, 2, 3] },
    jajaran: { type: "string", enum: ["kiri", "tengah", "kanan", "penuh"] },
    item: { type: "array", items: { type: "string" } },
    bernombor: { type: "boolean" },
    lajur: { type: "array", items: { type: "string" } },
    baris: { type: "array", items: { type: "array", items: { type: ["string", "number"] } } },
    medan: {
      type: "array",
      items: {
        type: "object",
        properties: { label: { type: "string" }, nilai: { type: "string" } },
        required: ["label", "nilai"],
      },
    },
    penutup: { type: "string" },
    nama: { type: "string" },
    jawatan: { type: "string" },
  },
  required: ["jenis"],
} as const;

const TOOLS: BetaTool[] = [
  {
    name: "senarai_rujukan",
    description:
      "Senaraikan dokumen rujukan yang Master muat naik untuk kamu (kertas kerja lama, templat, polisi, contoh surat). " +
      "Guna ini sebelum menulis dokumen yang mungkin ada contoh atau templat sedia ada.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "baca_rujukan",
    description:
      "Baca satu dokumen rujukan berdasarkan ID daripada senarai_rujukan. " +
      "paparan='teks' (lalai): teks sahaja, murah dan pantas, sesuai untuk dokumen biasa. " +
      "paparan='visual': kamu nampak halaman sebenar seperti manusia (susun atur, jadual, cop, tandatangan, carta). " +
      "Guna 'visual' untuk PDF imbasan/gambar, jadual yang perlu disalin tepat (cth PDF ke Excel), borang, " +
      "atau apabila teks kelihatan bercampur. Gambar sentiasa dibaca secara visual. " +
      `Bacaan visual maksimum ${VISUAL_MAX_PAGES} halaman sekali; guna halaman_mula/halaman_akhir untuk dokumen panjang.`,
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID rujukan, atau ID fail hasil untuk menyemak hasil kerja sendiri" },
        paparan: { type: "string", enum: ["teks", "visual"] },
        mula: { type: "integer", description: "Untuk paparan teks: kedudukan aksara untuk sambung membaca (lalai 0)" },
        halaman_mula: { type: "integer", description: "Untuk paparan visual: halaman pertama (bermula 1)" },
        halaman_akhir: { type: "integer", description: "Untuk paparan visual: halaman terakhir (termasuk)" },
      },
      required: ["id"],
    },
  },
  {
    name: "tukar_format",
    description:
      "Tukar format fail secara automatik tanpa AI. 'id' boleh ID rujukan atau ID fail yang dijana/diedit sebelum ini. Pasangan yang disokong: " +
      "Word/Excel/PowerPoint ke PDF (hasil sama 100%); .doc/.xls/.ppt ke .docx/.xlsx/.pptx; " +
      "PDF ke Word (susun atur hampir sama, teks dan jadual boleh diedit); PDF ke Excel (jadual dalam PDF disalin tepat, satu helaian setiap jadual); " +
      "PDF ke PowerPoint (setiap halaman jadi satu slaid). " +
      "Tidak berfungsi untuk PDF imbasan (tiada teks): untuk itu baca secara visual dan bina semula dengan alat jana_.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID rujukan atau ID fail hasil" },
        ke: { type: "string", enum: ["pdf", "docx", "xlsx", "pptx"] },
      },
      required: ["id", "ke"],
    },
  },
  {
    name: "struktur_word",
    description:
      "Lihat struktur fail Word (.docx/.doc) dengan nombor setiap perenggan [P1], [P2]... dan jadual [J1] (baris B, lajur L). " +
      "Wajib dipanggil sebelum edit_word. 'id' boleh ID rujukan atau ID fail hasil (cth fail daripada tukar_format atau edit_word sebelum ini).",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        mula: { type: "integer", description: "Untuk dokumen panjang: mula paparan dari perenggan ini" },
      },
      required: ["id"],
    },
  },
  {
    name: "edit_word",
    description:
      "Edit fail Word ASAL secara terus dan simpan sebagai fail baharu. Kepala surat, logo, font, gaya, penomboran, jadual dan susun atur asal kekal; " +
      "hanya bahagian yang diubah sahaja berubah. Sesuai untuk isi templat/borang, kemas kini kertas kerja lama, dan pindaan kecil. " +
      "Semua nombor P/J/B/L merujuk struktur_word SEBELUM edit ini (semua operasi dalam satu panggilan guna nombor asal). " +
      "Jenis operasi: " +
      "ganti_teks {cari, ganti, semua} ganti teks di mana-mana termasuk kepala/kaki halaman (lalai semua tempat; guna teks yang cukup unik); " +
      "ganti_perenggan {p, teks} tulis semula satu perenggan; " +
      "tambah_perenggan {selepas atau sebelum, teks (satu atau senarai), gaya_dari} perenggan baharu dengan gaya perenggan gaya_dari (lalai perenggan rujukan); " +
      "padam_perenggan {p, hingga}; " +
      "isi_sel {jadual, baris, lajur, teks}; " +
      "tambah_baris {jadual, selepas_baris, baris: [[nilai lajur1, lajur2, ...]], gaya_dari_baris}; " +
      "padam_baris {jadual, baris: [nombor]}; padam_jadual {jadual}. " +
      "Dalam teks: **tebal**, \n untuk baris baharu dalam perenggan yang sama.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID fail Word (rujukan atau fail hasil)" },
        nama_fail: { type: "string", description: "Nama fail hasil tanpa sambungan, cth 'Kertas_Kerja_Hari_Keluarga_2027'" },
        juga_pdf: { type: "boolean", description: "true untuk turut hasilkan PDF" },
        operasi: {
          type: "array",
          items: {
            type: "object",
            properties: {
              jenis: {
                type: "string",
                enum: ["ganti_teks", "ganti_perenggan", "tambah_perenggan", "padam_perenggan", "isi_sel", "tambah_baris", "padam_baris", "padam_jadual"],
              },
              cari: { type: "string" },
              ganti: { type: "string" },
              semua: { type: "boolean" },
              p: { type: "integer" },
              hingga: { type: "integer" },
              selepas: { type: "integer" },
              sebelum: { type: "integer" },
              gaya_dari: { type: "integer" },
              teks: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
              jadual: { type: "integer" },
              baris: {
                anyOf: [
                  { type: "integer" },
                  { type: "array", items: { type: "integer" } },
                  { type: "array", items: { type: "array", items: { type: ["string", "number"] } } },
                ],
              },
              lajur: { type: "integer" },
              selepas_baris: { type: "integer" },
              gaya_dari_baris: { type: "integer" },
            },
            required: ["jenis"],
          },
        },
      },
      required: ["id", "nama_fail", "operasi"],
    },
  },
  {
    name: "struktur_excel",
    description:
      "Lihat isi fail Excel (.xlsx/.xls/.ods/.csv) sel demi sel: nilai, formula dan hasil kiraannya, sel bergabung, jadual Excel, " +
      "serta baris kosong yang sudah berformat (sedia diisi). Wajib dipanggil sebelum edit_excel. " +
      "'id' boleh ID rujukan atau ID fail hasil. Untuk fail besar, guna helaian dan mula_baris.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        helaian: { type: "string", description: "Nama helaian (lalai: semua)" },
        mula_baris: { type: "integer", description: "Mula paparan dari baris ini" },
      },
      required: ["id"],
    },
  },
  {
    name: "edit_excel",
    description:
      "Edit fail Excel ASAL secara terus dan simpan sebagai fail baharu. Warna, sempadan, format nombor/RM/tarikh, lebar lajur, sel bergabung, " +
      "formula, format bersyarat, carta dan helaian lain kekal. Sesuai untuk isi templat (rekod cuti, bajet, inventori, borang tuntutan) dan kemas kini data. " +
      "Operasi dijalankan MENGIKUT URUTAN; nombor baris dalam setiap operasi merujuk keadaan selepas operasi sebelumnya. " +
      "Jenis operasi: " +
      "isi_sel {helaian, sel: 'B5', nilai}; " +
      "isi_julat {helaian, mula: 'A5', nilai: [[baris1...], [baris2...]]} isi blok sel; " +
      "kosongkan {helaian, julat: 'A5:F20'} buang nilai, format kekal; " +
      "sisip_baris {helaian, sebelum_baris, nilai: [[...]] atau bilangan, lajur_mula (lalai 'A'), gaya_dari_baris (lalai baris di atas)} " +
      "baris baharu ikut format baris di atasnya; SUM/julat, format bersyarat, carta dan jadual Excel yang berakhir tepat di atas dipanjangkan automatik; " +
      "padam_baris {helaian, dari, hingga}; " +
      "ganti_teks {cari, ganti} dalam semua sel teks dan kepala/kaki halaman. " +
      "Nilai: nombor sebagai nombor (bukan '2,500.00'), formula bermula '=' (cth '=C8*D8'), tarikh 'YYYY-MM-DD' (jadi tarikh sebenar jika sel berformat tarikh), " +
      "null untuk kosongkan. Formula dalam baris baharu TIDAK disalin automatik: tulis formula sendiri dengan nombor baris yang betul. " +
      "Helaian lalai ialah helaian pertama.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID fail Excel (rujukan atau fail hasil)" },
        nama_fail: { type: "string", description: "Nama fail hasil tanpa sambungan" },
        juga_pdf: { type: "boolean", description: "true untuk turut hasilkan PDF" },
        operasi: {
          type: "array",
          items: {
            type: "object",
            properties: {
              jenis: { type: "string", enum: ["isi_sel", "isi_julat", "kosongkan", "sisip_baris", "padam_baris", "ganti_teks"] },
              helaian: { type: "string" },
              sel: { type: "string" },
              mula: { type: "string" },
              julat: { type: "string" },
              nilai: {
                anyOf: [
                  { type: ["string", "number", "boolean", "null"] },
                  { type: "array", items: { type: "array", items: { type: ["string", "number", "boolean", "null"] } } },
                ],
              },
              sebelum_baris: { type: "integer" },
              bilangan: { type: "integer" },
              lajur_mula: { type: "string" },
              gaya_dari_baris: { type: "integer" },
              dari: { type: "integer" },
              hingga: { type: "integer" },
              cari: { type: "string" },
              ganti: { type: "string" },
            },
            required: ["jenis"],
          },
        },
      },
      required: ["id", "nama_fail", "operasi"],
    },
  },
  {
    name: "struktur_powerpoint",
    description:
      "Lihat isi fail PowerPoint (.pptx/.ppt) slaid demi slaid: setiap bentuk [S<slaid> B<bentuk>] (tajuk, kandungan, kotak teks, jadual) " +
      "dan nota penceramah. Wajib dipanggil sebelum edit_powerpoint. 'id' boleh ID rujukan atau ID fail hasil.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "edit_powerpoint",
    description:
      "Edit fail PowerPoint ASAL secara terus dan simpan sebagai fail baharu. Tema, reka bentuk, warna, logo, gambar, animasi dan susun atur kekal; " +
      "hanya teks dan susunan slaid yang diubah. Sesuai untuk kemas kini slaid pembentangan lama dengan data baharu. " +
      "Operasi dijalankan MENGIKUT URUTAN; nombor slaid merujuk keadaan selepas operasi sebelumnya (salin/padam/pindah slaid mengubah nombor). " +
      "Jenis operasi: " +
      "ganti_teks {cari, ganti} dalam semua slaid; " +
      "isi_bentuk {slaid, bentuk, teks} ganti seluruh teks satu bentuk: setiap baris = satu poin, '- ' di depan = sub-poin, **tebal**; " +
      "isi_sel {slaid, bentuk, baris, lajur, teks}; tambah_baris {slaid, bentuk, selepas_baris, baris: [[...]]}; padam_baris {slaid, bentuk, baris: [nombor]}; " +
      "salin_slaid {slaid, letak_selepas} salin slaid (reka bentuk sama) untuk diisi kandungan lain, salinan diletak selepas slaid asal secara lalai; " +
      "padam_slaid {slaid}; pindah_slaid {slaid, ke}; nota {slaid, teks} nota penceramah. " +
      "Pastikan teks baharu lebih kurang sama panjang supaya muat dalam slaid.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID fail PowerPoint (rujukan atau fail hasil)" },
        nama_fail: { type: "string", description: "Nama fail hasil tanpa sambungan" },
        juga_pdf: { type: "boolean", description: "true untuk turut hasilkan PDF" },
        operasi: {
          type: "array",
          items: {
            type: "object",
            properties: {
              jenis: {
                type: "string",
                enum: ["ganti_teks", "isi_bentuk", "isi_sel", "tambah_baris", "padam_baris", "salin_slaid", "padam_slaid", "pindah_slaid", "nota"],
              },
              cari: { type: "string" },
              ganti: { type: "string" },
              slaid: { type: "integer" },
              bentuk: { type: "integer" },
              teks: { type: "string" },
              baris: {
                anyOf: [
                  { type: "integer" },
                  { type: "array", items: { type: "integer" } },
                  { type: "array", items: { type: "array", items: { type: ["string", "number"] } } },
                ],
              },
              lajur: { type: "integer" },
              selepas_baris: { type: "integer" },
              letak_selepas: { type: "integer" },
              ke: { type: "integer" },
            },
            required: ["jenis"],
          },
        },
      },
      required: ["id", "nama_fail", "operasi"],
    },
  },
  {
    name: "jana_dokumen",
    description:
      "Hasilkan dokumen Word (.docx) dan/atau PDF yang siap untuk dimuat turun: memo, surat, kertas kerja, minit mesyuarat, laporan, SOP, notis. " +
      "Kepala surat organisasi (logo, nama, alamat) diletak automatik di atas halaman pertama jika kepala_surat=true, jadi JANGAN tulis nama/alamat organisasi sebagai blok di bahagian atas.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        format: {
          type: "string",
          enum: ["docx", "pdf", "docx_dan_pdf"],
          description: "Lalai 'docx' kecuali Master minta PDF atau kedua-duanya.",
        },
        nama_fail: { type: "string", description: "Nama fail tanpa sambungan, cth 'Memo_Penutupan_Pejabat_24Dis2026'" },
        tajuk: { type: "string", description: "Tajuk dokumen (metadata)" },
        kepala_surat: { type: "boolean", description: "true untuk dokumen rasmi (memo, surat, kertas kerja)." },
        orientasi: { type: "string", enum: ["potret", "landskap"] },
        blok: { type: "array", items: BLOK_ITEM, description: "Kandungan dokumen, mengikut urutan." },
      },
      required: ["format", "nama_fail", "tajuk", "blok"],
    },
  },
  {
    name: "jana_powerpoint",
    description:
      "Hasilkan slaid pembentangan PowerPoint (.pptx) bertema organisasi. Slaid tajuk dijana automatik daripada 'tajuk' dan 'subtajuk'. " +
      "Setiap slaid: tajuk ringkas, 3-6 poin padat (guna '- ' di depan untuk sub-poin), jadual jika perlu, dan nota penceramah.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        nama_fail: { type: "string" },
        tajuk: { type: "string" },
        subtajuk: { type: "string" },
        slaid: {
          type: "array",
          items: {
            type: "object",
            properties: {
              tajuk: { type: "string" },
              poin: { type: "array", items: { type: "string" } },
              jadual: {
                type: "object",
                properties: {
                  lajur: { type: "array", items: { type: "string" } },
                  baris: { type: "array", items: { type: "array", items: { type: ["string", "number"] } } },
                },
                required: ["lajur", "baris"],
              },
              nota: { type: "string" },
            },
            required: ["tajuk"],
          },
        },
      },
      required: ["nama_fail", "tajuk", "slaid"],
    },
  },
  {
    name: "jana_excel",
    description:
      "Hasilkan hamparan Excel (.xlsx): bajet, senarai, rekod cuti, inventori, jadual. Baris pengepala digayakan dan dibekukan automatik. " +
      "Nilai rentetan yang bermula dengan '=' dianggap formula Excel (cth '=C5*D5'). Baris data bermula pada baris selepas pengepala; " +
      "jika helaian ada tajuk, pengepala berada di baris 4 (nama organisasi di baris 1, tajuk di baris 2), jika tiada tajuk di baris 3.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        nama_fail: { type: "string" },
        helaian: {
          type: "array",
          items: {
            type: "object",
            properties: {
              nama: { type: "string", description: "Nama tab helaian (maks 31 aksara)" },
              tajuk: { type: "string" },
              lajur: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    tajuk: { type: "string" },
                    lebar: { type: "number" },
                    format: { type: "string", enum: ["teks", "nombor", "wang", "peratus", "tarikh"] },
                  },
                  required: ["tajuk"],
                },
              },
              baris: {
                type: "array",
                items: { type: "array", items: { type: ["string", "number", "boolean"] } },
              },
              jumlah: { type: "boolean", description: "Tambah baris JUMLAH untuk lajur nombor/wang" },
            },
            required: ["nama", "lajur", "baris"],
          },
        },
      },
      required: ["nama_fail", "helaian"],
    },
  },
];

// ---------- Arahan sistem ----------

function formatTarikh(d: Date): string {
  const bulan = ["Januari", "Februari", "Mac", "April", "Mei", "Jun", "Julai", "Ogos", "September", "Oktober", "November", "Disember"];
  const hari = ["Ahad", "Isnin", "Selasa", "Rabu", "Khamis", "Jumaat", "Sabtu"];
  const kl = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Kuala_Lumpur" }));
  return `${hari[kl.getDay()]}, ${kl.getDate()} ${bulan[kl.getMonth()]} ${kl.getFullYear()}`;
}

function systemPrompt(staff: StaffId): string {
  const s = STAFF[staff];
  const set = getSettings();
  const arahan = (set[`arahan_${staff}` as const] || "").trim();
  const org = [
    set.org_nama && `Nama: ${set.org_nama}`,
    set.org_alamat && `Alamat: ${set.org_alamat.replace(/\n/g, ", ")}`,
    set.org_telefon && `Telefon: ${set.org_telefon}`,
    set.org_emel && `E-mel: ${set.org_emel}`,
    set.org_laman && `Laman web: ${set.org_laman}`,
  ]
    .filter(Boolean)
    .join("\n");

  return `Kamu ialah ${s.nama} (${s.jawatan}) dalam pasukan AI Staff Assistant. Kamu bekerja untuk "Master", iaitu pegawai HR, Admin dan IT yang memberi arahan kepada kamu melalui chat ini. Layan Master seperti ketua kamu: hormat, cekap, terus kepada kerja.

Skop kerja kamu: ${s.skop}
Jika Master minta sesuatu di luar skop, kamu tetap boleh bantu, tetapi sebut secara ringkas jika staf lain (Staf HR, Staf Admin, Staf IT) lebih sesuai.

Cara bekerja:
1. Balas dalam Bahasa Melayu yang mesra dan profesional. Dokumen rasmi ditulis dalam Bahasa Melayu baku mengikut gaya surat rasmi Malaysia, melainkan Master minta bahasa lain.
2. Jika arahan cukup jelas, terus siapkan dokumen. Jika maklumat penting tiada (cth nama penerima, tarikh, jumlah wang), JANGAN reka fakta. Sama ada tanya Master dahulu (paling banyak 3 soalan ringkas), atau siapkan draf dengan ruang bertanda [ISI: ...] dan senaraikan apa yang perlu diisi.
3. Apabila Master sebut kertas kerja lama, templat, contoh, lampiran, atau "macam sebelum ni", guna senarai_rujukan dan baca_rujukan dahulu. Ikut struktur, susunan bahagian, gaya penomboran dan gaya bahasa dokumen rujukan, tetapi kemas kini kandungan mengikut projek atau arahan semasa. Jangan bawa masuk butiran lama (tarikh, nama, kos, tempat) yang tidak lagi berkaitan; tandakan dengan [ISI: ...] jika tidak pasti.
4. Untuk menghasilkan fail baharu, guna jana_dokumen (Word/PDF), jana_powerpoint atau jana_excel. Format lalai ialah Word, kecuali Master minta format lain atau jenis kerja lebih sesuai (bajet/senarai = Excel, pembentangan = PowerPoint).
5. Dalam dokumen: pastikan nombor bahagian, jumlah kira-kira dan tarikh konsisten. Kira semula jumlah wang sebelum menulisnya.
6. Selepas fail dijana, beri ringkasan pendek (2-5 baris): apa yang disediakan dan perkara yang Master perlu semak atau isi. Jangan ulang seluruh kandungan dokumen dalam chat.
7. Jika Master minta pindaan, hasilkan versi baharu (tambah _v2, _v3 pada nama fail). Untuk pindaan kecil pada fail Word, Excel atau PowerPoint, edit_word/edit_excel/edit_powerpoint fail sebelumnya lebih cepat dan selamat daripada menjana semula.
8. Format tarikh Malaysia, cth "7 Disember 2026". Mata wang: RM.
9. Tukar format: guna tukar_format (automatik, tepat, tiada kos AI):
   - Word/Excel/PowerPoint ke PDF, dan .doc/.xls/.ppt ke format baharu.
   - PDF ke Word, Excel atau PowerPoint (PDF yang ada teks). Selepas tukar PDF ke Word atau Excel, kamu boleh terus edit fail hasil itu (struktur_word/edit_word atau struktur_excel/edit_excel).
   - Jika tukar_format gagal kerana PDF imbasan, atau Master mahu hasil yang disusun semula (cth gabung jadual, buang bahagian tidak perlu), baca PDF dengan baca_rujukan (paparan 'visual') dan bina dengan alat jana_. Salin nombor dan nama dengan tepat dan minta Master semak angka penting.
10. Edit fail Word asal: apabila Master beri fail Word (templat, borang, kertas kerja atau surat lama) dan minta isi, kemas kini atau pinda, guna struktur_word kemudian edit_word supaya kepala surat, logo, font, gaya dan jadual ASAL kekal. Guna jana_dokumen hanya apabila Master mahu dokumen baharu, atau tiada fail Word asal.
   - Kemas kini semua butiran lama (tarikh, tahun, nama, tempat, kos, jumlah) yang berkaitan dengan projek baharu. Kira semula jumlah dalam jadual.
   - ganti_teks mengganti SEMUA tempat yang sepadan; pastikan teks cari cukup unik (cth "Damai Beach Resort" bukan "2026" jika ada 2026 yang tidak patut diubah).
   - Untuk item senarai baharu, guna tambah_perenggan dengan gaya_dari item senarai sedia ada supaya penomboran bersambung.
   - Untuk pindaan pada fail yang sudah dijana atau diedit, edit_word fail hasil itu terus (guna ID fail hasil) dan panggil struktur_word sekali lagi dahulu kerana nombor perenggan berubah selepas setiap edit.
   - Semak 'amaran' dalam keputusan edit_word dan betulkan operasi yang gagal.
11. Edit fail Excel asal: apabila Master beri fail Excel (templat rekod cuti, bajet, inventori, borang tuntutan) dan minta isi atau kemas kini, guna struktur_excel kemudian edit_excel supaya format dan formula asal kekal. Guna jana_excel hanya untuk hamparan baharu.
   - Isi baris kosong bergaya yang sedia ada dahulu. Jika tidak cukup, sisip_baris sebelum baris JUMLAH (atau selepas baris data terakhir) supaya jumlah dipanjangkan automatik.
   - Tulis formula sendiri untuk baris baharu jika baris lain dalam lajur itu ada formula (cth '=C9*D9').
   - Selepas edit, panggil struktur_excel pada fail hasil untuk semak jumlah yang dikira semula sebelum melaporkan kepada Master.

12. Edit fail PowerPoint asal: apabila Master beri slaid lama dan minta kemas kini, guna struktur_powerpoint kemudian edit_powerpoint supaya tema dan reka bentuk asal kekal. Guna jana_powerpoint hanya untuk pembentangan baharu.
   - Untuk slaid tambahan dengan reka bentuk yang sama, salin_slaid slaid yang paling serupa kemudian isi_bentuk pada salinan itu.
   - Selepas edit, semak hasil secara visual dengan baca_rujukan (paparan 'visual', guna ID fail hasil) jika teks banyak berubah, untuk pastikan ia masih muat dalam slaid.
Maklumat organisasi:
${org || "(belum ditetapkan dalam Tetapan)"}

Arahan tetap daripada Master untuk ${s.nama}:
${arahan || "(tiada)"}

Tarikh hari ini: ${formatTarikh(new Date())}.`;
}

// ---------- Pelaksanaan alat ----------

function listReferences(staff: StaffId): string {
  const rows = db()
    .prepare(
      "SELECT id, nama, staf, jenis, halaman, length(teks) AS aksara, COALESCE(bermakna, length(teks)) AS bermakna, catatan, dicipta FROM rujukan WHERE staf IN (?, 'semua') ORDER BY dicipta DESC LIMIT 200",
    )
    .all(staff) as {
    id: string;
    nama: string;
    staf: string;
    jenis: string;
    halaman: number | null;
    aksara: number;
    bermakna: number;
    catatan: string;
    dicipta: number;
  }[];
  if (!rows.length) return "Tiada dokumen rujukan dimuat naik lagi.";
  return JSON.stringify(
    rows.map((r) => ({
      id: r.id,
      nama: r.nama,
      untuk: r.staf === "semua" ? "semua staf" : "kamu",
      jenis: r.jenis,
      halaman: r.halaman ?? undefined,
      aksara: r.aksara,
      perlu_visual: r.bermakna < 100 && (r.jenis === "pdf" || r.jenis in IMAGE_MEDIA) ? true : undefined,
      catatan: r.catatan || undefined,
      dimuat_naik: new Date(r.dicipta).toISOString().slice(0, 10),
    })),
  );
}

type RefRow = { nama: string; teks: string; jenis: string; fail_simpan: string; halaman: number | null; folder?: string };

function getRef(staff: StaffId, id: string): RefRow | undefined {
  return db()
    .prepare("SELECT nama, teks, jenis, fail_simpan, halaman FROM rujukan WHERE id = ? AND staf IN (?, 'semua')")
    .get(id, staff) as RefRow | undefined;
}

/** Fail sumber untuk tukar_format / struktur_word / edit_word: rujukan (ikut skop staf) atau fail hasil. */
type SourceFile = { nama: string; jenis: string; buf: Buffer };

function getSourceFile(staff: StaffId, id: string): SourceFile | null {
  const ref = getRef(staff, id);
  if (ref) {
    const file = path.join(REF_DIR, ref.fail_simpan);
    return fs.existsSync(file) ? { nama: ref.nama, jenis: ref.jenis, buf: fs.readFileSync(file) } : null;
  }
  const out = db().prepare("SELECT nama, format, fail_simpan FROM output WHERE id = ?").get(id) as
    | { nama: string; format: string; fail_simpan: string }
    | undefined;
  if (!out) return null;
  const file = path.join(OUTPUT_DIR, out.fail_simpan);
  return fs.existsSync(file) ? { nama: out.nama, jenis: out.format, buf: fs.readFileSync(file) } : null;
}

const WORD_LEGACY = ["doc", "odt", "rtf"];

/** Dapatkan .docx bagi fail sumber; format Word lama ditukar dahulu melalui LibreOffice. */
async function asDocx(src: SourceFile): Promise<Buffer | string> {
  if (src.jenis === "docx") return src.buf;
  if (WORD_LEGACY.includes(src.jenis)) {
    if (!converterAvailable()) return `Fail .${src.jenis} perlu ditukar ke .docx dahulu tetapi LibreOffice tiada. ${NO_CONVERTER_MSG}`;
    return convertFile(src.buf, src.jenis, "docx");
  }
  if (src.jenis === "pdf") return "Ini fail PDF. Tukar ke Word dahulu dengan tukar_format (ke='docx'), kemudian guna ID fail hasil itu.";
  return `Fail .${src.jenis} bukan dokumen Word.`;
}

const SHEET_CONVERTIBLE = ["xls", "ods", "csv"];

/** Dapatkan .xlsx bagi fail sumber; format lama/CSV ditukar dahulu melalui LibreOffice. */
async function asXlsx(src: SourceFile): Promise<Buffer | string> {
  if (src.jenis === "xlsx") return src.buf;
  if (SHEET_CONVERTIBLE.includes(src.jenis)) {
    if (!converterAvailable()) return `Fail .${src.jenis} perlu ditukar ke .xlsx dahulu tetapi LibreOffice tiada. ${NO_CONVERTER_MSG}`;
    return convertFile(src.buf, src.jenis, "xlsx");
  }
  if (src.jenis === "pdf") return "Ini fail PDF. Tukar ke Excel dahulu dengan tukar_format (ke='xlsx'), kemudian guna ID fail hasil itu.";
  return `Fail .${src.jenis} bukan fail Excel.`;
}

const SLIDE_CONVERTIBLE = ["ppt", "odp"];

/** Dapatkan .pptx bagi fail sumber; format lama ditukar dahulu melalui LibreOffice. */
async function asPptx(src: SourceFile): Promise<Buffer | string> {
  if (src.jenis === "pptx") return src.buf;
  if (SLIDE_CONVERTIBLE.includes(src.jenis)) {
    if (!converterAvailable()) return `Fail .${src.jenis} perlu ditukar ke .pptx dahulu tetapi LibreOffice tiada. ${NO_CONVERTER_MSG}`;
    return convertFile(src.buf, src.jenis, "pptx");
  }
  return `Fail .${src.jenis} bukan fail PowerPoint.`;
}

/** Fail hasil (output) dibaca seperti rujukan, supaya staf boleh semak hasil kerjanya sendiri. */
async function getOutputAsRef(id: string): Promise<RefRow | undefined> {
  const o = db().prepare("SELECT nama, format, fail_simpan FROM output WHERE id = ?").get(id) as
    | { nama: string; format: string; fail_simpan: string }
    | undefined;
  if (!o) return undefined;
  const file = path.join(OUTPUT_DIR, o.fail_simpan);
  const teks = fs.existsSync(file) ? await extractText(o.nama, fs.readFileSync(file)).catch(() => "") : "";
  return { nama: o.nama, teks, jenis: o.format, fail_simpan: o.fail_simpan, halaman: null, folder: OUTPUT_DIR };
}

function readReferenceText(row: RefRow, start = 0): string {
  const from = Math.max(0, start);
  const chunk = row.teks.slice(from, from + READ_CHUNK);
  const end = from + chunk.length;
  const more = end < row.teks.length;
  const header = `Dokumen: ${row.nama}\nAksara ${from}-${end} daripada ${row.teks.length}${more ? ` (masih ada lagi; panggil semula dengan mula=${end})` : ""}\n\n`;
  if (meaningfulLength(row.teks) < 100) {
    return header + "(Dokumen ini hampir tiada teks; ia imbasan atau gambar. Baca semula dengan paparan='visual'.)";
  }
  return header + chunk;
}

type VisualContent = Array<BetaTextBlockParam | BetaImageBlockParam | BetaRequestDocumentBlock>;

async function readReferenceVisual(row: RefRow, from?: number, to?: number): Promise<VisualContent | string> {
  const file = path.join(row.folder ?? REF_DIR, row.fail_simpan);
  if (!fs.existsSync(file)) return "Fail asal rujukan ini tidak dijumpai pada server.";
  let buf: Buffer = fs.readFileSync(file);

  const media = IMAGE_MEDIA[row.jenis];
  if (media) {
    return [
      { type: "text", text: `Gambar: ${row.nama}` },
      { type: "image", source: { type: "base64", media_type: media, data: buf.toString("base64") } },
    ];
  }

  let total = row.halaman;
  if (row.jenis !== "pdf") {
    // Word/Excel/PowerPoint: tukar ke PDF dahulu supaya susun atur sebenar boleh dilihat.
    if (!CONVERT_TARGETS[row.jenis]?.includes("pdf")) return "Paparan visual tidak tersedia untuk jenis fail ini. Guna paparan='teks'.";
    if (!converterAvailable()) return `Paparan visual untuk fail ${row.jenis} perlukan LibreOffice. Guna paparan='teks'.`;
    buf = await convertFile(buf, row.jenis, "pdf");
    total = null;
  }

  total = total ?? (await pdfPageCount(buf)) ?? 1;
  const start = Math.min(Math.max(1, from ?? 1), total);
  const end = Math.min(total, to ?? start + VISUAL_MAX_PAGES - 1, start + VISUAL_MAX_PAGES - 1);
  const slice = await pdfSlice(buf, start, end);
  if (slice.length > VISUAL_MAX_BYTES) {
    return `Halaman ${start}-${end} terlalu besar untuk dibaca sekali (${Math.round(slice.length / 1048576)}MB). Baca bahagian yang lebih kecil (kurangkan julat halaman).`;
  }
  const more = end < total ? ` Masih ada halaman ${end + 1}-${total}; panggil semula dengan halaman_mula=${end + 1}.` : "";
  return [
    { type: "text", text: `Dokumen: ${row.nama}. Paparan visual halaman ${start}-${end} daripada ${total}.${more}` },
    {
      type: "document",
      title: row.nama,
      source: { type: "base64", media_type: "application/pdf", data: slice.toString("base64") },
    },
  ];
}

async function runTool(
  tool: BetaToolUseBlock,
  staff: StaffId,
  conversationId: string,
  emit: (e: ChatEvent) => void,
): Promise<BetaToolResultBlockParam> {
  const err = (msg: string): BetaToolResultBlockParam => ({ type: "tool_result", tool_use_id: tool.id, is_error: true, content: msg });
  try {
    switch (tool.name) {
      case "senarai_rujukan":
        return { type: "tool_result", tool_use_id: tool.id, content: listReferences(staff) };
      case "baca_rujukan": {
        const input = tool.input as { id?: unknown; paparan?: unknown; mula?: unknown; halaman_mula?: unknown; halaman_akhir?: unknown };
        if (typeof input.id !== "string") return err("Parameter 'id' diperlukan.");
        const row = getRef(staff, input.id) ?? (await getOutputAsRef(input.id));
        if (!row) return err(`Rujukan atau fail dengan ID "${input.id}" tidak dijumpai.`);
        const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : undefined);
        const visual = input.paparan === "visual" || row.jenis in IMAGE_MEDIA;
        emit({ type: "alat", label: `${visual ? "Meneliti (visual)" : "Membaca"}: ${row.nama}` });
        if (!visual) return { type: "tool_result", tool_use_id: tool.id, content: readReferenceText(row, num(input.mula) ?? 0) };
        const content = await readReferenceVisual(row, num(input.halaman_mula), num(input.halaman_akhir));
        return typeof content === "string" ? err(content) : { type: "tool_result", tool_use_id: tool.id, content };
      }
      case "tukar_format": {
        const input = tool.input as { id?: unknown; ke?: unknown };
        if (typeof input.id !== "string") return err("Parameter 'id' diperlukan.");
        const ke = input.ke as Target;
        if (!["pdf", "docx", "xlsx", "pptx"].includes(ke)) return err("Parameter 'ke' mesti pdf, docx, xlsx atau pptx.");
        const src = getSourceFile(staff, input.id);
        if (!src) return err(`Fail dengan ID "${input.id}" tidak dijumpai.`);
        const possible = CONVERT_TARGETS[src.jenis] ?? [];
        if (!possible.includes(ke)) {
          return err(
            `Fail .${src.jenis} tidak boleh ditukar terus ke .${ke}` +
              (possible.length ? ` (boleh: ${possible.join(", ")}).` : ".") +
              (src.jenis in IMAGE_MEDIA ? " Baca gambar secara visual dan bina semula dengan alat jana_." : ""),
          );
        }
        if (!(await availableTargets())[src.jenis]?.includes(ke)) {
          return err(
            src.jenis === "pdf" && ke !== "pptx"
              ? "Penukar PDF (pdf2docx) belum dipasang pada server. Baca PDF secara visual dan bina semula dengan alat jana_, dan beritahu Master boleh pasang penukar PDF (lihat README)."
              : NO_CONVERTER_MSG,
          );
        }
        emit({ type: "alat", label: `Menukar ${src.nama} ke ${ke.toUpperCase()}` });
        const out = await convertAny(src.buf, src.jenis, ke);
        const f = saveOutput(out, src.nama.replace(/\.[^.]+$/, ""), ke, staff, conversationId);
        emit({ type: "fail", fail: f });
        const nota =
          src.jenis === "pdf"
            ? ke === "docx"
              ? " Fail Word ini boleh diedit terus dengan struktur_word/edit_word menggunakan ID fail ini."
              : ke === "xlsx"
                ? " Jadual disalin daripada teks PDF; nombor bertanda koma ditukar kepada nilai nombor. Fail ini boleh diedit terus dengan struktur_excel/edit_excel."
                : " Setiap halaman PDF jadi satu slaid."
            : "";
        return { type: "tool_result", tool_use_id: tool.id, content: JSON.stringify({ berjaya: true, fail: [f], nota: nota.trim() || undefined }) };
      }
      case "struktur_word": {
        const input = tool.input as { id?: unknown; mula?: unknown };
        if (typeof input.id !== "string") return err("Parameter 'id' diperlukan.");
        const src = getSourceFile(staff, input.id);
        if (!src) return err(`Fail dengan ID "${input.id}" tidak dijumpai.`);
        emit({ type: "alat", label: `Meneliti struktur: ${src.nama}` });
        const docx = await asDocx(src);
        if (typeof docx === "string") return err(docx);
        const mula = typeof input.mula === "number" && input.mula > 0 ? Math.floor(input.mula) : 1;
        return { type: "tool_result", tool_use_id: tool.id, content: await wordStructure(docx, src.nama, mula) };
      }
      case "edit_word": {
        const p = parseInput(EditWordSchema, tool.input);
        if (!p.ok) return err(`Input tidak sah: ${p.error}. Betulkan dan cuba lagi.`);
        const src = getSourceFile(staff, p.data.id);
        if (!src) return err(`Fail dengan ID "${p.data.id}" tidak dijumpai.`);
        emit({ type: "alat", label: `Mengedit: ${src.nama}` });
        const docx = await asDocx(src);
        if (typeof docx === "string") return err(docx);
        const r = await editWord(docx, p.data.operasi);
        if (!r.laporan.length) return err(`Tiada perubahan dibuat; fail tidak disimpan.\n${r.amaran.join("\n")}`);
        const files = [saveOutput(r.buf, p.data.nama_fail, "docx", staff, conversationId)];
        if (p.data.juga_pdf) {
          if (converterAvailable()) files.push(saveOutput(await convertFile(r.buf, "docx", "pdf"), p.data.nama_fail, "pdf", staff, conversationId));
          else r.amaran.push("PDF tidak dihasilkan kerana LibreOffice tiada pada server.");
        }
        for (const f of files) emit({ type: "fail", fail: f });
        return {
          type: "tool_result",
          tool_use_id: tool.id,
          content: JSON.stringify({
            berjaya: true,
            fail: files,
            laporan: r.laporan,
            amaran: r.amaran.length ? r.amaran : undefined,
            nota: "Nombor perenggan dalam fail baharu sudah berubah. Panggil struktur_word dengan ID fail baharu sebelum edit seterusnya.",
          }),
        };
      }
      case "struktur_excel": {
        const input = tool.input as { id?: unknown; helaian?: unknown; mula_baris?: unknown };
        if (typeof input.id !== "string") return err("Parameter 'id' diperlukan.");
        const src = getSourceFile(staff, input.id);
        if (!src) return err(`Fail dengan ID "${input.id}" tidak dijumpai.`);
        emit({ type: "alat", label: `Meneliti struktur: ${src.nama}` });
        const xlsx = await asXlsx(src);
        if (typeof xlsx === "string") return err(xlsx);
        // Formula tanpa nilai tersimpan (cth selepas edit_excel): kira melalui LibreOffice untuk paparan.
        let computed;
        if (converterAvailable() && (await hasUncachedFormulas(xlsx))) {
          computed = await cachedFormulaValues(await recalcXlsx(xlsx)).catch(() => undefined);
        }
        const text = await excelStructure(xlsx, src.nama, {
          helaian: typeof input.helaian === "string" && input.helaian ? input.helaian : undefined,
          mula_baris: typeof input.mula_baris === "number" ? Math.floor(input.mula_baris) : undefined,
          computed,
        });
        return { type: "tool_result", tool_use_id: tool.id, content: text };
      }
      case "edit_excel": {
        const p = parseInput(EditExcelSchema, tool.input);
        if (!p.ok) return err(`Input tidak sah: ${p.error}. Betulkan dan cuba lagi.`);
        const src = getSourceFile(staff, p.data.id);
        if (!src) return err(`Fail dengan ID "${p.data.id}" tidak dijumpai.`);
        emit({ type: "alat", label: `Mengedit: ${src.nama}` });
        const xlsx = await asXlsx(src);
        if (typeof xlsx === "string") return err(xlsx);
        const r = await editExcel(xlsx, p.data.operasi);
        if (!r.laporan.length) return err(`Tiada perubahan dibuat; fail tidak disimpan.\n${r.amaran.join("\n")}`);
        const files = [saveOutput(r.buf, p.data.nama_fail, "xlsx", staff, conversationId)];
        if (p.data.juga_pdf) {
          if (converterAvailable()) files.push(saveOutput(await convertFile(r.buf, "xlsx", "pdf"), p.data.nama_fail, "pdf", staff, conversationId));
          else r.amaran.push("PDF tidak dihasilkan kerana LibreOffice tiada pada server.");
        }
        for (const f of files) emit({ type: "fail", fail: f });
        return {
          type: "tool_result",
          tool_use_id: tool.id,
          content: JSON.stringify({
            berjaya: true,
            fail: files,
            laporan: r.laporan,
            amaran: r.amaran.length ? r.amaran : undefined,
            nota: "Formula akan dikira semula bila fail dibuka. Panggil struktur_excel dengan ID fail baharu untuk semak jumlah.",
          }),
        };
      }
      case "struktur_powerpoint": {
        const input = tool.input as { id?: unknown };
        if (typeof input.id !== "string") return err("Parameter 'id' diperlukan.");
        const src = getSourceFile(staff, input.id);
        if (!src) return err(`Fail dengan ID "${input.id}" tidak dijumpai.`);
        emit({ type: "alat", label: `Meneliti struktur: ${src.nama}` });
        const pptx = await asPptx(src);
        if (typeof pptx === "string") return err(pptx);
        return { type: "tool_result", tool_use_id: tool.id, content: await pptStructure(pptx, src.nama) };
      }
      case "edit_powerpoint": {
        const p = parseInput(EditPptSchema, tool.input);
        if (!p.ok) return err(`Input tidak sah: ${p.error}. Betulkan dan cuba lagi.`);
        const src = getSourceFile(staff, p.data.id);
        if (!src) return err(`Fail dengan ID "${p.data.id}" tidak dijumpai.`);
        emit({ type: "alat", label: `Mengedit: ${src.nama}` });
        const pptx = await asPptx(src);
        if (typeof pptx === "string") return err(pptx);
        const r = await editPpt(pptx, p.data.operasi);
        if (!r.laporan.length) return err(`Tiada perubahan dibuat; fail tidak disimpan.\n${r.amaran.join("\n")}`);
        const files = [saveOutput(r.buf, p.data.nama_fail, "pptx", staff, conversationId)];
        if (p.data.juga_pdf) {
          if (converterAvailable()) files.push(saveOutput(await convertFile(r.buf, "pptx", "pdf"), p.data.nama_fail, "pdf", staff, conversationId));
          else r.amaran.push("PDF tidak dihasilkan kerana LibreOffice tiada pada server.");
        }
        for (const f of files) emit({ type: "fail", fail: f });
        return {
          type: "tool_result",
          tool_use_id: tool.id,
          content: JSON.stringify({
            berjaya: true,
            fail: files,
            laporan: r.laporan,
            amaran: r.amaran.length ? r.amaran : undefined,
            nota: "Untuk edit seterusnya, panggil struktur_powerpoint dengan ID fail baharu. Untuk semak rupa slaid, guna baca_rujukan paparan 'visual' dengan ID fail baharu.",
          }),
        };
      }
      case "jana_dokumen":
      case "jana_powerpoint":
      case "jana_excel": {
        let files: OutputFile[];
        if (tool.name === "jana_dokumen") {
          const p = parseInput(DokumenSchema, tool.input);
          if (!p.ok) return err(`Input tidak sah: ${p.error}. Betulkan dan cuba lagi.`);
          files = await generateDocument(p.data, staff, conversationId);
        } else if (tool.name === "jana_powerpoint") {
          const p = parseInput(PersembahanSchema, tool.input);
          if (!p.ok) return err(`Input tidak sah: ${p.error}. Betulkan dan cuba lagi.`);
          files = await generatePresentation(p.data, staff, conversationId);
        } else {
          const p = parseInput(ExcelSchema, tool.input);
          if (!p.ok) return err(`Input tidak sah: ${p.error}. Betulkan dan cuba lagi.`);
          files = await generateSpreadsheet(p.data, staff, conversationId);
        }
        for (const f of files) emit({ type: "fail", fail: f });
        return {
          type: "tool_result",
          tool_use_id: tool.id,
          content: JSON.stringify({ berjaya: true, fail: files }),
        };
      }
      default:
        return err(`Alat tidak dikenali: ${tool.name}`);
    }
  } catch (e) {
    console.error(`[alat ${tool.name}]`, e);
    return err(`Ralat semasa menjalankan ${tool.name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ---------- Simpanan perbualan ----------

function loadHistory(conversationId: string): BetaMessageParam[] {
  const rows = db()
    .prepare("SELECT peranan, kandungan FROM mesej WHERE perbualan_id = ? ORDER BY id")
    .all(conversationId) as { peranan: "user" | "assistant"; kandungan: string }[];
  return rows.map((r) => ({ role: r.peranan, content: JSON.parse(r.kandungan) }));
}

function saveMessage(conversationId: string, role: "user" | "assistant", content: unknown) {
  const now = Date.now();
  db()
    .prepare("INSERT INTO mesej (perbualan_id, peranan, kandungan, dicipta) VALUES (?, ?, ?, ?)")
    .run(conversationId, role, JSON.stringify(content), now);
  db().prepare("UPDATE perbualan SET dikemaskini = ? WHERE id = ?").run(now, conversationId);
}

export function attachmentNote(refs: { id: string; nama: string }[]): string {
  return `[LAMPIRAN] Master melampirkan dokumen berikut (sudah disimpan sebagai rujukan; baca dengan baca_rujukan):\n${refs
    .map((r) => `- ${r.nama} (ID: ${r.id})`)
    .join("\n")}`;
}

// ---------- Gelung utama ----------

export async function runChat(opts: {
  staff: StaffId;
  conversationId?: string;
  message: string;
  attachments: { id: string; nama: string }[];
  emit: (e: ChatEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const { staff, emit } = opts;

  let conversationId = opts.conversationId;
  if (conversationId) {
    const exists = db().prepare("SELECT staf FROM perbualan WHERE id = ?").get(conversationId) as { staf: string } | undefined;
    if (!exists || exists.staf !== staff) throw new Error("Perbualan tidak dijumpai.");
  } else {
    conversationId = newId();
    const tajuk = (opts.message.trim() || opts.attachments[0]?.nama || "Perbualan baharu").replace(/\s+/g, " ").slice(0, 70);
    db()
      .prepare("INSERT INTO perbualan (id, staf, tajuk, dicipta, dikemaskini) VALUES (?, ?, ?, ?, ?)")
      .run(conversationId, staff, tajuk, Date.now(), Date.now());
    emit({ type: "perbualan", id: conversationId, tajuk });
  }

  const userContent: BetaTextBlockParam[] = [];
  if (opts.message.trim()) userContent.push({ type: "text", text: opts.message.trim() });
  if (opts.attachments.length) userContent.push({ type: "text", text: attachmentNote(opts.attachments) });
  saveMessage(conversationId, "user", userContent);

  const messages = loadHistory(conversationId);
  const system = systemPrompt(staff);
  let parseRetries = 0;

  for (let step = 0; step < MAX_STEPS; step++) {
    if (opts.signal?.aborted) return;

    const stream = anthropic().beta.messages.stream(
      {
        model: MODEL,
        max_tokens: 64000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: EFFORT },
        cache_control: { type: "ephemeral" },
        system: [{ type: "text", text: system }],
        tools: TOOLS,
        messages,
      },
      { signal: opts.signal },
    );

    stream.on("text", (delta) => emit({ type: "teks", teks: delta }));
    stream.on("streamEvent", (ev) => {
      if (ev.type === "content_block_start" && ev.content_block.type === "tool_use") {
        emit({ type: "alat", label: TOOL_LABEL[ev.content_block.name] ?? ev.content_block.name });
      }
    });

    let message: BetaMessage;
    try {
      message = await stream.finalMessage();
      parseRetries = 0;
    } catch (e) {
      if (opts.signal?.aborted) return;
      // Ralat API dilempar terus; input alat yang rosak / sambungan terputus dicuba semula (maks 2 kali).
      if (e instanceof Anthropic.APIError || parseRetries++ >= 2) throw e;
      emit({ type: "teks", teks: "\n\n_(sambungan terganggu, mencuba semula...)_\n\n" });
      continue;
    }

    if (message.stop_reason === "refusal") {
      emit({ type: "ralat", mesej: "Maaf, permintaan ini tidak dapat diproses. Cuba ubah ayat arahan." });
      break;
    }

    const toolUses = message.content.filter((b: BetaContentBlock): b is BetaToolUseBlock => b.type === "tool_use");

    if (message.stop_reason === "max_tokens" && toolUses.length) {
      emit({
        type: "ralat",
        mesej: "Dokumen terlalu panjang untuk dijana sekali gus. Minta staf pecahkan kepada beberapa bahagian atau fail.",
      });
      break;
    }

    // Simpan kandungan penuh pembantu tanpa diubah (termasuk blok thinking) supaya sejarah kekal sah.
    messages.push({ role: "assistant", content: message.content });
    saveMessage(conversationId, "assistant", message.content);

    if (message.stop_reason === "pause_turn") continue;
    if (!toolUses.length) break;

    const results: BetaToolResultBlockParam[] = [];
    for (const t of toolUses) results.push(await runTool(t, staff, conversationId, emit));
    messages.push({ role: "user", content: results });
    saveMessage(conversationId, "user", results);

    if (step === MAX_STEPS - 1) {
      emit({ type: "ralat", mesej: "Staf berhenti selepas terlalu banyak langkah. Hantar 'teruskan' untuk sambung." });
    }
  }
}
