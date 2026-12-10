import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../../cloudflare/worker/index.js";

const schema = readFileSync(new URL("../../cloudflare/migrations/0001_initial.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0008_public_botanical_profiles.sql", import.meta.url), "utf8");
export const NOW = "2026-11-13T10:00:00.000Z";

// Real SQLite parser/constraints with an adapter for D1 prepare/bind/all/first.
// Native D1 runtime parity remains a separate verification obligation.
export function syntheticDatabase() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  sql.exec(schema);
  const db = {
    prepare(query) {
      const statement = sql.prepare(query);
      return {
        bind(...args) {
          return {
            async all() { return { success: true, results: statement.all(...args) }; },
            async first() { return statement.get(...args) ?? null; }
          };
        }
      };
    }
  };
  return { sql, db, close: () => sql.close() };
}

export function seed(db, count) {
  const taxonomy = db.prepare(`INSERT INTO taxa
    (id, kind, name, name_key, scientific_name, created_at, updated_at)
    VALUES (?, 'species', ?, ?, ?, ?, ?)`);
  const reservations = db.prepare(`INSERT INTO specimen_code_reservations
    (code, specimen_id, reserved_at) VALUES (?, ?, ?)`);
  const specimens = db.prepare(`INSERT INTO specimens
    (id, taxon_id, code, internal_notes, source_details, private_location, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const published = db.prepare(`INSERT INTO public_listings
    (specimen_id, summary, photo_url, published_at, updated_at) VALUES (?, ?, ?, ?, ?)`);
  taxonomy.run("taxon-1", "Pianta fittizia", "pianta fittizia", null, NOW, NOW);
  for (let i = 0; i < count; i++) {
    const id = `plant-${String(i).padStart(3, "0")}`;
    const code = `T${String(i).padStart(5, "0")}`;
    const timestamp = new Date(Date.parse(NOW) - Math.floor(i / 2) * 1000).toISOString();
    reservations.run(code, id, NOW);
    specimens.run(id, "taxon-1", code, "RISERVATO", "PROVENIENZA SEGRETA", "POSIZIONE SEGRETA", NOW, NOW);
    published.run(id, "Descrizione pubblica", "https://example.test/photo.jpg", timestamp, NOW);
  }
}

export async function request(url, env, init) {
  const response = await worker.fetch(new Request(`https://piantee.example.test${url}`, init), env);
  return { status: response.status, headers: response.headers, body: await response.json() };
}
