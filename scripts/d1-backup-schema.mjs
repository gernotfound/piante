import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";

export async function migrationSetSha256() {
  const migrations = new URL("../cloudflare/migrations/", import.meta.url);
  const names = (await readdir(migrations)).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
  if (!names.length) throw new Error("Migration set missing");
  const entries = [];
  for (const name of names) {
    entries.push([name, createHash("sha256").update(await readFile(new URL(name,migrations))).digest("hex")]);
  }
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}
