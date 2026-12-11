import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { constants as sqlite } from "node:sqlite";
import { DATABASE_ID, privateRoot } from "./export-d1-backup.mjs";
import { readBounded,publishLocalDatabase } from "./d1-local-restore.mjs";
import { migrationSetSha256 } from "./d1-backup-schema.mjs";

// The local SQLite rehearsal reads the dump into memory. Larger dumps need a
// separate reviewed streaming import; never truncate one to pass validation.
const MAX_LOCAL_DUMP = 128 * 1024 * 1024;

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
  return publishLocalDatabase(folder,"restored.sqlite",db=>{
    db.setAuthorizer(restrictDump);
    try { db.exec(new TextDecoder("utf-8", {fatal:true}).decode(dump)); }
    finally { db.setAuthorizer(null); }
  },{backupSha256:manifest.sha256,byteLength:manifest.byteLength,started});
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
