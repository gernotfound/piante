import { createHash } from "node:crypto";
import { readFile, realpath, open, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { DATABASE_ID, privateRoot } from "./export-d1-backup.mjs";
import { validateBackup } from "./verify-d1-recovery.mjs";
import { migrationSetSha256 } from "./d1-backup-schema.mjs";

// The local SQLite rehearsal reads the dump into memory. Larger dumps need a
// separate reviewed streaming import; never truncate one to pass validation.
const MAX_LOCAL_DUMP = 128 * 1024 * 1024;

export async function restoreLocal(directory) {
  const folder = await privateRoot(directory);
  const manifestPath=join(folder,"manifest.json"), dumpPath=join(folder,"backup.sql");
  for (const path of [manifestPath,dumpPath]) {
    if(await realpath(path)!==path || !(await stat(path)).isFile()) throw new Error("File backup non regolare");
  }
  if((await stat(manifestPath)).size>16384) throw new Error("Manifest troppo grande");
  const manifest=JSON.parse(await readFile(manifestPath,"utf8"));
  if(manifest.format!=="piantee-d1-export-v1" || manifest.databaseId!==DATABASE_ID ||
     manifest.compatibility!=="d1" || manifest.file!=="backup.sql" ||
     !/^[a-f0-9]{64}$/.test(manifest.sha256??"") ||
     !Number.isSafeInteger(manifest.byteLength) || manifest.byteLength<=0) throw new Error("Manifest non valido");
  if(manifest.migrationSetSha256!==await migrationSetSha256()) throw new Error("Migration set diverso dal backup");
  if(manifest.byteLength>MAX_LOCAL_DUMP || (await stat(dumpPath)).size>MAX_LOCAL_DUMP)
    throw new Error("Dump troppo grande per la verifica locale in memoria");
  const dump=await readFile(dumpPath);
  if(dump.length!==manifest.byteLength || createHash("sha256").update(dump).digest("hex")!==manifest.sha256)
    throw new Error("Dump alterato");
  // Only a trusted provider dump is executable SQL. The digest checks accidental
  // corruption, not provenance or the safety of arbitrary SQL from third parties.
  const path=join(folder,"restored.sqlite");
  const file=await open(path,"wx",0o600);
  await file.close();
  let db;
  try {
    db=new DatabaseSync(path,{enableForeignKeyConstraints:false,allowExtension:false});
    db.exec(dump.toString("utf8"));
    if(db.isTransaction) throw new Error("Transazione import incompleta");
    db.exec("PRAGMA foreign_keys=ON");
    validateBackup(db);
    db.close(); db=undefined;
    return path;
  } catch(error) {
    db?.close();
    await rm(path,{force:true});
    throw error;
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    const [directory,...extra]=process.argv.slice(2);
    if(!directory||extra.length)throw new Error("Uso: node scripts/restore-d1-backup.mjs CARTELLA_EXPORT");
    await restoreLocal(directory);
    console.log("Import locale e integrità verificati; non autorizza la riapertura né prova la riconciliazione post-snapshot.");
  }catch{
    console.error("Import locale non verificato. Il dump originale resta invariato; non ripristinare in produzione.");
    process.exitCode=1;
  }
}
