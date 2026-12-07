"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SCOPE_LABEL, type RefScope } from "@/lib/staff";

type Ref = { id: string; staf: RefScope; nama: string; jenis: string; saiz: number; aksara: number; bermakna: number; halaman: number | null; catatan: string; dicipta: number };

const SCOPES: RefScope[] = ["semua", "hr", "admin", "it"];
const ICON: Record<string, string> = { docx: "📄", doc: "📄", pdf: "📕", pptx: "📊", ppt: "📊", xlsx: "📗", xls: "📗", jpg: "🖼️", jpeg: "🖼️", png: "🖼️", webp: "🖼️" };
const VISUAL = ["pdf", "jpg", "jpeg", "png", "webp", "gif"];

export default function RujukanPage() {
  const [refs, setRefs] = useState<Ref[]>([]);
  const [filter, setFilter] = useState<RefScope | "">("");
  const [scope, setScope] = useState<RefScope>("semua");
  const [catatan, setCatatan] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [preview, setPreview] = useState<{ nama: string; teks: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/rujukan");
    if (r.status === 401) return void (window.location.href = "/login");
    setRefs((await r.json()).rujukan ?? []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function upload(e: React.FormEvent) {
    e.preventDefault();
    const files = fileRef.current?.files;
    if (!files?.length) return setMsg("Pilih sekurang-kurangnya satu fail.");
    setBusy(true);
    setMsg("");
    const form = new FormData();
    form.append("staf", scope);
    form.append("catatan", catatan);
    for (const f of Array.from(files)) form.append("fail", f);
    const r = await fetch("/api/rujukan", { method: "POST", body: form });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    const lines = [
      ...(d.disimpan ?? []).map((x: { nama: string; amaran?: string }) => `✅ ${x.nama}${x.amaran ? ` (⚠️ ${x.amaran})` : ""}`),
      ...(d.ralat ?? []).map((x: string) => `❌ ${x}`),
    ];
    setMsg(lines.join("\n"));
    if (fileRef.current) fileRef.current.value = "";
    setCatatan("");
    load();
  }

  async function patch(id: string, body: Record<string, string>) {
    await fetch(`/api/rujukan/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    load();
  }

  async function remove(r: Ref) {
    if (!confirm(`Padam "${r.nama}" daripada rujukan?`)) return;
    await fetch(`/api/rujukan/${r.id}`, { method: "DELETE" });
    load();
  }

  async function view(r: Ref) {
    const d = await (await fetch(`/api/rujukan/${r.id}`)).json();
    setPreview({ nama: d.nama, teks: d.teks });
  }

  const shown = filter ? refs.filter((r) => r.staf === filter) : refs;

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto p-6 md:p-10 space-y-6">
        <header>
          <h1 className="text-2xl font-semibold text-brand">Dokumen Rujukan</h1>
          <p className="text-gray-600 mt-1 text-sm">
            Muat naik kertas kerja lama, templat surat, polisi atau contoh dokumen. Staf akan baca dan ikut struktur serta gaya
            dokumen ini bila Master minta. Format: Word, PDF (termasuk imbasan), PowerPoint, Excel, gambar (JPG/PNG), teks.
          </p>
        </header>

        <form onSubmit={upload} className="bg-white rounded-2xl border border-gray-200 p-5 grid gap-4 md:grid-cols-[1fr_auto]">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm md:col-span-2">
              <span className="font-medium">Fail</span>
              <input ref={fileRef} type="file" multiple accept=".docx,.pdf,.pptx,.xlsx,.doc,.xls,.ppt,.odt,.ods,.odp,.rtf,.txt,.md,.csv,.jpg,.jpeg,.png,.webp" className="mt-1 block w-full text-sm" />
            </label>
            <label className="text-sm">
              <span className="font-medium">Untuk staf</span>
              <select value={scope} onChange={(e) => setScope(e.target.value as RefScope)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2">
                {SCOPES.map((s) => (
                  <option key={s} value={s}>{SCOPE_LABEL[s]}</option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="font-medium">Catatan (pilihan)</span>
              <input
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                placeholder="cth: Templat rasmi kertas kerja program"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
          </div>
          <button disabled={busy} className="self-end rounded-lg bg-brand text-white px-5 py-2.5 text-sm hover:bg-brand-600 disabled:opacity-60">
            {busy ? "Memproses..." : "Muat naik"}
          </button>
          {msg && <pre className="md:col-span-2 text-xs whitespace-pre-wrap text-gray-700">{msg}</pre>}
        </form>

        <div className="flex gap-2 flex-wrap text-sm">
          {(["", ...SCOPES] as const).map((s) => (
            <button
              key={s || "all"}
              onClick={() => setFilter(s)}
              className={`rounded-full px-3 py-1 border ${filter === s ? "bg-brand text-white border-brand" : "bg-white border-gray-300"}`}
            >
              {s ? SCOPE_LABEL[s] : "Semua dokumen"}
            </button>
          ))}
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100">
          {shown.length === 0 && <p className="p-5 text-sm text-gray-500">Tiada dokumen.</p>}
          {shown.map((r) => (
            <div key={r.id} className="p-4 flex flex-wrap items-center gap-3">
              <span className="text-2xl">{ICON[r.jenis] ?? "📝"}</span>
              <div className="flex-1 min-w-[200px]">
                <p className="font-medium text-sm">{r.nama}</p>
                <p className="text-xs text-gray-500">
                  {new Date(r.dicipta).toLocaleDateString("ms-MY")}
                  {r.halaman ? ` · ${r.halaman} halaman` : ""} · {r.aksara.toLocaleString("ms-MY")} aksara
                  {(VISUAL.includes(r.jenis) ? r.bermakna < 100 : r.bermakna < 20) &&
                    (VISUAL.includes(r.jenis) ? (
                      <span className="text-sky-700"> · 👁️ dibaca secara visual</span>
                    ) : (
                      <span className="text-amber-600"> · ⚠️ tiada teks dapat dibaca</span>
                    ))}
                  {r.catatan && <> · {r.catatan}</>}
                </p>
              </div>
              <select
                value={r.staf}
                onChange={(e) => patch(r.id, { staf: e.target.value })}
                className="text-xs rounded-lg border border-gray-300 px-2 py-1"
              >
                {SCOPES.map((s) => (
                  <option key={s} value={s}>{SCOPE_LABEL[s]}</option>
                ))}
              </select>
              <button onClick={() => view(r)} className="text-xs text-brand hover:underline">Lihat teks</button>
              <a href={`/api/rujukan/${r.id}?muat=1`} className="text-xs text-brand hover:underline">Muat turun</a>
              <button onClick={() => remove(r)} className="text-xs text-red-600 hover:underline">Padam</button>
            </div>
          ))}
        </div>
      </div>

      {preview && (
        <div className="fixed inset-0 z-30 bg-black/40 flex items-center justify-center p-4" onClick={() => setPreview(null)}>
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b">
              <p className="font-semibold text-sm truncate">{preview.nama}</p>
              <button onClick={() => setPreview(null)} className="text-gray-500">✕</button>
            </div>
            <pre className="p-4 overflow-auto text-xs whitespace-pre-wrap">{preview.teks || "(tiada teks)"}</pre>
            <p className="px-4 py-2 border-t text-[11px] text-gray-500">Ini teks yang staf AI nampak daripada dokumen ini.</p>
          </div>
        </div>
      )}
    </div>
  );
}
