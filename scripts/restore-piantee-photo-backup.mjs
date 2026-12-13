import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {basename,dirname,isAbsolute,join} from "node:path";
import {pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {privateRoot} from "./export-d1-backup.mjs";
import {readBounded,publishLocalDatabase} from "./d1-local-restore.mjs";
import {parseLogicalBackup,populateLogicalDatabase} from "./restore-piantee-backup.mjs";
import {validateBackup} from "./verify-d1-recovery.mjs";
import {inspectPhotoBackup,PHOTO_BACKUP_MAX_MANIFEST_BYTES,PHOTO_BACKUP_MAX_BYTES} from "../cloudflare/site/photo-backup-format.js";
import {verifyPhotoCandidateSchema,PHOTO_SCHEMA_ADDITION_SHA256,CLASSIFICATION_SCHEMA_VERSION,CLASSIFICATION_SCHEMA_SHA256,TOLERANCE_SCHEMA_VERSION,TOLERANCE_SCHEMA_SHA256} from "../cloudflare/worker/photo-backup-snapshot.js";

const migration=new URL("../cloudflare/migrations/0011_specimen_photos.sql",import.meta.url);
const columns=["id","specimen_id","kind","is_public","taken_on","note","created_at","version","width","height","sha256",
  "image","thumb_width","thumb_height","thumb_sha256","thumbnail","byte_count"];
const fail=()=>{throw new Error("Backup fotografico non valido");};
const schema=db=>db.prepare("SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name").all();

// Recheck byte accounting and publication on the restored database. The
// import temporarily removes triggers, so their presence alone is not proof.
export async function validatePhotoDatabase(db) {
  const contract=await verifyPhotoCandidateSchema(schema(db));
  validateBackup(db,{through:contract.schemaVersion===10?11:contract.schemaVersion});
  if(db.prepare("SELECT 1 FROM main.owner_sessions LIMIT 1").get())fail();
}

export async function populatePhotoDatabase(db,backup) {
  const {manifest,readPhotos}=backup;
  const fingerprint=manifest.start.photoSchemaSha256;
  if(![PHOTO_SCHEMA_ADDITION_SHA256,CLASSIFICATION_SCHEMA_SHA256,TOLERANCE_SCHEMA_SHA256].includes(fingerprint))fail();
  const current=fingerprint!==PHOTO_SCHEMA_ADDITION_SHA256;
  const contract=current?{schemaVersion:fingerprint===TOLERANCE_SCHEMA_SHA256?TOLERANCE_SCHEMA_VERSION:CLASSIFICATION_SCHEMA_VERSION,schemaSha256:fingerprint}:{};
  // Reconstruct from the exact reviewed schema declared by the backup.
  // Schema 12 already includes the photo tables; schema 11's original
  // botanical snapshot is the schema 10 projection with the additive photo DDL.
  const snapshot=parseLogicalBackup(Buffer.from(JSON.stringify(manifest.start.botanical)),contract);
  populateLogicalDatabase(db,snapshot,contract);
  if(!current){
    validateBackup(db,{through:10});
    db.exec(readFileSync(migration,"utf8"));
  }
  const verified=await verifyPhotoCandidateSchema(schema(db));
  if(verified.photoSchemaSha256!==fingerprint)fail();
  const triggers=db.prepare("SELECT name,sql FROM main.sqlite_schema WHERE type='trigger' AND tbl_name IN ('specimen_photos','specimen_photo_budget') ORDER BY name").all();
  db.exec("BEGIN; PRAGMA defer_foreign_keys=ON");
  try{
    for(const trigger of triggers)db.exec('DROP TRIGGER "'+trigger.name.replaceAll('"','""')+'"');
    const insert=db.prepare("INSERT INTO main.specimen_photos ("+columns.join(",")+") VALUES ("+columns.map(()=>"?").join(",")+")");
    const read=db.prepare("SELECT "+columns.join(",")+" FROM main.specimen_photos WHERE id=?");
    let count=0;
    for await(const {row,image,thumbnail} of readPhotos()){
      const values={...row,image,thumbnail};
      insert.run(...columns.map(name=>values[name]));
      const stored=read.get(row.id);
      if(!stored||!isDeepStrictEqual(columns.map(name=>stored[name]),columns.map(name=>values[name])))fail();
      count++;
    }
    if(count!==manifest.start.photoCount)fail();
    const {bytesUsed,revision,photoCount}=manifest.start;
    if(db.prepare("UPDATE main.specimen_photo_budget SET bytes_used=?,revision=?,photo_count=? WHERE id=1").run(bytesUsed,revision,photoCount).changes!==1)fail();
    for(const trigger of triggers)db.exec(trigger.sql);
    await validatePhotoDatabase(db);
    db.exec("COMMIT");
  }catch(error){if(db.isTransaction)db.exec("ROLLBACK");throw error;}
}

// Offline command. The source file stays unchanged; the
// existing exclusive staging/publish primitive never exposes partial results.
export async function restorePhotoBackup(filePath){
  const started=performance.now();
  if(typeof filePath!=="string"||!isAbsolute(filePath)||!basename(filePath).endsWith(".piantee"))fail();
  const folder=await privateRoot(dirname(filePath)),name=basename(filePath);
  const bytes=await readBounded(join(folder,name),PHOTO_BACKUP_MAX_BYTES+PHOTO_BACKUP_MAX_MANIFEST_BYTES+256);
  const backup=await inspectPhotoBackup(new Blob([bytes]));
  return publishLocalDatabase(folder,name+".restored.sqlite",db=>populatePhotoDatabase(db,backup),{
    backupSha256:createHash("sha256").update(bytes).digest("hex"),byteLength:bytes.length,started,validate:validatePhotoDatabase
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [file,...extra]=process.argv.slice(2);
    if(!file||extra.length)fail();
    const {evidence}=await restorePhotoBackup(file);
    console.log("Backup fotografico ricostruito e verificato in isolamento. Nessun restore live o riconciliazione attestati.");
    console.log(JSON.stringify(evidence,null,2));
  }catch{
    console.error("Import fotografico non verificato. Il file originale resta invariato; non ripristinare in produzione.");
    process.exitCode=1;
  }
}
