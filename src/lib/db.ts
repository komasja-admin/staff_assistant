import Database from "better-sqlite3";
import path from "path";
import { DATA_DIR } from "./paths";

declare global {
  // eslint-disable-next-line no-var
  var __stafAiDb: Database.Database | undefined;
}

function open(): Database.Database {
  const db = new Database(path.join(DATA_DIR, "staf-ai.db"));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS perbualan (
      id TEXT PRIMARY KEY,
      staf TEXT NOT NULL,
      tajuk TEXT NOT NULL,
      dicipta INTEGER NOT NULL,
      dikemaskini INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mesej (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      perbualan_id TEXT NOT NULL REFERENCES perbualan(id) ON DELETE CASCADE,
      peranan TEXT NOT NULL,
      kandungan TEXT NOT NULL,
      dicipta INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mesej_perbualan ON mesej(perbualan_id, id);
    CREATE TABLE IF NOT EXISTS rujukan (
      id TEXT PRIMARY KEY,
      staf TEXT NOT NULL,
      nama TEXT NOT NULL,
      fail_simpan TEXT NOT NULL,
      jenis TEXT NOT NULL,
      saiz INTEGER NOT NULL,
      teks TEXT NOT NULL,
      catatan TEXT NOT NULL DEFAULT '',
      dicipta INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS output (
      id TEXT PRIMARY KEY,
      perbualan_id TEXT,
      staf TEXT NOT NULL,
      nama TEXT NOT NULL,
      format TEXT NOT NULL,
      fail_simpan TEXT NOT NULL,
      saiz INTEGER NOT NULL,
      dicipta INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tetapan (
      kunci TEXT PRIMARY KEY,
      nilai TEXT NOT NULL
    );
  `);
  // Migrasi: bilangan halaman PDF (untuk bacaan visual).
  const cols = db.prepare("PRAGMA table_info(rujukan)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "halaman")) db.exec("ALTER TABLE rujukan ADD COLUMN halaman INTEGER");
  // Migrasi: bilangan aksara bermakna (tanpa penanda halaman) untuk kesan imbasan.
  if (!cols.some((c) => c.name === "bermakna")) db.exec("ALTER TABLE rujukan ADD COLUMN bermakna INTEGER");
  return db;
}

export function db(): Database.Database {
  if (!globalThis.__stafAiDb) globalThis.__stafAiDb = open();
  return globalThis.__stafAiDb;
}

export function newId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}
