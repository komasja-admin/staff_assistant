import Link from "next/link";
import StaffAvatar from "@/components/StaffAvatar";
import { db } from "@/lib/db";
import { STAFF, STAFF_IDS } from "@/lib/staff";

export const dynamic = "force-dynamic";

const ICON: Record<string, string> = { docx: "📄", pdf: "📕", pptx: "📊", xlsx: "📗" };

export default function Pejabat() {
  const count = (sql: string, ...a: unknown[]) => (db().prepare(sql).get(...a) as { n: number }).n;
  const recent = db()
    .prepare("SELECT id, nama, format, staf, dicipta FROM output ORDER BY dicipta DESC LIMIT 8")
    .all() as { id: string; nama: string; format: string; staf: "hr" | "admin" | "it" | "tukar"; dicipta: number }[];

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto p-6 md:p-10 space-y-8">
        <header>
          <h1 className="text-2xl font-semibold text-brand">Selamat datang, Master 👋</h1>
          <p className="text-gray-600 mt-1">Pilih staf dan beri arahan. Mereka akan sediakan dokumen dalam Word, PDF, PowerPoint atau Excel.</p>
        </header>

        <section className="grid gap-4 md:grid-cols-3">
          {STAFF_IDS.map((id) => {
            const s = STAFF[id];
            return (
              <Link
                key={id}
                href={`/staf/${id}`}
                className="group bg-white rounded-2xl border border-gray-200 p-5 hover:border-brand hover:shadow-md transition flex flex-col gap-3"
              >
                <div className="flex items-center gap-3">
                  <StaffAvatar staf={id} size="lg" />
                  <div>
                    <p className="font-semibold text-gray-900">{s.nama}</p>
                    <p className="text-xs text-gray-500">{s.jawatan}</p>
                  </div>
                </div>
                <p className="text-sm text-gray-600 flex-1">{s.ringkas}</p>
                <div className="flex gap-4 text-xs text-gray-500">
                  <span>💬 {count("SELECT COUNT(*) n FROM perbualan WHERE staf = ?", id)} perbualan</span>
                  <span>📄 {count("SELECT COUNT(*) n FROM output WHERE staf = ?", id)} fail</span>
                </div>
                <span className="text-sm font-medium text-brand group-hover:underline">Beri arahan →</span>
              </Link>
            );
          })}
        </section>

        <section className="grid gap-4 md:grid-cols-2">
          <div className="bg-white rounded-2xl border border-gray-200 p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold">Fail terkini</h2>
              <Link href="/arkib" className="text-sm text-brand hover:underline">Lihat semua</Link>
            </div>
            {recent.length === 0 ? (
              <p className="text-sm text-gray-500">Belum ada fail dijana.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {recent.map((f) => (
                  <li key={f.id} className="py-2 flex items-center gap-3 text-sm">
                    <span>{ICON[f.format] ?? "📄"}</span>
                    <a href={`/api/fail/${f.id}`} className="flex-1 truncate hover:underline">{f.nama}</a>
                    <span className="text-xs text-gray-400">{f.staf === "tukar" ? "Tukar Format" : STAFF[f.staf]?.nama}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-3">
            <h2 className="font-semibold">Dokumen rujukan</h2>
            <p className="text-sm text-gray-600">
              {count("SELECT COUNT(*) n FROM rujukan")} dokumen tersimpan. Muat naik kertas kerja lama, templat surat atau polisi
              supaya staf boleh ikut format dan gaya yang sama.
            </p>
            <Link href="/rujukan" className="inline-block rounded-lg bg-brand text-white text-sm px-4 py-2 hover:bg-brand-600">
              Urus dokumen rujukan
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
