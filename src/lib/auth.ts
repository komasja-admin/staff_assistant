import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import crypto from "crypto";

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

export async function checkCredentials(username: string, password: string): Promise<boolean> {
  const expectedUser = process.env.MASTER_USERNAME || "master";
  const userOk = safeEqual(username, expectedUser);
  const hash = process.env.MASTER_PASSWORD_HASH;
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
