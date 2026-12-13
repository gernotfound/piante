import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { invalidHistory } from "./verify-d1-history.mjs";
import { normalizedSchema } from "./d1-schema-tokens.mjs";
import { bulkEventCanonical, isBulkEventKind } from "../cloudflare/worker/admin-events.js";

class RecoveryError extends Error {}

const migrations = new URL("../cloudflare/migrations/", import.meta.url);

export function applyRecoverySchema(db,{through=Infinity}={}) {
  db.exec("PRAGMA foreign_keys=ON");
  for (const name of readdirSync(migrations).filter(name => /^\d{4}_.+\.sql$/.test(name)&&Number(name.slice(0,4))<=through).sort()) {
    const sql=readFileSync(new URL(name, migrations), "utf8");
    // 0012 defers foreign keys while rebuilding related tables. The local
    // loader must use a transaction, just as D1 does for its migration batch.
    if([12,13].includes(Number(name.slice(0,4)))&&!db.isTransaction){
      db.exec("BEGIN");
      try{db.exec(sql);if(db.prepare("PRAGMA foreign_key_check").get())throw new RecoveryError("Chiavi esterne non valide");db.exec("COMMIT");}
      catch(error){if(db.isTransaction)db.exec("ROLLBACK");throw error;}
    }else db.exec(sql);
  }
}

