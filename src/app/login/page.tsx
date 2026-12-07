"use client";

import { useState } from "react";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (res.ok) {
      window.location.href = "/";
      return;
    }
    const data = await res.json().catch(() => ({}));
    setError(data.ralat || "Log masuk gagal.");
    setBusy(false);
  }

  return (
    <main className="min-h-full flex items-center justify-center p-4 bg-gradient-to-br from-brand to-brand-600">
      <form onSubmit={submit} className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-8 space-y-5">
        <div className="flex flex-col items-center text-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-kecil.png" alt="Logo KOMASJA" className="w-20 h-20" />
          <h1 className="text-xl font-semibold text-brand">AI Staff Assistant</h1>
          <p className="text-sm text-gray-500">Koperasi Masja Kuching Berhad</p>
        </div>
        <label className="block">
          <span className="text-sm font-medium text-gray-700">Nama pengguna</span>
          <input
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-brand-600"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            required
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-gray-700">Kata laluan</span>
          <input
            type="password"
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-brand-600"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button
          disabled={busy}
          className="w-full rounded-lg bg-brand text-white py-2.5 font-medium hover:bg-brand-600 disabled:opacity-60"
        >
          {busy ? "Sedang log masuk..." : "Log masuk sebagai Master"}
        </button>
      </form>
    </main>
  );
}
