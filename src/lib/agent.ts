import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaTool,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { db, newId } from "./db";
import { generateDocument, generatePresentation, generateSpreadsheet, type OutputFile } from "./docs/generate";
import { DokumenSchema, ExcelSchema, parseInput, PersembahanSchema } from "./docs/schema";
import { getSettings } from "./settings";
import { STAFF, type StaffId } from "./staff";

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
      "Baca kandungan teks penuh satu dokumen rujukan berdasarkan ID daripada senarai_rujukan. " +
      "Dokumen panjang dipulangkan sebahagian demi sebahagian; guna 'mula' untuk sambung membaca.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID rujukan" },
        mula: { type: "integer", description: "Kedudukan aksara untuk mula membaca (lalai 0)" },
      },
      required: ["id"],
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
4. Untuk menghasilkan fail, guna jana_dokumen (Word/PDF), jana_powerpoint atau jana_excel. Format lalai ialah Word, kecuali Master minta format lain atau jenis kerja lebih sesuai (bajet/senarai = Excel, pembentangan = PowerPoint).
5. Dalam dokumen: pastikan nombor bahagian, jumlah kira-kira dan tarikh konsisten. Kira semula jumlah wang sebelum menulisnya.
6. Selepas fail dijana, beri ringkasan pendek (2-5 baris): apa yang disediakan dan perkara yang Master perlu semak atau isi. Jangan ulang seluruh kandungan dokumen dalam chat.
7. Jika Master minta pindaan, jana semula fail versi baharu dengan pindaan itu (tambah _v2, _v3 pada nama fail).
8. Format tarikh Malaysia, cth "7 Disember 2026". Mata wang: RM.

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
      "SELECT id, nama, staf, length(teks) AS aksara, catatan, dicipta FROM rujukan WHERE staf IN (?, 'semua') ORDER BY dicipta DESC LIMIT 200",
    )
    .all(staff) as { id: string; nama: string; staf: string; aksara: number; catatan: string; dicipta: number }[];
  if (!rows.length) return "Tiada dokumen rujukan dimuat naik lagi.";
  return JSON.stringify(
    rows.map((r) => ({
      id: r.id,
      nama: r.nama,
      untuk: r.staf === "semua" ? "semua staf" : "kamu",
      aksara: r.aksara,
      catatan: r.catatan || undefined,
      dimuat_naik: new Date(r.dicipta).toISOString().slice(0, 10),
    })),
  );
}

function readReference(staff: StaffId, id: string, start = 0): { text: string; nama?: string } {
  const row = db()
    .prepare("SELECT nama, teks FROM rujukan WHERE id = ? AND staf IN (?, 'semua')")
    .get(id, staff) as { nama: string; teks: string } | undefined;
  if (!row) return { text: `Rujukan dengan ID "${id}" tidak dijumpai.` };
  const from = Math.max(0, start);
  const chunk = row.teks.slice(from, from + READ_CHUNK);
  const end = from + chunk.length;
  const more = end < row.teks.length;
  const header = `Dokumen: ${row.nama}\nAksara ${from}-${end} daripada ${row.teks.length}${more ? ` (masih ada lagi; panggil semula dengan mula=${end})` : ""}\n\n`;
  return { text: header + (chunk || "(dokumen ini tiada teks yang boleh dibaca; mungkin fail imbasan)"), nama: row.nama };
}

const TOOL_LABEL: Record<string, string> = {
  senarai_rujukan: "Menyemak senarai dokumen rujukan",
  baca_rujukan: "Membaca dokumen rujukan",
  jana_dokumen: "Menyediakan dokumen",
  jana_powerpoint: "Menyediakan slaid PowerPoint",
  jana_excel: "Menyediakan fail Excel",
};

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
        const input = tool.input as { id?: unknown; mula?: unknown };
        if (typeof input.id !== "string") return err("Parameter 'id' diperlukan.");
        const r = readReference(staff, input.id, typeof input.mula === "number" ? input.mula : 0);
        if (r.nama) emit({ type: "alat", label: `Membaca: ${r.nama}` });
        return { type: "tool_result", tool_use_id: tool.id, content: r.text };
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
