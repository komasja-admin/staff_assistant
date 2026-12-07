import { db } from "./db";

/** Item paparan untuk skrin chat. */
export type DisplayItem =
  | { kind: "user"; teks: string; lampiran: string[] }
  | { kind: "assistant"; teks: string }
  | { kind: "alat"; label: string }
  | { kind: "fail"; fail: { id: string; nama: string; format: string; saiz: number } };

const TOOL_LABEL: Record<string, string> = {
  senarai_rujukan: "Menyemak senarai dokumen rujukan",
  baca_rujukan: "Membaca dokumen rujukan",
  tukar_format: "Menukar format fail",
  jana_dokumen: "Menyediakan dokumen",
  jana_powerpoint: "Menyediakan slaid PowerPoint",
  jana_excel: "Menyediakan fail Excel",
};

type Block = { type: string; text?: string; name?: string; content?: unknown; is_error?: boolean };

export function conversationItems(conversationId: string): DisplayItem[] {
  const rows = db()
    .prepare("SELECT peranan, kandungan FROM mesej WHERE perbualan_id = ? ORDER BY id")
    .all(conversationId) as { peranan: string; kandungan: string }[];
  const items: DisplayItem[] = [];

  for (const r of rows) {
    const content = JSON.parse(r.kandungan) as string | Block[];
    const blocks: Block[] = typeof content === "string" ? [{ type: "text", text: content }] : content;

    if (r.peranan === "user") {
      const texts: string[] = [];
      const lampiran: string[] = [];
      for (const b of blocks) {
        if (b.type === "text" && b.text) {
          if (b.text.startsWith("[LAMPIRAN]")) {
            for (const m of b.text.matchAll(/^- (.+) \(ID: [^)]+\)$/gm)) lampiran.push(m[1]);
          } else texts.push(b.text);
        } else if (b.type === "tool_result" && !b.is_error && typeof b.content === "string") {
          try {
            const parsed = JSON.parse(b.content) as { fail?: { id: string; nama: string; format: string; saiz: number }[] };
            for (const f of parsed.fail ?? []) items.push({ kind: "fail", fail: f });
          } catch {
            /* bukan JSON: hasil baca rujukan */
          }
        }
      }
      if (texts.length || lampiran.length) items.push({ kind: "user", teks: texts.join("\n\n"), lampiran });
    } else {
      for (const b of blocks) {
        if (b.type === "text" && b.text) {
          const last = items[items.length - 1];
          if (last?.kind === "assistant") last.teks += b.text;
          else items.push({ kind: "assistant", teks: b.text });
        } else if (b.type === "tool_use" && b.name) {
          items.push({ kind: "alat", label: TOOL_LABEL[b.name] ?? b.name });
        }
      }
    }
  }
  return items;
}
