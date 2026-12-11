import { createHash } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, open, rm, mkdtemp, link } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync, constants as sqlite } from "node:sqlite";
import { DATABASE_ID, privateRoot } from "./export-d1-backup.mjs";
import { validateBackup, recoverySchema } from "./verify-d1-recovery.mjs";
import { migrationSetSha256 } from "./d1-backup-schema.mjs";

// The local SQLite rehearsal reads the dump into memory. Larger dumps need a
// separate reviewed streaming import; never truncate one to pass validation.
const MAX_LOCAL_DUMP = 128 * 1024 * 1024;

// Validate and read the same opened file. The owner-only directory remains
// a prerequisite; never execute a dump directly from a shared writable path.
async function readBounded(path, maximum) {
  const file = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat();
    const entry = await lstat(path);
    if (!info.isFile() || !entry.isFile() || entry.isSymbolicLink() ||
        info.dev !== entry.dev || info.ino !== entry.ino || info.nlink !== 1)
      throw new Error("File backup non regolare");
    if (info.size > maximum) throw new Error("File backup troppo grande");
    const buffer = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await file.stat();
    if (offset !== info.size || after.size !== info.size || after.mtimeMs !== info.mtimeMs ||
        after.ctimeMs !== info.ctimeMs) throw new Error("File backup modificato durante la lettura");
    return buffer.subarray(0, offset);
  } finally { await file.close(); }
}

function restrictDump(action, arg1, arg2, databaseName) {
  if (databaseName && databaseName !== "main") return sqlite.SQLITE_DENY;
  if ([sqlite.SQLITE_CREATE_TEMP_INDEX, sqlite.SQLITE_CREATE_TEMP_TABLE, sqlite.SQLITE_CREATE_TEMP_TRIGGER,
    sqlite.SQLITE_CREATE_TEMP_VIEW, sqlite.SQLITE_DROP_TEMP_INDEX, sqlite.SQLITE_DROP_TEMP_TABLE,
    sqlite.SQLITE_DROP_TEMP_TRIGGER, sqlite.SQLITE_DROP_TEMP_VIEW].includes(action)) return sqlite.SQLITE_DENY;
  if (action === sqlite.SQLITE_ATTACH || action === sqlite.SQLITE_DETACH ||
      action === sqlite.SQLITE_CREATE_VTABLE || action === sqlite.SQLITE_DROP_VTABLE)
    return sqlite.SQLITE_DENY;
  if (action === sqlite.SQLITE_PRAGMA &&
      !["foreign_keys", "defer_foreign_keys"].includes(arg1?.toLowerCase()))
    return sqlite.SQLITE_DENY;
  if (action === sqlite.SQLITE_FUNCTION && arg2?.toLowerCase() === "load_extension")
    return sqlite.SQLITE_DENY;
  return sqlite.SQLITE_OK;
}

function validTimestamp(value) {
  return typeof value==="string" && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString()===value;
}

export async function restoreLocal(directory) {
  const started = performance.now();
  const folder = await privateRoot(directory);
  const manifestPath=join(folder,"manifest.json"), dumpPath=join(folder,"backup.sql");
  const manifest=JSON.parse((await readBounded(manifestPath,16384)).toString("utf8"));
  if(manifest.format!=="piantee-d1-export-v1" || manifest.databaseId!==DATABASE_ID ||
     manifest.compatibility!=="d1" || manifest.file!=="backup.sql" ||
     !/^[a-f0-9-]{1,256}$/.test(manifest.bookmark??"") ||
     !validTimestamp(manifest.startedAt) || !validTimestamp(manifest.capturedAt) ||
     Date.parse(manifest.capturedAt)<Date.parse(manifest.startedAt) ||
     !/^[a-f0-9]{64}$/.test(manifest.sha256??"") ||
     !Number.isSafeInteger(manifest.byteLength) || manifest.byteLength<=0) throw new Error("Manifest non valido");
  if(manifest.migrationSetSha256!==await migrationSetSha256()) throw new Error("Migration set diverso dal backup");
  if(manifest.byteLength>MAX_LOCAL_DUMP)
    throw new Error("Dump troppo grande per la verifica locale in memoria");
  const dump=await readBounded(dumpPath,MAX_LOCAL_DUMP);
  if(dump.length!==manifest.byteLength || createHash("sha256").update(dump).digest("hex")!==manifest.sha256)
    throw new Error("Dump alterato");
  // Only a trusted provider dump is executable SQL. The digest checks accidental
  // corruption, not provenance or the safety of arbitrary SQL from third parties.
  const path=join(folder,"restored.sqlite");
  // Publish only a closed, validated database. An interruption during import
  // must not leave a partially populated file under the final name.
  const stage=await mkdtemp(join(folder,".restore-"));
  const temporary=join(stage,"candidate.sqlite");
  let db, file;
  try {
    // The staging directory is exclusive. Keep the created descriptor through
    // validation and fsync instead of reopening the path after validation.
    file=await open(temporary,"wx+",0o600);
    db=new DatabaseSync(temporary,{enableForeignKeyConstraints:false,allowExtension:false});
    db.exec("PRAGMA trusted_schema=OFF");
    db.setAuthorizer(restrictDump);
    try { db.exec(new TextDecoder("utf-8", {fatal:true}).decode(dump)); }
    finally { db.setAuthorizer(null); }
    if(db.isTransaction) throw new Error("Transazione import incompleta");
    db.exec("PRAGMA foreign_keys=ON");
    validateBackup(db);
    const schema = recoverySchema(db);
    // A shareable report contains evidence of this isolated import, never row
    // values, session hashes, local paths, signed URLs or credentials.
    const evidence = {
      format: "piantee-d1-import-evidence-v1",
      backupSha256: manifest.sha256,
      byteLength: manifest.byteLength,
      schemaSha256: createHash("sha256").update(JSON.stringify(schema)).digest("hex"),
      schemaObjects: schema.length,
      tables: schema.filter(object => object.type === "table").length,
      counts: db.prepare("SELECT (SELECT count(*) FROM main.specimens) AS specimens, (SELECT count(*) FROM main.specimen_code_reservations) AS reserved_codes, (SELECT count(*) FROM main.public_listings) AS published, (SELECT count(*) FROM main.owner_sessions) AS sessions").get(),
      integrity: "ok", foreignKeys: "ok", invariants: "ok",
      reconciliation: "not_verified", liveRestore: "not_performed"
    };
    db.close(); db=undefined;
    await file.sync();
    await file.close(); file=undefined;
    // Same-directory hard link is exclusive; never replace an existing result.
    await link(temporary,path);
    return {path,evidence:{...evidence,importVerificationMs:Math.round(performance.now()-started)}};
  } finally {
    try { db?.close(); }
    finally {
      try { await file?.close(); } finally { await rm(stage,{recursive:true,force:true}); }
    }
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    const [directory,...extra]=process.argv.slice(2);
    if(!directory||extra.length)throw new Error("Uso: node scripts/restore-d1-backup.mjs CARTELLA_EXPORT");
    const {evidence}=await restoreLocal(directory);
    console.log("Import locale e integrità verificati; non autorizza la riapertura né prova la riconciliazione post-snapshot.");
    console.log(JSON.stringify(evidence,null,2));
  }catch{
    console.error("Import locale non verificato. Il dump originale resta invariato; non ripristinare in produzione.");
    process.exitCode=1;
  }
}
