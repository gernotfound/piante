import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {basename,dirname,isAbsolute,join} from "node:path";
import {pathToFileURL} from "node:url";
import {isDeepStrictEqual} from "node:util";
import {privateRoot} from "./export-d1-backup.mjs";
import {readBounded,publishLocalDatabase} from "./d1-local-restore.mjs";
import {parseLogicalBackup,populateLogicalDatabase} from "./restore-piantee-backup.mjs";
import {validateBackup} from "./verify-d1-recovery.mjs";
import {inspectPhotoBackup,photoDigest,PHOTO_BACKUP_MAX_MANIFEST_BYTES,PHOTO_BACKUP_MAX_BYTES} from "../cloudflare/site/photo-backup-format.js";
import {verifyPhotoCandidateSchema,PHOTO_SCHEMA_ADDITION_SHA256} from "../cloudflare/worker/photo-backup-snapshot.js";

const migration=new URL("../cloudflare/schema-candidates/0011_specimen_photos.sql",import.meta.url);
const columns=["id","specimen_id","kind","is_public","taken_on","note","created_at","version","width","height","sha256",
  "image","thumb_width","thumb_height","thumb_sha256","thumbnail","byte_count"];
const fail=()=>{throw new Error("Backup fotografico non valido");};
const schema=db=>db.prepare("SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY type,name").all();

// Recheck byte accounting and publication on the restored database. The
// import temporarily removes triggers, so their presence alone is not proof.
export async function validatePhotoDatabase(db) {
  await verifyPhotoCandidateSchema(schema(db));
  if(db.prepare("PRAGMA database_list").all().some(row=>!["main","temp"].includes(row.name))||
    db.prepare("SELECT 1 FROM temp.sqlite_schema LIMIT 1").get()||
    db.prepare("SELECT 1 FROM main.owner_sessions LIMIT 1").get()||
    db.prepare("SELECT 1 FROM main.recovery_write_grant LIMIT 1").get()||
    db.prepare("PRAGMA main.foreign_key_check").get())fail();
  const integrity=db.prepare("PRAGMA main.integrity_check").all();
  if(integrity.length!==1||integrity[0].integrity_check!=="ok")fail();
  const budgets=db.prepare("SELECT id,bytes_used,photo_count,revision FROM main.specimen_photo_budget").all();
  if(budgets.length!==1||budgets[0].id!==1)fail();
  const totals=db.prepare("SELECT count(*) AS photo_count,coalesce(sum(byte_count),0) AS bytes_used,coalesce(sum(version),0) AS revision FROM main.specimen_photos").get();
  for(const name of ["photo_count","bytes_used","revision"])if(budgets[0][name]!==totals[name])fail();
  if(db.prepare("SELECT 1 FROM main.specimen_photos p WHERE p.is_public=1 AND NOT EXISTS (SELECT 1 FROM main.public_listings l WHERE l.specimen_id=p.specimen_id) LIMIT 1").get())fail();
  // Each row is bounded by the schema; do not aggregate image bytes.
  for(const row of db.prepare("SELECT image,sha256,thumbnail,thumb_sha256 FROM main.specimen_photos ORDER BY id").iterate()){
    if(await photoDigest(row.image)!==row.sha256||
      (row.thumbnail!==null&&await photoDigest(row.thumbnail)!==row.thumb_sha256))fail();
  }
}

export async function populatePhotoDatabase(db,backup) {
  const {manifest,readPhotos}=backup;
  if(manifest.start.photoSchemaSha256!==PHOTO_SCHEMA_ADDITION_SHA256)fail();
  // Reuse the reviewed logical import for the original schema, not DDL
  // supplied by the file. The candidate migration is additive only.
  const snapshot=parseLogicalBackup(Buffer.from(JSON.stringify(manifest.start.botanical)));
  populateLogicalDatabase(db,snapshot);
  validateBackup(db);
  db.exec(readFileSync(migration,"utf8"));
  await verifyPhotoCandidateSchema(schema(db));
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

// Candidate-only offline command. The source file stays unchanged; the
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
