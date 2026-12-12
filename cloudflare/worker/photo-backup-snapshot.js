import {captureBotanicalBackup} from "./admin-backup.js";
import {BACKUP_SCHEMA_OBJECTS,BACKUP_SCHEMA_SHA256} from "./backup-contract.js";
import {normalizedSchema} from "./d1-schema-tokens.js";
import {PHOTO_BACKUP_BUDGET_SQL} from "./photo-backup-parts.js";
import {photoDigest,validatePhotoBackupStart} from "../site/photo-backup-format.js";

// Fingerprint only the added objects, separately from the verified schema 10.
// CI compares this constant against the actual candidate migration in SQLite
// and native D1, not a schema hash returned by an untrusted request.
const ADDED_NAMES=new Set(["idx_specimen_photos_cover","idx_specimen_photos_history","specimen_photo_budget","specimen_photos","recovery_guard_specimen_photo_budget_delete","recovery_guard_specimen_photo_budget_insert","recovery_guard_specimen_photo_budget_update","recovery_guard_specimen_photos_delete","recovery_guard_specimen_photos_insert","recovery_guard_specimen_photos_update","specimen_photo_budget_no_delete","specimen_photo_budget_no_insert","specimen_photo_budget_update","specimen_photos_insert","specimen_photos_insert_budget","specimen_photos_no_delete","specimen_photos_update","specimen_photos_update_budget","specimen_photos_withdraw","public_specimen_photos"]);
export const PHOTO_SCHEMA_ADDITION_SHA256="93f1cedc329a5a257312365a368abb1bf279721ab01fb017842493d91277fa7f";

export async function verifyPhotoCandidateSchema(schema) {
  const original=schema.filter(o=>!ADDED_NAMES.has(o.name));
  const added=schema.filter(o=>ADDED_NAMES.has(o.name));
  const hash=rows=>photoDigest(new TextEncoder().encode(JSON.stringify(normalizedSchema(rows))));
  if(original.length!==BACKUP_SCHEMA_OBJECTS||added.length!==ADDED_NAMES.size||
    await hash(original)!==BACKUP_SCHEMA_SHA256||await hash(added)!==PHOTO_SCHEMA_ADDITION_SHA256)
    throw new Error("backup_schema_mismatch");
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
    photoSchemaSha256:PHOTO_SCHEMA_ADDITION_SHA256};
  await validatePhotoBackupStart(start);
  return start;
}
