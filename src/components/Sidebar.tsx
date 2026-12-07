"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { STAFF, STAFF_IDS } from "@/lib/staff";
import StaffAvatar from "./StaffAvatar";

const LINKS = [
  { href: "/rujukan", label: "Dokumen Rujukan", icon: "📚" },
  { href: "/tukar", label: "Tukar Format", icon: "🔄" },
  { href: "/arkib", label: "Arkib Fail", icon: "🗂️" },
  { href: "/tetapan", label: "Tetapan", icon: "⚙️" },
];

export default function Sidebar({ user }: { user: string }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const nav = (
    <nav className="flex flex-col gap-1 p-3 text-sm" onClick={() => setOpen(false)}>
      <Link href="/" className={`rounded-lg px-3 py-2 ${path === "/" ? "bg-white/15" : "hover:bg-white/10"}`}>
        🏢 Pejabat
      </Link>
      <p className="px-3 pt-4 pb-1 text-[11px] uppercase tracking-wider text-white/50">Staf AI</p>
      {STAFF_IDS.map((id) => {
        const active = path.startsWith(`/staf/${id}`);
        return (
          <Link
            key={id}
            href={`/staf/${id}`}
            className={`flex items-center gap-3 rounded-lg px-3 py-2 ${active ? "bg-white/15" : "hover:bg-white/10"}`}
          >
            <StaffAvatar staf={id} size="sm" />
            <span className="leading-tight">
              {STAFF[id].nama}
              <span className="block text-[11px] text-white/60">{STAFF[id].jawatan}</span>
            </span>
          </Link>
        );
      })}
      <p className="px-3 pt-4 pb-1 text-[11px] uppercase tracking-wider text-white/50">Pejabat</p>
      {LINKS.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          className={`rounded-lg px-3 py-2 ${path.startsWith(l.href) ? "bg-white/15" : "hover:bg-white/10"}`}
        >
          {l.icon} {l.label}
        </Link>
      ))}
    </nav>
  );

  return (
    <aside className="bg-brand text-white md:w-64 md:shrink-0 md:flex md:flex-col">
      <div className="flex items-center gap-3 px-4 py-3 md:py-5 border-b border-white/10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-kecil.png" alt="" className="w-10 h-10 bg-white rounded-full" />
        <div className="leading-tight flex-1">
          <p className="font-semibold">AI Staff Assistant</p>
          <p className="text-[11px] text-white/60">KOMASJA</p>
        </div>
        <button className="md:hidden text-2xl px-2" onClick={() => setOpen(!open)} aria-label="Menu">
          ☰
        </button>
      </div>
      <div className={`${open ? "block" : "hidden"} md:block md:flex-1 md:overflow-y-auto`}>{nav}</div>
      <div className={`${open ? "flex" : "hidden"} md:flex items-center justify-between gap-2 px-4 py-3 border-t border-white/10 text-sm`}>
        <span className="truncate">
          👑 Master: <b>{user}</b>
        </span>
        <button onClick={logout} className="text-white/70 hover:text-white text-xs underline">
          Log keluar
        </button>
      </div>
    </aside>
  );
}
