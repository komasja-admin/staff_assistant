"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { DisplayItem } from "@/lib/history";
import { STAFF, type StaffId } from "@/lib/staff";
import StaffAvatar from "./StaffAvatar";
import { TOOL_LABEL } from "@/lib/toolLabels";

const GENERIC_LABELS = new Set(Object.values(TOOL_LABEL));

type Item = DisplayItem | { kind: "ralat"; mesej: string };
type Conv = { id: string; tajuk: string; dikemaskini: number };
type Attachment = { id: string; nama: string };

const ICON: Record<string, string> = { docx: "📄", pdf: "📕", pptx: "📊", xlsx: "📗" };
const LABEL: Record<string, string> = { docx: "Word", pdf: "PDF", pptx: "PowerPoint", xlsx: "Excel" };

function fmtSize(n: number) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

function fmtWhen(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("ms-MY", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("ms-MY", { day: "numeric", month: "short" });
}

export function FileCard({ f }: { f: { id: string; nama: string; format: string; saiz: number } }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-brand-100 bg-brand-50/60 px-4 py-3 max-w-md">
      <span className="text-2xl">{ICON[f.format] ?? "📄"}</span>
      <div className="flex-1 min-w-0">
        <p className="font-medium text-sm truncate">{f.nama}</p>
        <p className="text-xs text-gray-500">
          {LABEL[f.format] ?? f.format} · {fmtSize(f.saiz)}
        </p>
      </div>
      {f.format === "pdf" && (
        <a href={`/api/fail/${f.id}?lihat=1`} target="_blank" className="text-xs text-brand hover:underline">
          Lihat
        </a>
      )}
      <a href={`/api/fail/${f.id}`} className="rounded-lg bg-brand text-white text-xs px-3 py-1.5 hover:bg-brand-600">
        Muat turun
      </a>
    </div>
  );
}

