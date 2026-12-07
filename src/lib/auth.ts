import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { db } from "./db";

const COOKIE = "staf_ai_sesi";
const SESSION_HOURS = 12;

function secret(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) {
    throw new Error("SESSION_SECRET dalam .env mesti sekurang-kurangnya 32 aksara.");
  }
  return new TextEncoder().encode(s);
}

// Had cubaan log masuk yang gagal (dalam memori): 5 kali gagal = disekat 15 minit.
const failures = new Map<string, { count: number; until: number }>();

export function loginBlocked(key: string): number {
  const f = failures.get(key);
  if (f && f.until > Date.now()) return Math.ceil((f.until - Date.now()) / 60000);
  return 0;
}

export function recordLoginFailure(key: string) {
  const f = failures.get(key) ?? { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= 5) {
    f.until = Date.now() + 15 * 60 * 1000;
    f.count = 0;
  }
  failures.set(key, f);
}

export function clearLoginFailures(key: string) {
  failures.delete(key);
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Kata laluan yang ditukar melalui halaman Tetapan disimpan dalam pangkalan data, bersama salinan
// MASTER_PASSWORD_HASH (.env) pada masa itu. Jika .env kemudian diubah (cth lupa kata laluan dan jana
// hash baru), nilai .env yang baharu digunakan semula.
const KUNCI_HASH = "kata_laluan_hash";
const KUNCI_ENV = "kata_laluan_env";

function envHash(): string {
  return process.env.MASTER_PASSWORD_HASH || "";
}

function activeHash(): string {
  const rows = db()
    .prepare("SELECT kunci, nilai FROM tetapan WHERE kunci IN (?, ?)")
    .all(KUNCI_HASH, KUNCI_ENV) as { kunci: string; nilai: string }[];
  const m = Object.fromEntries(rows.map((r) => [r.kunci, r.nilai]));
  if (m[KUNCI_HASH] && m[KUNCI_ENV] === envHash()) return m[KUNCI_HASH];
  return envHash();
}

export function masterUsername(): string {
  return process.env.MASTER_USERNAME || "master";
}

export async function setMasterPassword(password: string) {
  const hash = await bcrypt.hash(password, 12);
  const stmt = db().prepare(
    "INSERT INTO tetapan (kunci, nilai) VALUES (?, ?) ON CONFLICT(kunci) DO UPDATE SET nilai = excluded.nilai",
  );
  db().transaction(() => {
    stmt.run(KUNCI_HASH, hash);
    stmt.run(KUNCI_ENV, envHash());
  })();
}

export async function checkCredentials(username: string, password: string): Promise<boolean> {
  const expectedUser = masterUsername();
  const userOk = safeEqual(username, expectedUser);
  const hash = activeHash();
  let passOk = false;
  if (hash) {
    passOk = await bcrypt.compare(password, hash);
  } else if (process.env.MASTER_PASSWORD) {
    passOk = safeEqual(password, process.env.MASTER_PASSWORD);
  }
  return userOk && passOk;
}

export async function createSession(username: string) {
  const token = await new SignJWT({ sub: username })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: SESSION_HOURS * 3600,
  });
}

export async function getSessionUser(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

/** Untuk route API: pulangkan Response 401 jika belum log masuk, atau null jika OK. */
export async function requireApiAuth(): Promise<Response | null> {
  const user = await getSessionUser();
  if (!user) return Response.json({ ralat: "Sila log masuk semula." }, { status: 401 });
  return null;
}
