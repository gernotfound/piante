import { createHash } from "node:crypto";
import { basename,dirname,isAbsolute,join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { privateRoot } from "./export-d1-backup.mjs";
import { readBounded,publishLocalDatabase } from "./d1-local-restore.mjs";
import { applyRecoverySchema,recoverySchema,validateBackup } from "./verify-d1-recovery.mjs";
import { BACKUP_FORMAT,BACKUP_SCHEMA_VERSION,BACKUP_SCHEMA_SHA256,backupTablesForSchema,
  MAX_BACKUP_TABLE_ROWS,MAX_BACKUP_TABLE_BYTES,MAX_BACKUP_PAYLOAD_BYTES,MAX_BACKUP_FILE_BYTES } from "../cloudflare/worker/backup-contract.js";

function hash(value){return createHash("sha256").update(value).digest("hex");}
function requireValid(value){if(!value)throw new Error("Backup logico non valido");}
function iso(value){return typeof value==="string"&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;}
function decode(value,type){
  if(value===null)return null;
  requireValid(typeof value==="string");
  if(type==="T")return value;
  if(type==="I"){
    requireValid(/^-?(?:0|[1-9][0-9]*)$/.test(value)&&value.length<=20);
    const n=BigInt(value);
    requireValid(n>=-9223372036854775808n&&n<=9223372036854775807n);
    return n;
  }
  requireValid(type==="R"&&/^-?(?:[0-9]+(?:\.[0-9]+)?)(?:e[+-]?[0-9]+)?$/i.test(value)&&value.length<=40);
  const number=Number(value);
  requireValid(Number.isFinite(number));
  return number;
}

export function parseLogicalBackup(bytes,{schemaVersion=BACKUP_SCHEMA_VERSION,schemaSha256=BACKUP_SCHEMA_SHA256}={}){
  const tables=backupTablesForSchema(schemaVersion);
  requireValid(bytes.length<=MAX_BACKUP_FILE_BYTES);
  const file=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  requireValid(file?.format===BACKUP_FORMAT&&typeof file.payload==="string"&&
    Buffer.byteLength(file.payload)<=MAX_BACKUP_PAYLOAD_BYTES&&hash(file.payload)===file.sha256);
  const snapshot=JSON.parse(file.payload);
  requireValid(snapshot?.schemaVersion===schemaVersion&&snapshot.schemaSha256===schemaSha256&&
    snapshot.sessionsIncluded===false&&iso(snapshot.startedAt)&&iso(snapshot.capturedAt)&&
    snapshot.startedAt<=snapshot.capturedAt&&Array.isArray(snapshot.tables)&&snapshot.tables.length===tables.length);
  for(const [i,table] of tables.entries()){
    const data=snapshot.tables[i];
    requireValid(data?.name===table.name&&Array.isArray(data.rows)&&
      Number.isSafeInteger(data.count)&&data.count===data.rows.length&&data.count<=MAX_BACKUP_TABLE_ROWS&&
      Buffer.byteLength(JSON.stringify(data.rows))<=MAX_BACKUP_TABLE_BYTES);
    for(const row of data.rows){
      requireValid(Array.isArray(row)&&row.length===table.columns.length);
      for(const [j,col] of table.columns.entries())decode(row[j],col.type);
    }
  }
  return snapshot;
}

export function populateLogicalDatabase(db,snapshot,{schemaVersion=BACKUP_SCHEMA_VERSION,schemaSha256=BACKUP_SCHEMA_SHA256}={}){
  const tables=backupTablesForSchema(schemaVersion);
  // Use only reviewed migration DDL and parameterized inserts into fixed tables.
  // Never run SQL supplied by a backup. Install historical/publication triggers
  // after loading rows so restored versions and timestamps cannot be incremented.
  requireValid(snapshot.schemaVersion===schemaVersion&&snapshot.schemaSha256===schemaSha256);
  applyRecoverySchema(db,{through:schemaVersion});
  requireValid(hash(JSON.stringify(recoverySchema(db)))===schemaSha256);
  const triggers=db.prepare("SELECT name,sql FROM main.sqlite_schema WHERE type='trigger' ORDER BY name").all();
  db.exec("BEGIN; PRAGMA defer_foreign_keys=ON");
  try{
    for(const trigger of triggers)db.exec('DROP TRIGGER "'+trigger.name.replaceAll('"','""')+'"');
    for(const [i,table] of tables.entries()){
      const insert=db.prepare("INSERT INTO main."+table.name+" ("+table.columns.map(c=>c.name).join(",")+") VALUES ("+
        table.columns.map(()=>"?").join(",")+")");
      for(const row of snapshot.tables[i].rows)insert.run(...row.map((value,j)=>decode(value,table.columns[j].type)));
    }
    for(const trigger of triggers)db.exec(trigger.sql);
    // Compare actual stored values, not the spelling produced by SQLite's
    // printf: different SQLite releases can serialize the same REAL differently.
    // Read INTEGERs as BigInt and quote TEXT in SQL to preserve embedded NULs
    // on bindings that otherwise truncate strings at the first NUL.
    for(const [i,table] of tables.entries()){
      const projection=table.columns.map(({name,type})=>type==="T"?"json_quote("+name+") AS "+name:name);
      const read=db.prepare("SELECT "+projection.join(",")+" FROM main."+table.name+
        " ORDER BY "+table.primaryKey.join(","));
      read.setReadBigInts(true);
      const rows=read.all(), source=snapshot.tables[i];
      requireValid(rows.length===source.count);
      for(const [j,row] of rows.entries()){
        const actual=table.columns.map(({name,type})=>type==="T"?JSON.parse(row[name]):row[name]);
        const expected=source.rows[j].map((value,k)=>decode(value,table.columns[k].type));
        requireValid(isDeepStrictEqual(actual,expected));
      }
    }
    requireValid(db.prepare("SELECT count(*) AS n FROM main.owner_sessions").get().n===0);
    requireValid(db.prepare("SELECT count(*) AS n FROM main.recovery_write_grant").get().n===0);
    db.exec("COMMIT");
  }catch(error){if(db.isTransaction)db.exec("ROLLBACK");throw error;}
}

export async function restoreLogicalBackup(filePath){
  const started=performance.now();
  requireValid(typeof filePath==="string"&&isAbsolute(filePath)&&basename(filePath).endsWith(".json"));
  const folder=await privateRoot(dirname(filePath)),name=basename(filePath);
  const bytes=await readBounded(join(folder,name),MAX_BACKUP_FILE_BYTES);
  const snapshot=parseLogicalBackup(bytes);
  return publishLocalDatabase(folder,name+".restored.sqlite",db=>populateLogicalDatabase(db,snapshot),
    {backupSha256:hash(bytes),byteLength:bytes.length,started,validate:db=>validateBackup(db,{through:BACKUP_SCHEMA_VERSION})});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [file,...extra]=process.argv.slice(2);
    requireValid(file&&!extra.length);
    const {evidence}=await restoreLogicalBackup(file);
    console.log("Backup logico ricostruito e verificato in isolamento. Nessun restore live o riconciliazione attestati.");
    console.log(JSON.stringify(evidence,null,2));
  }catch{
    console.error("Import locale non verificato. Il file originale resta invariato; non ripristinare in produzione.");
    process.exitCode=1;
  }
}