export default function Chat({ staf, initialId }: { staf: StaffId; initialId: string | null }) {
  const s = STAFF[staf];
  const [convs, setConvs] = useState<Conv[]>([]);
  const [convId, setConvId] = useState<string | null>(initialId);
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showList, setShowList] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const loadConvs = useCallback(async () => {
    const r = await fetch(`/api/perbualan?staf=${staf}`);
    if (r.status === 401) return void (window.location.href = "/login");
    const d = await r.json();
    setConvs(d.perbualan ?? []);
  }, [staf]);

  const openConv = useCallback(
    async (id: string | null) => {
      if (busy) return;
      setConvId(id);
      setShowList(false);
      window.history.replaceState(null, "", id ? `/staf/${staf}?p=${id}` : `/staf/${staf}`);
      if (!id) return setItems([]);
      const r = await fetch(`/api/perbualan/${id}`);
      if (!r.ok) {
        setItems([]);
        setConvId(null);
        return;
      }
      setItems((await r.json()).item ?? []);
    },
    [staf, busy],
  );

  useEffect(() => {
    loadConvs();
    if (initialId) openConv(initialId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [items]);

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    const form = new FormData();
    form.append("staf", staf);
    for (const f of Array.from(files)) form.append("fail", f);
    const r = await fetch("/api/rujukan", { method: "POST", body: form });
    const d = await r.json().catch(() => ({}));
    setUploading(false);
    if (fileRef.current) fileRef.current.value = "";
    if (d.disimpan?.length) setAttachments((a) => [...a, ...d.disimpan.map((x: Attachment) => ({ id: x.id, nama: x.nama }))]);
    // Amaran "dibaca secara visual" bukan masalah, jadi tidak dipaparkan.
    const notes = [
      ...(d.ralat ?? []),
      ...(d.disimpan ?? [])
        .filter((x: { amaran?: string }) => x.amaran && !x.amaran.includes("visual"))
        .map((x: { nama: string; amaran: string }) => `${x.nama}: ${x.amaran}`),
    ];
    if (notes.length) alert(notes.join("\n"));
  }

  async function send(text?: string) {
    const mesej = (text ?? input).trim();
    if ((!mesej && !attachments.length) || busy) return;
    setInput("");
    const att = attachments;
    setAttachments([]);
    setBusy(true);
    setItems((prev) => [...prev, { kind: "user", teks: mesej, lampiran: att.map((a) => a.nama) }]);

    const abort = new AbortController();
    abortRef.current = abort;
    let activeId = convId;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ staf, perbualanId: convId, mesej, lampiran: att.map((a) => a.id) }),
        signal: abort.signal,
      });
      if (res.status === 401) return void (window.location.href = "/login");
      if (!res.ok || !res.body) {
        const d = await res.json().catch(() => ({}));
        setItems((p) => [...p, { kind: "ralat", mesej: d.ralat ?? "Gagal menghantar mesej." }]);
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "perbualan") {
            activeId = ev.id;
            setConvId(ev.id);
            window.history.replaceState(null, "", `/staf/${staf}?p=${ev.id}`);
            setConvs((c) => [{ id: ev.id, tajuk: ev.tajuk, dikemaskini: Date.now() }, ...c]);
          } else if (ev.type === "teks") {
            setItems((p) => {
              const last = p[p.length - 1];
              if (last?.kind === "assistant") return [...p.slice(0, -1), { ...last, teks: last.teks + ev.teks }];
              return [...p, { kind: "assistant", teks: ev.teks }];
            });
          } else if (ev.type === "alat") {
            setItems((p) => {
              // Gantikan label umum (cth "Membaca dokumen rujukan") dengan label khusus yang ada nama fail.
              const last = p[p.length - 1];
              if (last?.kind === "alat" && GENERIC_LABELS.has(last.label) && !GENERIC_LABELS.has(ev.label)) {
                return [...p.slice(0, -1), { kind: "alat", label: ev.label }];
              }
              return [...p, { kind: "alat", label: ev.label }];
            });
          } else if (ev.type === "fail") {
            setItems((p) => [...p, { kind: "fail", fail: ev.fail }]);
          } else if (ev.type === "ralat") {
            setItems((p) => [...p, { kind: "ralat", mesej: ev.mesej }]);
          }
        }
      }
    } catch (e) {
      if (!abort.signal.aborted) setItems((p) => [...p, { kind: "ralat", mesej: `Sambungan terputus: ${String(e)}` }]);
    } finally {
      setBusy(false);
      abortRef.current = null;
      if (activeId) loadConvs();
      taRef.current?.focus();
    }
  }

  async function removeConv(id: string) {
    if (!confirm("Padam perbualan ini? Fail yang sudah dijana kekal dalam Arkib.")) return;
    await fetch(`/api/perbualan/${id}`, { method: "DELETE" });
    if (id === convId) openConv(null);
    loadConvs();
  }

  async function renameConv(c: Conv) {
    const t = prompt("Tajuk baharu:", c.tajuk);
    if (!t?.trim()) return;
    await fetch(`/api/perbualan/${c.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tajuk: t }),
    });
    loadConvs();
  }

  const last = items[items.length - 1];
  const waiting = busy && (!last || last.kind === "user" || last.kind === "alat");

  return (
    <div className="h-full flex">
      {/* Senarai perbualan */}
      <aside
        className={`${showList ? "fixed inset-0 z-20 bg-white" : "hidden"} lg:static lg:block lg:w-64 lg:shrink-0 border-r border-gray-200 bg-white flex-col`}
      >
        <div className="p-3 flex gap-2">
          <button
            onClick={() => openConv(null)}
            disabled={busy}
            className="flex-1 rounded-lg bg-brand text-white text-sm py-2 hover:bg-brand-600 disabled:opacity-50"
          >
            + Arahan baharu
          </button>
          <button className="lg:hidden px-3 text-gray-500" onClick={() => setShowList(false)}>
            ✕
          </button>
        </div>
        <ul className="overflow-y-auto px-2 pb-4 space-y-0.5 max-h-[calc(100%-56px)]">
          {convs.length === 0 && <li className="text-xs text-gray-400 px-3 py-2">Belum ada perbualan.</li>}
          {convs.map((c) => (
            <li key={c.id} className="group relative">
              <button
                onClick={() => openConv(c.id)}
                className={`w-full text-left rounded-lg px-3 py-2 text-sm ${c.id === convId ? "bg-brand-50 text-brand" : "hover:bg-gray-100"}`}
              >
                <span className="block truncate pr-10">{c.tajuk}</span>
                <span className="text-[11px] text-gray-400">{fmtWhen(c.dikemaskini)}</span>
              </button>
              <span className="absolute right-2 top-2 hidden group-hover:flex gap-1">
                <button title="Tukar tajuk" onClick={() => renameConv(c)} className="text-xs text-gray-400 hover:text-gray-700">
                  ✏️
                </button>
                <button title="Padam" onClick={() => removeConv(c.id)} className="text-xs text-gray-400 hover:text-red-600">
                  🗑️
                </button>
              </span>
            </li>
          ))}
        </ul>
      </aside>

      {/* Ruang chat */}
      <section className="flex-1 min-w-0 flex flex-col bg-[#f4f6f4]">
        <header className="flex items-center gap-3 px-4 md:px-6 py-3 bg-white border-b border-gray-200">
          <StaffAvatar staf={staf} />
          <div className="flex-1 min-w-0">
            <p className="font-semibold leading-tight">{s.nama}</p>
            <p className="text-xs text-gray-500 truncate">{s.jawatan} · {s.ringkas}</p>
          </div>
          <button className="lg:hidden text-sm text-brand border border-brand-100 rounded-lg px-3 py-1.5" onClick={() => setShowList(true)}>
            Perbualan
          </button>
        </header>

        <div className="flex-1 overflow-y-auto">
          <div className="max-w-3xl mx-auto px-4 md:px-6 py-6 space-y-4">
            {items.length === 0 && (
              <div className="text-center py-10 space-y-5">
                <div className="flex justify-center">
                  <StaffAvatar staf={staf} size="lg" />
                </div>
                <div>
                  <p className="text-lg font-semibold">Saya {s.nama}. Apa tugasan hari ini, Master?</p>
                  <p className="text-sm text-gray-500 mt-1 max-w-lg mx-auto">
                    Beri arahan seperti kepada staf biasa. Lampirkan dokumen lama (📎) jika mahu saya ikut format yang sama.
                  </p>
                </div>
                <div className="grid gap-2 max-w-xl mx-auto text-left">
                  {s.contoh.map((c) => (
                    <button
                      key={c}
                      onClick={() => {
                        setInput(c);
                        taRef.current?.focus();
                      }}
                      className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700 hover:border-brand"
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {items.map((it, i) => {
              if (it.kind === "user")
                return (
                  <div key={i} className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand text-white px-4 py-2.5 text-sm whitespace-pre-wrap">
                      {it.teks}
                      {it.lampiran.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {it.lampiran.map((n) => (
                            <span key={n} className="text-xs bg-white/15 rounded px-2 py-0.5">📎 {n}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              if (it.kind === "assistant")
                return (
                  <div key={i} className="flex gap-3">
                    <StaffAvatar staf={staf} size="sm" />
                    <div className="md max-w-[90%] rounded-2xl rounded-tl-sm bg-white border border-gray-200 px-4 py-3 text-sm">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>{it.teks}</ReactMarkdown>
                    </div>
                  </div>
                );
              if (it.kind === "alat")
                return (
                  <div key={i} className="pl-10 text-xs text-gray-500 flex items-center gap-2">
                    <span>⚙️</span> {it.label}
                    {busy && i === items.length - 1 && <span>...</span>}
                  </div>
                );
              if (it.kind === "fail")
                return (
                  <div key={i} className="pl-10">
                    <FileCard f={it.fail} />
                  </div>
                );
              return (
                <div key={i} className="pl-10">
                  <div className="rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm px-4 py-2.5">⚠️ {it.mesej}</div>
                </div>
              );
            })}

            {waiting && (
              <div className="flex gap-3 items-center">
                <StaffAvatar staf={staf} size="sm" />
                <div className="text-gray-400 text-xl tracking-widest">
                  <span className="dot">•</span>
                  <span className="dot">•</span>
                  <span className="dot">•</span>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Kotak arahan */}
        <div className="border-t border-gray-200 bg-white px-3 md:px-6 py-3">
          <div className="max-w-3xl mx-auto">
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 mb-2">
                {attachments.map((a) => (
                  <span key={a.id} className="text-xs bg-brand-50 text-brand rounded-full pl-3 pr-1 py-1 flex items-center gap-1">
                    📎 {a.nama}
                    <button
                      onClick={() => setAttachments((x) => x.filter((y) => y.id !== a.id))}
                      className="w-5 h-5 rounded-full hover:bg-brand-100"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-end gap-2 rounded-2xl border border-gray-300 focus-within:border-brand bg-white px-2 py-2">
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".docx,.pdf,.pptx,.xlsx,.doc,.xls,.ppt,.odt,.ods,.odp,.rtf,.txt,.md,.csv,.jpg,.jpeg,.png,.webp"
                className="hidden"
                onChange={(e) => upload(e.target.files)}
              />
              <button
                title="Lampirkan dokumen rujukan"
                onClick={() => fileRef.current?.click()}
                disabled={uploading || busy}
                className="p-2 text-xl text-gray-500 hover:text-brand disabled:opacity-40"
              >
                {uploading ? "⏳" : "📎"}
              </button>
              <textarea
                ref={taRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
                rows={Math.min(8, Math.max(1, input.split("\n").length))}
                placeholder={`Arahan kepada ${s.nama}...`}
                className="flex-1 resize-none outline-none text-sm py-2 max-h-48"
              />
              {busy ? (
                <button
                  onClick={() => abortRef.current?.abort()}
                  className="rounded-xl bg-gray-200 text-gray-700 text-sm px-4 py-2 hover:bg-gray-300"
                >
                  Henti
                </button>
              ) : (
                <button
                  onClick={() => send()}
                  disabled={!input.trim() && !attachments.length}
                  className="rounded-xl bg-brand text-white text-sm px-4 py-2 hover:bg-brand-600 disabled:opacity-40"
                >
                  Hantar
                </button>
              )}
            </div>
            <p className="text-[11px] text-gray-400 mt-1.5 text-center">
              Enter untuk hantar, Shift+Enter untuk baris baharu. Staf AI boleh tersilap, semak dokumen sebelum diedarkan.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
