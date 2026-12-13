import {captureBotanicalBackup} from "./admin-backup.js";
import {BACKUP_SCHEMA_OBJECTS,BACKUP_SCHEMA_SHA256} from "./backup-contract.js";
import {normalizedSchema,sqlTokens} from "./d1-schema-tokens.js";
import {PHOTO_BACKUP_BUDGET_SQL} from "./photo-backup-parts.js";
import {photoDigest,validatePhotoBackupStart} from "../site/photo-backup-format.js";

// Fingerprint only the added objects, separately from the verified schema 10.
// CI compares this constant against the actual candidate migration in SQLite
// and native D1, not a schema hash returned by an untrusted request.
const ADDED_NAMES=new Set(["idx_specimen_photos_cover","idx_specimen_photos_history","specimen_photo_budget","specimen_photos","recovery_guard_specimen_photo_budget_delete","recovery_guard_specimen_photo_budget_insert","recovery_guard_specimen_photo_budget_update","recovery_guard_specimen_photos_delete","recovery_guard_specimen_photos_insert","recovery_guard_specimen_photos_update","specimen_photo_budget_no_delete","specimen_photo_budget_no_insert","specimen_photo_budget_update","specimen_photos_insert","specimen_photos_insert_budget","specimen_photos_no_delete","specimen_photos_update","specimen_photos_update_budget","specimen_photos_withdraw","public_specimen_photos"]);
export const PHOTO_SCHEMA_ADDITION_SHA256="93f1cedc329a5a257312365a368abb1bf279721ab01fb017842493d91277fa7f";
// Schema 12 changes a base table, so its photo manifest pins the full DDL,
// not merely the additions to schema 10. CI reconstructs and checks it.
export const CLASSIFICATION_SCHEMA_VERSION=12;
export const CLASSIFICATION_SCHEMA_SHA256="1d5ac6e14171e1ea5797f2d1790a92869238020f19ceb1f051fe3a7d96bade3a";

export async function verifyPhotoCandidateSchema(schema) {
  const normalized=normalizedSchema(schema);
  const hash=rows=>photoDigest(new TextEncoder().encode(JSON.stringify(rows)));
  if(normalized.length===139){
    if(await hash(normalized)!==CLASSIFICATION_SCHEMA_SHA256)throw new Error("backup_schema_mismatch");
    return {schemaVersion:CLASSIFICATION_SCHEMA_VERSION,schemaSha256:CLASSIFICATION_SCHEMA_SHA256,photoSchemaSha256:CLASSIFICATION_SCHEMA_SHA256};
  }
  const added=normalized.filter(o=>ADDED_NAMES.has(o.name));
  // Migration 0011 changes exactly one projection in the original view.
  // Require the new token sequence and reconstruct the former projection
  // solely to compare every remaining token against the pinned schema 10.
  const projection=sqlTokens("COALESCE((SELECT '/api/v1/catalog/photos/' || p.id || '/' || p.version || '/thumbnail'\n           FROM specimen_photos AS p WHERE p.specimen_id=l.specimen_id AND p.kind='cover' AND p.is_public=1),l.photo_url) AS photo_url");
  const original=normalized.filter(o=>!ADDED_NAMES.has(o.name)).map(o=>{
    if(o.name!=="public_catalog")return o;
    const i=o.sql.findIndex((_,index)=>projection.every((t,k)=>o.sql[index+k]===t));
    if(i<0)throw new Error("backup_schema_mismatch");
    return {...o,sql:[...o.sql.slice(0,i),...sqlTokens("l.photo_url AS photo_url"),...o.sql.slice(i+projection.length)]};
  });
  if(original.length!==BACKUP_SCHEMA_OBJECTS||added.length!==ADDED_NAMES.size||
    await hash(original)!==BACKUP_SCHEMA_SHA256||await hash(added)!==PHOTO_SCHEMA_ADDITION_SHA256)
    throw new Error("backup_schema_mismatch");
  return {schemaVersion:10,schemaSha256:BACKUP_SCHEMA_SHA256,photoSchemaSha256:PHOTO_SCHEMA_ADDITION_SHA256};
}

export async function readPhotoBackupStart(db) {
  const snapshot=await captureBotanicalBackup(db,{
    verifySchema:verifyPhotoCandidateSchema,
    additional:[db.prepare(PHOTO_BACKUP_BUDGET_SQL)]
  });
  const rows=snapshot.additional[0].results;
  if(rows.length!==1)throw new Error("invalid_photo_backup_budget");
  const {revision,bytes_used:bytesUsed,photo_count:photoCount}=rows[0];
  const start={botanical:JSON.parse(snapshot.body),revision,bytesUsed,photoCount,
    photoSchemaSha256:snapshot.schemaMetadata.photoSchemaSha256};
  await validatePhotoBackupStart(start);
  return start;
}
