"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { STAFF, STAFF_IDS, type StaffId } from "@/lib/staff";

type Owner = StaffId | "tukar";
type F = {
  id: string;
  staf: Owner;
  nama: string;
  format: string;
  saiz: number;
  dicipta: number;
  perbualan_id: string | null;
  perbualan_tajuk: string | null;
};

const ICON: Record<string, string> = { docx: "📄", pdf: "📕", pptx: "📊", xlsx: "📗" };

export default function ArkibPage() {
  const [files, setFiles] = useState<F[]>([]);
  const [staf, setStaf] = useState<Owner | "">("");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    const r = await fetch(`/api/fail${staf ? `?staf=${staf}` : ""}`);
    if (r.status === 401) return void (window.location.href = "/login");
    setFiles((await r.json()).fail ?? []);
  }, [staf]);

  useEffect(() => {
    load();
  }, [load]);

  async function remove(f: F) {
    if (!confirm(`Padam fail "${f.nama}"?`)) return;
    await fetch(`/api/fail/${f.id}`, { method: "DELETE" });
    load();
  }

  const shown = q ? files.filter((f) => f.nama.toLowerCase().includes(q.toLowerCase())) : files;

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto p-6 md:p-10 space-y-6">
        <header>
          <h1 className="text-2xl font-semibold text-brand">Arkib Fail</h1>
          <p className="text-gray-600 mt-1 text-sm">Semua dokumen yang pernah dijana oleh staf.</p>
        </header>

        <div className="flex flex-wrap gap-2 items-center">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Cari nama fail..."
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm flex-1 min-w-[200px]"
          />
          <select value={staf} onChange={(e) => setStaf(e.target.value as Owner | "")} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
            <option value="">Semua staf</option>
            {STAFF_IDS.map((s) => (
              <option key={s} value={s}>{STAFF[s].nama}</option>
            ))}
            <option value="tukar">Tukar Format</option>
          </select>
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 divide-y divide-gray-100">
          {shown.length === 0 && <p className="p-5 text-sm text-gray-500">Tiada fail.</p>}
          {shown.map((f) => (
            <div key={f.id} className="p-4 flex flex-wrap items-center gap-3">
              <span className="text-2xl">{ICON[f.format] ?? "📄"}</span>
              <div className="flex-1 min-w-[200px]">
                <p className="font-medium text-sm">{f.nama}</p>
                <p className="text-xs text-gray-500">
                  {f.staf === "tukar" ? "Tukar Format" : STAFF[f.staf]?.nama} · {new Date(f.dicipta).toLocaleString("ms-MY", { dateStyle: "medium", timeStyle: "short" })} ·{" "}
                  {Math.max(1, Math.round(f.saiz / 1024))} KB
                  {f.perbualan_id && f.perbualan_tajuk && (
                    <>
                      {" · "}
                      <Link href={`/staf/${f.staf}?p=${f.perbualan_id}`} className="text-brand hover:underline">
                        {f.perbualan_tajuk}
                      </Link>
                    </>
                  )}
                </p>
              </div>
              {f.format === "pdf" && (
                <a href={`/api/fail/${f.id}?lihat=1`} target="_blank" className="text-xs text-brand hover:underline">Lihat</a>
              )}
              <a href={`/api/fail/${f.id}`} className="rounded-lg bg-brand text-white text-xs px-3 py-1.5 hover:bg-brand-600">Muat turun</a>
              <button onClick={() => remove(f)} className="text-xs text-red-600 hover:underline">Padam</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
