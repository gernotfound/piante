import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Miniflare } from "miniflare";
import {applyPhotoCandidate} from "./photo-candidate-fixture.js";
import {applyOptionalTaxon} from "./optional-taxon-fixture.js";
import { requestEnvironment } from "../../cloudflare/worker/request-database.js";

const workerPath = fileURLToPath(new URL("../../cloudflare/worker/index.js", import.meta.url));
const schema = readFileSync(new URL("../../cloudflare/migrations/0001_initial.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0002_publication_version.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0003_specimen_measurements.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0004_cultivation_places.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0005_cultivation_events.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0006_specimen_inventory_state.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0007_cultivation_batches.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0008_public_botanical_profiles.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0009_owner_sessions.sql", import.meta.url), "utf8") + "\n" +
  readFileSync(new URL("../../cloudflare/migrations/0010_recovery_write_fence.sql", import.meta.url), "utf8");
const NOW = "2026-11-13T10:00:00.000Z";

function simulator({ withDb = true, owner = false, fetchMock, recoveryLock } = {}) {
  return new Miniflare({
    scriptPath: workerPath,
    modules: true,
    modulesRules: [{ type: "ESModule", include: ["**/*.js"] }],
    // The pinned stable workerd build supports dates up to 2026-08-06.
    compatibilityDate: "2026-08-06",
    ...(fetchMock ? { fetchMock } : {}),
    ...(withDb ? { d1Databases: { DB: "00000000-0000-4000-8000-000000000047" } } : {}),
    bindings: {
      ...(recoveryLock !== undefined ? { PIANTEE_RECOVERY_LOCK: recoveryLock } : {}),
      ...(owner ? {
      KINDE_ISSUER: "https://piantee-native.kinde.com",
      KINDE_SITE_ORIGIN: "https://piantee.example.test",
      KINDE_CLIENT_ID: "piantee-native",
      KINDE_CLIENT_SECRET: "synthetic-client-secret",
      KINDE_OWNER_SUB: "kp_native_owner12345",
      KINDE_SESSION_KEY: Buffer.alloc(32, 13).toString("base64url")
      } : {})
    }
  });
}

export async function setup(t, { withDb = true, owner = false, fetchMock, recoveryLock, withPhotos=true, withOptionalTaxon=withPhotos, withToleranceRanges=withOptionalTaxon } = {}) {
  const worker = simulator({ withDb, owner, fetchMock, recoveryLock });
  t.after(() => worker.dispose());
  if (!withDb) return { worker };
  const db = await worker.getD1Database("DB");
  // D1.exec interprets multiline statements as separate queries. Split only
  // the top-level DDL, leaving trigger bodies and multiline views intact.
  // Prepare each complete statement without modifying the source migration.
  const executable = schema.split(/\r?\n/)
    .filter(line => !line.trimStart().startsWith("--")).join("\n");
  const statements = executable.split(/(?=^(?:CREATE (?:TABLE|(?:UNIQUE )?INDEX|TRIGGER|VIEW)|ALTER TABLE|DROP VIEW)\b)/gm)
    .map(statement => statement.trim()).filter(Boolean);
  assert.equal(statements.length, 123, "Review the loader when the migration set changes");
  assert.ok(statements.every(statement => /^(?:CREATE (?:TABLE|(?:UNIQUE )?INDEX|TRIGGER|VIEW)|ALTER TABLE|DROP VIEW)\b/.test(statement)
    && statement.endsWith(";")), "Unexpected SQL in initial migration");
  const applied = await db.batch(statements.map(statement =>
    db.prepare(statement.replace(/\r?\n/g, " "))));
  assert.equal(applied.length, statements.length);
  assert.ok(applied.every(result => result.success === true));
  if(withPhotos)await applyPhotoCandidate(db);
  if(withOptionalTaxon){
    assert.ok(withPhotos,"Schema 12 requires schema 11");
    await applyOptionalTaxon(db);
  }
  if(withToleranceRanges){
    assert.ok(withOptionalTaxon,"Schema 13 requires schema 12");
    const migration=readFileSync(new URL("../../cloudflare/migrations/0013_specimen_tolerance_ranges.sql",import.meta.url),"utf8");
    const statements=migration.split("\n").filter(line=>line.startsWith("ALTER TABLE "));
    assert.equal(statements.length,6);
    assert.ok((await db.batch(statements.map(sql=>db.prepare(sql)))).every(result=>result.success===true));
  }
  // Fixture SQL writes use the same guarded batch contract as the Worker.
  return { worker, db:requestEnvironment({DB:db}).DB, rawDb:db };
}

export async function get(worker, path, init) {
  const response = await worker.dispatchFetch("https://piantee.example.test" + path, init);
  return { status: response.status, headers: response.headers, body: await response.json() };
}

export async function ownerSessionCookie(db) {
  const now = Math.floor(Date.now() / 1000);
  const id = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const expires = now + 600;
  const hash = Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(id))).toString("hex");
  const registered = await db.prepare("INSERT INTO owner_sessions(session_hash,expires_at) VALUES (?,?)").bind(hash,expires).run();
  assert.equal(registered.success,true);
  const payload = Buffer.from(JSON.stringify({ purpose: "session",
    sub: "kp_native_owner12345", iat: now - 2, exp: expires, id })).toString("base64url");
  const key = await crypto.subtle.importKey("raw", Buffer.alloc(32, 13),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return "__Host-piantee_session=" + payload + "." + Buffer.from(sig).toString("base64url");
}

export async function seed(db) {
  const tables = [
    ["taxon-1", "Pianta_%!", "pianta-1", "Fruttifere"],
    ["taxon-2", "Pianta privata", "pianta-2", "SEGRETO"],
    ["taxon-3", "Seconda pianta", "pianta-3", "fruttifere"]
  ];
  const statements = [];
  for (let i = 0; i < tables.length; i++) {
    const [id, name, key, category] = tables[i];
    const specimenId = "plant-" + String(i + 1);
    const code = "T" + String(i + 1).padStart(5, "0");
    statements.push(
      db.prepare("INSERT INTO taxa (id,kind,name,name_key,category,created_at,updated_at) VALUES (?,'unverified',?,?,?,?,?)")
        .bind(id, name, key, category, NOW, NOW),
      db.prepare("INSERT INTO specimen_code_reservations (code,specimen_id,reserved_at) VALUES (?,?,?)")
        .bind(code, specimenId, NOW),
      db.prepare("INSERT INTO specimens (id,taxon_id,code,internal_notes,created_at,updated_at) VALUES (?,?,?,?,?,?)")
        .bind(specimenId, id, code, "NOTE_PRIVATE_CONFIDENTIAL", NOW, NOW)
    );
    if (i !== 1) {
      statements.push(
        db.prepare("INSERT INTO public_listings (specimen_id,summary,published_at,updated_at) VALUES (?,?,?,?)")
          .bind(specimenId, "Pubblicata", NOW, NOW)
      );
    }
  }
  const result = await db.batch(statements);
  assert.equal(result.length, statements.length);
  assert.ok(result.every(item => item.success === true));
}
