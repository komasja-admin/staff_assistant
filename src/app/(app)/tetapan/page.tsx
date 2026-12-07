"use client";

import { useEffect, useRef, useState } from "react";
import { STAFF, STAFF_IDS } from "@/lib/staff";

type S = Record<string, string>;

const ORG_FIELDS: { key: string; label: string; area?: boolean; ph?: string }[] = [
  { key: "org_nama", label: "Nama organisasi" },
  { key: "org_alamat", label: "Alamat", area: true, ph: "Alamat penuh untuk kepala surat" },
  { key: "org_telefon", label: "No. telefon" },
  { key: "org_emel", label: "E-mel" },
  { key: "org_laman", label: "Laman web" },
];

export default function TetapanPage() {
  const [s, setS] = useState<S | null>(null);
  const [saved, setSaved] = useState("");
  const [logoKey, setLogoKey] = useState(0);
  const logoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch("/api/tetapan").then(async (r) => {
      if (r.status === 401) return void (window.location.href = "/login");
      setS(await r.json());
    });
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await fetch("/api/tetapan", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
    setS(await r.json());
    setSaved("Tetapan disimpan ✅");
    setTimeout(() => setSaved(""), 3000);
  }

  async function uploadLogo(files: FileList | null) {
    if (!files?.[0]) return;
    const form = new FormData();
    form.append("logo", files[0]);
    const r = await fetch("/api/tetapan/logo", { method: "POST", body: form });
    if (!r.ok) alert((await r.json()).ralat);
    setLogoKey(Date.now());
  }

  async function resetLogo() {
    await fetch("/api/tetapan/logo", { method: "DELETE" });
    setLogoKey(Date.now());
  }

  if (!s) return <p className="p-10 text-sm text-gray-500">Memuatkan...</p>;
  const set = (k: string, v: string) => setS({ ...s, [k]: v });

  return (
    <div className="h-full overflow-y-auto">
      <form onSubmit={save} className="max-w-3xl mx-auto p-6 md:p-10 space-y-6">
        <header>
          <h1 className="text-2xl font-semibold text-brand">Tetapan</h1>
          <p className="text-gray-600 mt-1 text-sm">Maklumat ini digunakan untuk kepala surat dan oleh semua staf AI.</p>
        </header>

        <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
          <h2 className="font-semibold">Kepala surat</h2>
          <div className="flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img key={logoKey} src={`/api/tetapan/logo?v=${logoKey}`} alt="Logo" className="w-20 h-20 object-contain" />
            <div className="text-sm space-y-1">
              <p className="text-gray-600">Logo KOMASJA sudah dipasang. Tukar hanya jika perlu.</p>
              <input ref={logoRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => uploadLogo(e.target.files)} />
              <div className="flex gap-3">
                <button type="button" onClick={() => logoRef.current?.click()} className="text-brand hover:underline">Tukar logo</button>
                {s.logo_fail && (
                  <button type="button" onClick={resetLogo} className="text-gray-500 hover:underline">Guna logo asal</button>
                )}
              </div>
            </div>
          </div>
          {ORG_FIELDS.map((f) => (
            <label key={f.key} className="block text-sm">
              <span className="font-medium">{f.label}</span>
              {f.area ? (
                <textarea
                  value={s[f.key] ?? ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  rows={3}
                  placeholder={f.ph}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
                />
              ) : (
                <input value={s[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2" />
              )}
            </label>
          ))}
        </section>

        <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
          <div>
            <h2 className="font-semibold">Arahan tetap untuk staf</h2>
            <p className="text-xs text-gray-500 mt-1">
              Peraturan yang staf mesti ikut setiap kali. Contoh: &quot;Format no. rujukan memo: KMKB/HR/2026/xxx&quot;, &quot;Surat
              ditandatangani oleh Pengurus Besar, Encik ...&quot;, &quot;Guna font Arial 12&quot;.
            </p>
          </div>
          {STAFF_IDS.map((id) => (
            <label key={id} className="block text-sm">
              <span className="font-medium">{STAFF[id].nama}</span>
              <textarea
                value={s[`arahan_${id}`] ?? ""}
                onChange={(e) => set(`arahan_${id}`, e.target.value)}
                rows={4}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
          ))}
        </section>

        <div className="flex items-center gap-4 sticky bottom-0 bg-[#f4f6f4] py-3">
          <button className="rounded-lg bg-brand text-white px-6 py-2.5 text-sm hover:bg-brand-600">Simpan tetapan</button>
          {saved && <span className="text-sm text-brand">{saved}</span>}
        </div>
      </form>
      <KataLaluan />
    </div>
  );
}

function KataLaluan() {
  const [lama, setLama] = useState("");
  const [baru, setBaru] = useState("");
  const [ulang, setUlang] = useState("");
  const [mesej, setMesej] = useState<{ ok: boolean; teks: string } | null>(null);
  const [sibuk, setSibuk] = useState(false);

  async function tukar(e: React.FormEvent) {
    e.preventDefault();
    if (baru !== ulang) return setMesej({ ok: false, teks: "Kata laluan baharu dan ulangannya tidak sama." });
    setSibuk(true);
    setMesej(null);
    try {
      const r = await fetch("/api/kata-laluan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lama, baru }),
      });
      if (r.status === 401) return void (window.location.href = "/login");
      const d = (await r.json().catch(() => ({}))) as { ralat?: string };
      if (!r.ok) return setMesej({ ok: false, teks: d.ralat || "Gagal menukar kata laluan." });
      setLama("");
      setBaru("");
      setUlang("");
      setMesej({ ok: true, teks: "Kata laluan ditukar ✅ Guna kata laluan baharu ini pada log masuk akan datang." });
    } finally {
      setSibuk(false);
    }
  }

  const input = "mt-1 w-full rounded-lg border border-gray-300 px-3 py-2";
  return (
    <form onSubmit={tukar} className="max-w-3xl mx-auto px-6 md:px-10 pb-10">
      <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
        <h2 className="font-semibold">Tukar kata laluan</h2>
        <label className="block text-sm">
          <span className="font-medium">Kata laluan semasa</span>
          <input type="password" autoComplete="current-password" required value={lama} onChange={(e) => setLama(e.target.value)} className={input} />
        </label>
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-sm">
            <span className="font-medium">Kata laluan baharu</span>
            <input type="password" autoComplete="new-password" required minLength={8} value={baru} onChange={(e) => setBaru(e.target.value)} className={input} />
          </label>
          <label className="block text-sm">
            <span className="font-medium">Ulang kata laluan baharu</span>
            <input type="password" autoComplete="new-password" required minLength={8} value={ulang} onChange={(e) => setUlang(e.target.value)} className={input} />
          </label>
        </div>
        <p className="text-xs text-gray-500">Sekurang-kurangnya 8 aksara.</p>
        <div className="flex items-center gap-4">
          <button disabled={sibuk} className="shrink-0 whitespace-nowrap rounded-lg border border-brand text-brand px-5 py-2 text-sm hover:bg-brand-50 disabled:opacity-50">
            {sibuk ? "Menukar..." : "Tukar kata laluan"}
          </button>
          {mesej && <span className={`text-sm ${mesej.ok ? "text-brand" : "text-red-600"}`}>{mesej.teks}</span>}
        </div>
      </section>
    </form>
  );
}
