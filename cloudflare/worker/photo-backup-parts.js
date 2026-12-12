// Bounded binary reads for the candidate backup protocol. The caller must
// authenticate and bind the manifest revision before exposing this to HTTP.
// This is not a public image endpoint or a complete backup export.
export const PHOTO_BACKUP_PART_BYTES=65536;
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HEX=/^[0-9A-F]+$/;

export async function readPhotoBackupPart(db,{id,version,revision,variant,offset}) {
  if(typeof id!=="string"||!ID.test(id)||!Number.isSafeInteger(version)||version<1||
    !Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(offset)||offset<0||
    offset%PHOTO_BACKUP_PART_BYTES!==0||!["image","thumbnail"].includes(variant))
    throw new Error("invalid_photo_backup_part");
  // Select only the requested range: full BLOBs can inflate several times
  // when D1 serializes them as JSON arrays. Revision and photo identity are
  // checked in the same statement as the range, not a preliminary read.
  const column=variant==="image"?"image":"thumbnail";
  const hashColumn=variant==="image"?"sha256":"thumb_sha256";
  const row=await db.prepare(`SELECT length(p.${column}) AS size,p.${hashColumn} AS sha256,
    hex(substr(p.${column},?,?)) AS data
    FROM specimen_photos p JOIN specimen_photo_budget b ON b.id=1
    WHERE p.id=? AND p.version=? AND b.revision=? AND length(p.${column})>?`)
    .bind(offset+1,PHOTO_BACKUP_PART_BYTES,id,version,revision,offset).first();
  if(!row)throw new Error("photo_backup_snapshot_changed");
  const count=Math.min(PHOTO_BACKUP_PART_BYTES,row.size-offset);
  if(!Number.isSafeInteger(row.size)||row.size<1||row.size>(variant==="image"?1400000:80000)||
    !Number.isSafeInteger(count)||count<=0||typeof row.data!=="string"||row.data.length!==count*2||
    !HEX.test(row.data)||typeof row.sha256!=="string"||! /^[0-9a-f]{64}$/.test(row.sha256))
    throw new Error("invalid_photo_backup_data");
  return {id,version,revision,variant,offset,size:row.size,sha256:row.sha256,data:row.data};
}
