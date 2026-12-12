// Bounded binary reads for the candidate backup protocol. The caller must
// authenticate and bind the manifest revision before exposing this to HTTP.
// This is not a public image endpoint or a complete backup export.
import {PHOTO_BACKUP_PART_BYTES,PHOTO_ID,PHOTO_HASH,PHOTO_HEX,PHOTO_VARIANT_LIMITS} from "../site/photo-backup-format.js";
export {PHOTO_BACKUP_PART_BYTES};

export async function readPhotoBackupPart(db,{id,version,revision,variant,offset}) {
  if(typeof id!=="string"||!PHOTO_ID.test(id)||!Number.isSafeInteger(version)||version<1||
    !Number.isSafeInteger(revision)||revision<1||!Number.isSafeInteger(offset)||offset<0||
    offset%PHOTO_BACKUP_PART_BYTES!==0||!Object.hasOwn(PHOTO_VARIANT_LIMITS,variant))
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
  if(!Number.isSafeInteger(row.size)||row.size<1||row.size>PHOTO_VARIANT_LIMITS[variant]||
    !Number.isSafeInteger(count)||count<=0||typeof row.data!=="string"||row.data.length!==count*2||
    !PHOTO_HEX.test(row.data)||typeof row.sha256!=="string"||!PHOTO_HASH.test(row.sha256))
    throw new Error("invalid_photo_backup_data");
  return {id,version,revision,variant,offset,size:row.size,sha256:row.sha256,data:row.data};
}

const MANIFEST_PAGE_SIZE=100;

// Capture this revision and bytes_used in the same readBatch as the botanical
// snapshot. Subsequent metadata pages and chunks must all match the revision.
export const PHOTO_BACKUP_BUDGET_SQL="SELECT revision,bytes_used,photo_count FROM specimen_photo_budget WHERE id=1";

export async function readPhotoBackupPage(db,{revision,after=null}) {
  if(!Number.isSafeInteger(revision)||revision<0||(after!==null&&(typeof after!=="string"||!PHOTO_ID.test(after))))
    throw new Error("invalid_photo_backup_page");
  // A left join returns an explicit empty page, but never hides a changed
  // revision as an empty result. No BLOB column is returned by this query.
  const result=await db.prepare(`SELECT b.revision,b.bytes_used,p.id,p.specimen_id,p.kind,p.is_public,
    p.taken_on,p.note,p.created_at,p.version,p.width,p.height,p.sha256,p.thumb_width,p.thumb_height,p.thumb_sha256,
    p.image_bytes,p.thumb_bytes,p.byte_count
    FROM specimen_photo_budget b
    LEFT JOIN (SELECT id,specimen_id,kind,is_public,taken_on,note,created_at,version,width,height,sha256,
      thumb_width,thumb_height,thumb_sha256,length(image) AS image_bytes,length(thumbnail) AS thumb_bytes,byte_count
      FROM specimen_photos WHERE id>? ORDER BY id LIMIT ?) p ON 1=1
    WHERE b.id=1 AND b.revision=? ORDER BY p.id`)
    .bind(after??"",MANIFEST_PAGE_SIZE+1,revision).all();
  if(result?.success!==true||!Array.isArray(result.results)||result.results.length>MANIFEST_PAGE_SIZE+1)
    throw new Error("invalid_photo_backup_page_result");
  if(!result.results.length)throw new Error("photo_backup_snapshot_changed");
  const {bytes_used:bytesUsed}=result.results[0];
  if(!Number.isSafeInteger(bytesUsed)||bytesUsed<0||bytesUsed>250000000||
     result.results.some(row=>row.revision!==revision||row.bytes_used!==bytesUsed))
    throw new Error("invalid_photo_backup_page_result");
  if(result.results[0].id===null) {
    if(result.results.length!==1)throw new Error("invalid_photo_backup_page_result");
    return {revision,bytesUsed,items:[],nextCursor:null};
  }
  let previous=after??"";
  const items=[];
  for(const row of result.results) {
    const {id,specimen_id,kind,is_public,taken_on,note,created_at,version,width,height,sha256,
      thumb_width,thumb_height,thumb_sha256,image_bytes,thumb_bytes,byte_count}=row;
    if(typeof id!=="string"||!PHOTO_ID.test(id)||id<=previous||
       typeof specimen_id!=="string"||!specimen_id||specimen_id.length>96||
       !["cover","archive"].includes(kind)||![0,1].includes(is_public)||
       !Number.isSafeInteger(version)||version<1||
       !Number.isSafeInteger(width)||width<1||!Number.isSafeInteger(height)||height<1||
       Math.max(width,height)>(kind==="cover"?3840:1600)||
       !Number.isSafeInteger(image_bytes)||image_bytes<1||image_bytes>(kind==="cover"?1400000:200000)||
       typeof sha256!=="string"||!PHOTO_HASH.test(sha256)||
       !Number.isSafeInteger(byte_count)||byte_count!==image_bytes+(thumb_bytes??0)||
       (kind==="archive"&&(is_public!==0||thumb_bytes!==null||thumb_width!==null||thumb_height!==null||thumb_sha256!==null))||
       (kind==="cover"&&(!Number.isSafeInteger(thumb_bytes)||thumb_bytes<1||thumb_bytes>80000||
        !Number.isSafeInteger(thumb_width)||thumb_width<1||thumb_width>640||
        !Number.isSafeInteger(thumb_height)||thumb_height<1||thumb_height>640||
        typeof thumb_sha256!=="string"||!PHOTO_HASH.test(thumb_sha256)))||
       (taken_on!==null&&(typeof taken_on!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(taken_on)))||
       (note!==null&&(typeof note!=="string"||note.length>1000))||
       typeof created_at!=="string"||!created_at||created_at.length>40)
      throw new Error("invalid_photo_backup_metadata");
    items.push({id,specimen_id,kind,is_public,taken_on,note,created_at,version,width,height,sha256,
      thumb_width,thumb_height,thumb_sha256,image_bytes,thumb_bytes,byte_count});
    previous=id;
  }
  const hasMore=items.length>MANIFEST_PAGE_SIZE;
  if(hasMore)items.pop();
  return {revision,bytesUsed,items,nextCursor:hasMore?items.at(-1).id:null};
}
