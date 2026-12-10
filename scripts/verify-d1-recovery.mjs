import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

const migrations = new URL("../cloudflare/migrations/", import.meta.url);

export function expectedRecoverySchema() {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys=ON");
    for (const name of readdirSync(migrations).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort()) {
      db.exec(readFileSync(new URL(name, migrations), "utf8"));
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function objects(db) {
  return db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
}

function checkDatabase(db, expected, label) {
  if (!isDeepStrictEqual(objects(db), expected)) throw new Error(label + ": schema diverso dalle migration");
  const integrity = db.prepare("PRAGMA integrity_check").all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== "ok") throw new Error(label + ": integrità non verificata");
  if (db.prepare("PRAGMA foreign_key_check").get()) throw new Error(label + ": chiavi esterne non valide");
}

function identifier(name) {
  return '"' + name.replaceAll('"', '""') + '"';
}

function rows(db, table, keys) {
  const statement = db.prepare("SELECT * FROM " + identifier(table) +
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
export function verifyRecovery(reference, candidate) {
  const expected = expectedRecoverySchema();
  try {
    const schema = objects(expected);
    checkDatabase(reference, schema, "Riferimento");
    checkDatabase(candidate, schema, "Candidato");
    const differences = [];
    for (const { name } of schema.filter(object => object.type === "table")) {
      if (name === "owner_sessions") {
        if (candidate.prepare("SELECT 1 FROM owner_sessions LIMIT 1").get()) differences.push(name);
        continue;
      }
      const keys = expected.prepare("PRAGMA table_info(" + identifier(name) + ")").all()
        .filter(column => column.pk).sort((a,b) => a.pk-b.pk).map(column => column.name);
      if (!keys.length) throw new Error("Tabella senza chiave primaria: " + name);
      if (!sameRows(reference, candidate, name, keys)) differences.push(name);
    }
    return differences;
  } finally {
    expected.close();
  }
}

function main() {
  const [referencePath, candidatePath, ...extra] = process.argv.slice(2);
  if (!referencePath || !candidatePath || extra.length) throw new Error("Uso: node scripts/verify-d1-recovery.mjs RIFERIMENTO.sqlite CANDIDATO.sqlite");
  if (realpathSync(referencePath) === realpathSync(candidatePath)) throw new Error("Servono due copie distinte");
  const reference = new DatabaseSync(referencePath, { readOnly: true });
  try {
    const candidate = new DatabaseSync(candidatePath, { readOnly: true });
    try {
      const differences = verifyRecovery(reference, candidate);
      if (differences.length) throw new Error("Riapertura non consentita: differenze in " + differences.join(", "));
      console.log("Schema, integrità, dati applicativi e registro sessioni verificati localmente.");
    } finally { candidate.close(); }
  } finally { reference.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); }
  catch {
    // SQLite errors can include SQL or record values. Only report controlled
    // table-level differences from the verifier; never print database errors.
    console.error("Verifica recovery non riuscita. Non riaprire il servizio.");
    process.exitCode = 1;
  }
}