export function expectedRecoverySchema(options) {
  const db = new DatabaseSync(":memory:");
  try {
    applyRecoverySchema(db,options);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function recoverySchema(db) {
  return normalizedSchema(db.prepare("SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name").all());
}

function checkDatabase(db, expected, label) {
  // No temporary or attached schema may shadow the tables being verified.
  if (db.prepare("PRAGMA database_list").all().some(row => !["main", "temp"].includes(row.name)) ||
      db.prepare("SELECT 1 FROM temp.sqlite_schema LIMIT 1").get()) throw new RecoveryError(label + ": schema temporaneo o allegato non consentito");
  if (!isDeepStrictEqual(recoverySchema(db), expected)) throw new RecoveryError(label + ": schema diverso dalle migration");
  if (db.prepare("SELECT 1 FROM main.recovery_write_grant LIMIT 1").get()) throw new RecoveryError(label + ": grant di scrittura non vuoto");
  const integrity = db.prepare("PRAGMA main.integrity_check").all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") throw new RecoveryError(label + ": integrità non verificata");
  if (db.prepare("PRAGMA main.foreign_key_check").get()) throw new RecoveryError(label + ": chiavi esterne non valide");
  const invalid = invalidHistory(db);
  if (invalid) throw new RecoveryError(label + ": storico non coerente in " + invalid);
  checkBatchReceipts(db, label);
  // A restored dump may install the classification triggers after loading rows.
  if(expected.some(o=>o.name==="public_listing_classification_insert")&&
      db.prepare("SELECT 1 FROM main.public_listings l JOIN main.specimens s ON s.id=l.specimen_id WHERE s.taxon_id IS NULL LIMIT 1").get())
    throw new RecoveryError(label + ": pubblicazione priva di classificazione");
  if(expected.some(o=>o.name==="specimen_photos"&&o.type==="table"))checkPhotos(db,label);
}

// Restore can load rows before triggers; verify the photo invariants separately.
function checkPhotos(db,label){
  const fail=()=>{throw new RecoveryError(label+": archivio fotografico incoerente");};
  const budget=db.prepare("SELECT id,bytes_used,photo_count,revision FROM main.specimen_photo_budget").all();
  const totals=db.prepare("SELECT count(*) AS photo_count,coalesce(sum(byte_count),0) AS bytes_used,coalesce(sum(version),0) AS revision FROM main.specimen_photos").get();
  if(budget.length!==1||budget[0].id!==1||["photo_count","bytes_used","revision"].some(key=>budget[0][key]!==totals[key]))fail();
  if(db.prepare("SELECT 1 FROM main.specimen_photos p WHERE p.is_public=1 AND NOT EXISTS (SELECT 1 FROM main.public_listings l WHERE l.specimen_id=p.specimen_id) LIMIT 1").get())fail();
  for(const row of db.prepare("SELECT image,sha256,thumbnail,thumb_sha256 FROM main.specimen_photos ORDER BY id").iterate()){
    if(createHash("sha256").update(row.image).digest("hex")!==row.sha256||
      (row.thumbnail!==null&&createHash("sha256").update(row.thumbnail).digest("hex")!==row.thumb_sha256))fail();
  }
}

// Receipts are permanent and their referenced records must survive together.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const code = /^[A-HJ-NP-Z2-9]{6}$/;
function checkBatchReceipts(db, label) {
  // Dump import can install triggers after the rows. Recheck the disjoint
  // single-create/bulk-create identifiers enforced by migration 0007.
  if (db.prepare("SELECT 1 FROM main.cultivation_batches b JOIN main.specimens s ON s.id=b.id WHERE b.kind='specimens' LIMIT 1").get())
    throw new RecoveryError(label + ": identificativo condiviso tra esemplare e batch");
  const specimen = db.prepare("SELECT code,created_at FROM main.specimens WHERE id=?");
  const reservation = db.prepare("SELECT specimen_id,reserved_at FROM main.specimen_code_reservations WHERE code=?");
  const event = db.prepare("SELECT * FROM main.cultivation_events WHERE id=?");
  const seenSpecimens = new Set(), seenEvents = new Set();
  const fail = () => { throw new RecoveryError(label + ": ricevuta batch non coerente"); };
  for (const row of db.prepare("SELECT id,kind,receipt_json,request_digest,created_at FROM main.cultivation_batches").iterate()) {
    let receipt;
    try { receipt = JSON.parse(row.receipt_json); } catch { fail(); }
    const items = receipt?.items;
    if (!uuid.test(row.id) || receipt?.id !== row.id || !Array.isArray(items) ||
        items.length !== receipt.quantity || items.length < 2 || items.length > 20 ||
        items.some(item => !item || typeof item.id !== "string" || !uuid.test(item.id)) ||
        new Set(items.map(item => item.id)).size !== items.length) fail();
    if (row.kind === "specimens") {
      if (new Set(items.map(item => item.code)).size !== items.length) fail();
      for (const item of items) {
        const stored = specimen.get(item.id), reserved = reservation.get(item.code);
        if (seenSpecimens.has(item.id) || typeof item.code !== "string" || !code.test(item.code) || item.version !== 1 ||
            stored?.code !== item.code || stored.created_at !== row.created_at ||
            reserved?.specimen_id !== item.id || reserved.reserved_at !== row.created_at) fail();
        seenSpecimens.add(item.id);
      }
    } else {
      const targets = items.map(item => item.specimen_id);
      if (targets.some(target => typeof target !== "string") ||
          new Set(targets).size !== targets.length ||
          !isDeepStrictEqual(targets, [...targets].sort())) fail();
      for (const item of items) {
        const stored = event.get(item.id);
        // Original bulk events are immutable; unlike mutable specimens their
        // complete normalized request is still reconstructible from each row.
        if (seenEvents.has(item.id) || !stored || stored.specimen_id !== item.specimen_id ||
            !isBulkEventKind(stored.kind) || stored.created_at !== row.created_at ||
            stored.supersedes_id !== null || stored.voided !== 0 ||
            createHash("sha256").update(JSON.stringify(bulkEventCanonical(targets,stored))).digest("hex") !== row.request_digest) fail();
        seenEvents.add(item.id);
      }
    }
  }
}

// A single snapshot can be structurally valid but still omit newer commits.
export function validateBackup(db,options) {
  const expected = expectedRecoverySchema(options);
  try { checkDatabase(db, recoverySchema(expected), "Backup"); }
  finally { expected.close(); }
}

function identifier(name) {
  return '"' + name.replaceAll('"', '""') + '"';
}

function rows(db, table, keys) {
  const statement = db.prepare("SELECT * FROM main." + identifier(table) +
    " ORDER BY " + keys.map(key => identifier(key) + " COLLATE BINARY").join(","));
  statement.setReadBigInts(true);
  return statement.iterate();
}

function sameRows(reference, candidate, table, keys) {
  const a = rows(reference, table, keys), b = rows(candidate, table, keys);
  try {
    while (true) {
      const first = a.next(), second = b.next();
      if (first.done || second.done) return first.done === second.done;
      if (!isDeepStrictEqual(first.value, second.value)) return false;
    }
  } finally {
    a.return();
    b.return();
  }
}

// The reference must be the independently verified desired state, not the
// same old snapshot twice. Equality is deliberately stricter than a guessed
// merge: receipts, versions and withdrawn listings must not silently regress.
export function verifyRecovery(reference, candidate,options) {
  const expected = expectedRecoverySchema(options);
  try {
    const schema = recoverySchema(expected);
    checkDatabase(reference, schema, "Riferimento");
    checkDatabase(candidate, schema, "Candidato");
    const differences = [];
    for (const { name } of schema.filter(object => object.type === "table")) {
      if (name === "owner_sessions") {
        if (candidate.prepare("SELECT 1 FROM main.owner_sessions LIMIT 1").get()) differences.push(name);
        continue;
      }
      const keys = expected.prepare("PRAGMA table_info(" + identifier(name) + ")").all()
        .filter(column => column.pk).sort((a,b) => a.pk-b.pk).map(column => column.name);
      if (!keys.length) throw new RecoveryError("Tabella senza chiave primaria: " + name);
      if (!sameRows(reference, candidate, name, keys)) differences.push(name);
    }
    return differences;
  } finally {
    expected.close();
  }
}

function main() {
  const [referencePath, candidatePath, ...extra] = process.argv.slice(2);
  if (!referencePath || !candidatePath || extra.length) throw new RecoveryError("Uso: node scripts/verify-d1-recovery.mjs RIFERIMENTO.sqlite CANDIDATO.sqlite");
  const a = statSync(referencePath), b = statSync(candidatePath);
  if (!a.isFile() || !b.isFile() || realpathSync(referencePath) === realpathSync(candidatePath) ||
      (a.ino !== 0 && a.ino === b.ino && a.dev === b.dev)) throw new RecoveryError("Servono due file distinti");
  const reference = new DatabaseSync(referencePath, { readOnly: true });
  try {
    const candidate = new DatabaseSync(candidatePath, { readOnly: true });
    try {
      reference.exec("BEGIN");
      candidate.exec("BEGIN");
      const differences = verifyRecovery(reference, candidate);
      if (differences.length) throw new RecoveryError("Riapertura non consentita: differenze in " + differences.join(", "));
      console.log("Schema, integrità, dati applicativi e registro sessioni verificati localmente.");
    } finally { candidate.close(); }
  } finally { reference.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); }
  catch (error) {
    // SQLite errors can include SQL or record values. Never print raw errors.
    if (error instanceof RecoveryError) console.error(error.message);
    console.error("Verifica recovery non riuscita. Non riaprire il servizio.");
    process.exitCode = 1;
  }
}
