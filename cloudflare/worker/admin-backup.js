import { normalizedSchema } from "./d1-schema-tokens.js";
import { BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, BACKUP_SCHEMA_SHA256, BACKUP_SCHEMA_OBJECTS, BACKUP_TABLES,
  MAX_BACKUP_TABLE_ROWS, MAX_BACKUP_TABLE_BYTES, MAX_BACKUP_PAYLOAD_BYTES,
  MAX_BACKUP_FILE_BYTES, BACKUP_SCHEMA_QUERY, backupTableQuery } from "./backup-contract.js";

export class BackupTooLarge extends Error {}

async function digest(value) {
  const bytes = new TextEncoder().encode(value);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function readAdminBackup(db) {
  return captureBotanicalBackup(db);
}

// Internal snapshot helper, not a configurable HTTP export. The photo
// candidate supplies an additional schema verifier and read-only statements.
export async function captureBotanicalBackup(db,{verifySchema,additional=[]}={}) {
  const startedAt = new Date().toISOString();
  // D1 batch runs all statements in one SQLite transaction. Independent page
  // reads could mix a receipt or publication with a different committed state.
  const results = await db.readBatch([db.prepare(BACKUP_SCHEMA_QUERY),
    db.prepare("SELECT count(*) AS n FROM recovery_write_grant"),
    ...BACKUP_TABLES.map(table => db.prepare(backupTableQuery(table))),...additional]);
  const capturedAt = new Date().toISOString();
  if (!Array.isArray(results) || results.length !== BACKUP_TABLES.length+2+additional.length ||
      results.some(result => result?.success !== true || !Array.isArray(result.results)))
    throw new Error("backup_query_failed");
  const schema = results[0].results;
  let schemaMetadata={schemaVersion:BACKUP_SCHEMA_VERSION,schemaSha256:BACKUP_SCHEMA_SHA256};
  if(verifySchema) schemaMetadata=await verifySchema(schema);
  else if (schema.length !== BACKUP_SCHEMA_OBJECTS || await digest(JSON.stringify(normalizedSchema(schema))) !== BACKUP_SCHEMA_SHA256)
    throw new Error("backup_schema_mismatch");
  if (results[1].results.length !== 1 || results[1].results[0]?.n !== 0)
    throw new Error("backup_write_grant_present");
  const parts = [];
  let bytes = 0;
  for (const [index, table] of BACKUP_TABLES.entries()) {
    const rows = results[index+2].results;
    const row = rows[0];
    if (rows.length !== 1 || !Number.isSafeInteger(row?.n) || row.n < 0 ||
        !Number.isSafeInteger(row.bytes) || row.bytes < 2 || row.valid !== row.n)
      throw new Error("backup_invalid_rows");
    if (row.n > MAX_BACKUP_TABLE_ROWS || row.bytes > MAX_BACKUP_TABLE_BYTES)
      throw new BackupTooLarge();
    if (typeof row.payload !== "string" || !row.payload.startsWith("[") || !row.payload.endsWith("]") ||
        (row.n === 0) !== (row.payload === "[]"))
      throw new Error("backup_invalid_payload");
    bytes += new TextEncoder().encode(row.payload).length;
    if (bytes > MAX_BACKUP_PAYLOAD_BYTES) throw new BackupTooLarge();
    parts.push(JSON.stringify({name:table.name,count:row.n}).slice(0,-1)+',"rows":'+row.payload+"}");
  }
  const header = JSON.stringify({schemaVersion:schemaMetadata.schemaVersion,schemaSha256:schemaMetadata.schemaSha256,
    startedAt,capturedAt,sessionsIncluded:false});
  const payload = header.slice(0,-1)+',"tables":['+parts.join(",")+"]}";
  if (new TextEncoder().encode(payload).length > MAX_BACKUP_PAYLOAD_BYTES) throw new BackupTooLarge();
  const body = JSON.stringify({format:BACKUP_FORMAT,sha256:await digest(payload),payload});
  if (new TextEncoder().encode(body).length > MAX_BACKUP_FILE_BYTES) throw new BackupTooLarge();
  return {...(additional.length?{additional:results.slice(BACKUP_TABLES.length+2),schemaMetadata}:{}),body,filename:"piantee-backup-"+capturedAt.replace(/[:.]/g,"-")+".json"};
}
