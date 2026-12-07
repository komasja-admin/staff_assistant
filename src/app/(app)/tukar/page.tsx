"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FileCard } from "@/components/Chat";

type Target = "pdf" | "docx" | "xlsx" | "pptx";
type OutFile = { id: string; nama: string; format: string; saiz: number };

const LABEL: Record<Target, string> = { pdf: "PDF", docx: "Word (.docx)", xlsx: "Excel (.xlsx)", pptx: "PowerPoint (.pptx)" };

export default function TukarPage() {
  const [info, setInfo] = useState<{ tersedia: boolean; sasaran: Record<string, Target[]> } | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [ke, setKe] = useState<Target>("pdf");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<OutFile[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch("/api/tukar").then(async (r) => {
      if (r.status === 401) return void (window.location.href = "/login");
      setInfo(await r.json());
    });
  }, []);

  const exts = files.map((f) => f.name.split(".").pop()?.toLowerCase() ?? "");
  // Sasaran yang sah untuk SEMUA fail yang dipilih.
  const options: Target[] = info
    ? (["pdf", "docx", "xlsx", "pptx"] as Target[]).filter((t) => exts.length > 0 && exts.every((e) => info.sasaran[e]?.includes(t)))
    : [];

  useEffect(() => {
    if (options.length && !options.includes(ke)) setKe(options[0]);
  }, [options, ke]);

  function pick(list: FileList | null) {
    if (!list) return;
    setFiles(Array.from(list));
    setResults([]);
    setErrors([]);
  }

  async function convert() {
    if (!files.length || !options.includes(ke)) return;
    setBusy(true);
    setErrors([]);
    const form = new FormData();
    form.append("ke", ke);
    for (const f of files) form.append("fail", f);
    const r = await fetch("/api/tukar", { method: "POST", body: form });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    setResults((prev) => [...(d.fail ?? []), ...prev]);
    setErrors(d.ralat ?? (d.fail ? [] : [d.ralat ?? "Gagal menukar fail."]));
    setFiles([]);
    if (inputRef.current) inputRef.current.value = "";
  }

  if (!info) return <p className="p-10 text-sm text-gray-500">Memuatkan...</p>;

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto p-6 md:p-10 space-y-6">
        <header>
          <h1 className="text-2xl font-semibold text-brand">Tukar Format</h1>
          <p className="text-gray-600 mt-1 text-sm">
            Tukar fail dengan tepat, tanpa AI dan tanpa kos. Susun atur, font dan gambar kekal sama seperti fail asal.
          </p>
        </header>

        {!info.tersedia ? (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm space-y-2">
            <p className="font-semibold">LibreOffice belum dipasang pada server.</p>
            <p>
              Fungsi ini memerlukan LibreOffice (percuma). Muat turun di libreoffice.org dan pasang pada komputer atau server yang
              menjalankan sistem ini, kemudian mulakan semula sistem. Lihat README untuk panduan.
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
            <div
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                pick(e.dataTransfer.files);
              }}
              className="cursor-pointer rounded-xl border-2 border-dashed border-gray-300 hover:border-brand p-8 text-center"
            >
              <p className="text-3xl">🔄</p>
              <p className="font-medium mt-2">Klik atau seret fail ke sini</p>
              <p className="text-xs text-gray-500 mt-1">Word, Excel, PowerPoint, termasuk format lama (.doc, .xls, .ppt)</p>
              <input
                ref={inputRef}
                type="file"
                multiple
                className="hidden"
                accept={Object.keys(info.sasaran).map((e) => `.${e}`).join(",")}
                onChange={(e) => pick(e.target.files)}
              />
            </div>

            {files.length > 0 && (
              <>
                <ul className="text-sm space-y-1">
                  {files.map((f) => (
                    <li key={f.name} className="flex justify-between">
                      <span className="truncate">📎 {f.name}</span>
                      <span className="text-gray-400 text-xs">{Math.max(1, Math.round(f.size / 1024))} KB</span>
                    </li>
                  ))}
                </ul>
                {options.length === 0 ? (
                  <p className="text-sm text-red-600">
                    Fail yang dipilih tidak boleh ditukar bersama. Pilih fail dengan jenis yang serupa, atau satu fail sahaja.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-sm font-medium">Tukar ke:</span>
                    {options.map((t) => (
                      <label key={t} className={`text-sm rounded-full border px-3 py-1 cursor-pointer ${ke === t ? "bg-brand text-white border-brand" : "border-gray-300"}`}>
                        <input type="radio" className="hidden" checked={ke === t} onChange={() => setKe(t)} />
                        {LABEL[t]}
                      </label>
                    ))}
                    <button
                      onClick={convert}
                      disabled={busy}
                      className="ml-auto rounded-lg bg-brand text-white px-5 py-2 text-sm hover:bg-brand-600 disabled:opacity-60"
                    >
                      {busy ? "Sedang menukar..." : "Tukar"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {errors.length > 0 && (
          <div className="rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm px-4 py-3 space-y-1">
            {errors.map((e) => (
              <p key={e}>⚠️ {e}</p>
            ))}
          </div>
        )}

        {results.length > 0 && (
          <div className="space-y-2">
            <h2 className="font-semibold text-sm">Hasil</h2>
            {results.map((f) => (
              <FileCard key={f.id} f={f} />
            ))}
          </div>
        )}

        <div className="rounded-2xl bg-brand-50 border border-brand-100 p-5 text-sm space-y-2">
          <p className="font-semibold text-brand">PDF ke Word, Excel atau PowerPoint?</p>
          <p className="text-gray-700">
            PDF tidak boleh ditukar terus dengan tepat. Lampirkan PDF dalam chat staf (📎) dan minta, contohnya
            <i> &quot;tukar jadual dalam PDF ni ke Excel&quot;</i>. Staf akan baca halaman PDF secara visual (termasuk PDF imbasan) dan
            bina semula dalam format yang diminta.
          </p>
          <Link href="/staf/admin" className="inline-block text-brand font-medium hover:underline">Buka Staf Admin →</Link>
        </div>
      </div>
    </div>
  );
}
