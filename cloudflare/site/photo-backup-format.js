// Shared wire contract for bounded photo backup. No secrets or network side effects.
export const PHOTO_BACKUP_PART_BYTES=65536;
export const PHOTO_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const PHOTO_HASH=/^[0-9a-f]{64}$/;
export const PHOTO_HEX=/^[0-9A-F]+$/;
export const PHOTO_VARIANT_LIMITS=Object.freeze({image:1400000,thumbnail:80000});

export async function photoDigest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
}

export async function restorePhotoVariant(descriptor,readPart) {
  const {id,version,revision,variant,size,sha256}=descriptor??{};
  if(typeof id!=="string"||!PHOTO_ID.test(id)||!Number.isSafeInteger(version)||version<1||
      !Number.isSafeInteger(revision)||revision<1||!Object.hasOwn(PHOTO_VARIANT_LIMITS,variant)||
      !Number.isSafeInteger(size)||size<1||size>PHOTO_VARIANT_LIMITS[variant]||
      typeof sha256!=="string"||!PHOTO_HASH.test(sha256)||typeof readPart!=="function")
    throw new Error("invalid_photo_backup_descriptor");
  // A single variant is bounded, so verification never needs to hold the
  // entire photo archive in memory. The caller must commit the complete file
  // only after every variant and the botanical snapshot have been verified.
  const bytes=new Uint8Array(size);
  for(let offset=0;offset<size;offset+=PHOTO_BACKUP_PART_BYTES) {
    const part=await readPart({id,version,revision,variant,offset});
    const count=Math.min(PHOTO_BACKUP_PART_BYTES,size-offset);
    if(!part||part.id!==id||part.version!==version||part.revision!==revision||
       part.variant!==variant||part.offset!==offset||part.size!==size||part.sha256!==sha256||
       typeof part.data!=="string"||part.data.length!==count*2||!PHOTO_HEX.test(part.data))
      throw new Error("invalid_photo_backup_part");
    if(typeof Uint8Array.fromHex==="function")bytes.set(Uint8Array.fromHex(part.data),offset);
    else for(let i=0;i<count;i++){
      // PHOTO_HEX already rejected every character outside uppercase hex.
      const a=part.data.charCodeAt(2*i),b=part.data.charCodeAt(2*i+1);
      bytes[offset+i]=((a<=57?a-48:a-55)<<4)|(b<=57?b-48:b-55);
    }
  }
  if(await photoDigest(bytes)!==sha256)throw new Error("photo_backup_digest_mismatch");
  return bytes;
}

export const PHOTO_BACKUP_MAX_COUNT=10000;
export const PHOTO_BACKUP_MAX_BYTES=250000000;
export const PHOTO_BACKUP_MAX_MANIFEST_BYTES=32000000;
export const PHOTO_BACKUP_MAGIC="PIANTEE-PHOTO-BACKUP-V1\n";

function requireBackup(ok){if(!ok)throw new Error("invalid_photo_backup_manifest");}
export async function validatePhotoBackupStart(start) {
  const {botanical,revision,bytesUsed,photoCount,photoSchemaSha256}=start??{};
  requireBackup(Number.isSafeInteger(revision)&&revision>=0&&Number.isSafeInteger(bytesUsed)&&
    bytesUsed>=0&&bytesUsed<=PHOTO_BACKUP_MAX_BYTES&&Number.isSafeInteger(photoCount)&&photoCount>=0&&
    photoCount<=PHOTO_BACKUP_MAX_COUNT&&typeof photoSchemaSha256==="string"&&PHOTO_HASH.test(photoSchemaSha256)&&
    botanical?.format==="piantee-logical-backup-v1"&&typeof botanical.payload==="string"&&
    botanical.payload.length<=1000000&&typeof botanical.sha256==="string"&&PHOTO_HASH.test(botanical.sha256));
  const data=new TextEncoder().encode(botanical.payload);
  requireBackup(data.length<=1000000&&await photoDigest(data)===botanical.sha256);
  const snapshot=JSON.parse(botanical.payload);
  requireBackup((snapshot.schemaVersion===10||
    ([12,13].includes(snapshot.schemaVersion)&&snapshot.schemaSha256===photoSchemaSha256))&&
    snapshot.sessionsIncluded===false&&Array.isArray(snapshot.tables)&&
    snapshot.tables.length===17&&new Set(snapshot.tables.map(t=>t.name)).size===17&&
    typeof snapshot.capturedAt==="string"&&Number.isFinite(Date.parse(snapshot.capturedAt))&&
    new Date(snapshot.capturedAt).toISOString()===snapshot.capturedAt);
  return snapshot;
}

export function photoDescriptors(row,revision) {
  const {id,version,kind,is_public,specimen_id,taken_on,note,created_at,width,height,sha256,
    image_bytes,thumb_width,thumb_height,thumb_sha256,thumb_bytes,byte_count}=row??{};
  const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
  requireBackup(typeof id==="string"&&PHOTO_ID.test(id)&&typeof specimen_id==="string"&&/^[A-Za-z0-9_-]{1,96}$/.test(specimen_id)&&
    integer(version,1,Number.MAX_SAFE_INTEGER)&&["cover","archive"].includes(kind)&&[0,1].includes(is_public)&&
    (taken_on===null||(typeof taken_on==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(taken_on)&&
      Number.isFinite(Date.parse(taken_on+"T00:00:00Z"))&&new Date(taken_on+"T00:00:00Z").toISOString().slice(0,10)===taken_on))&&
    (note===null||(typeof note==="string"&&Array.from(note).length<=500&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(note)))&&
    typeof created_at==="string"&&created_at.length<=40&&Number.isFinite(Date.parse(created_at))&&
    integer(width,1,kind==="cover"?3840:1600)&&integer(height,1,kind==="cover"?3840:1600)&&
    integer(image_bytes,1,kind==="cover"?1400000:200000)&&typeof sha256==="string"&&PHOTO_HASH.test(sha256)&&
    byte_count===image_bytes+(thumb_bytes??0));
  const items=[{id,version,revision,variant:"image",size:image_bytes,sha256}];
  if(kind==="cover"){
    requireBackup(integer(thumb_width,1,640)&&integer(thumb_height,1,640)&&integer(thumb_bytes,1,80000)&&
      typeof thumb_sha256==="string"&&PHOTO_HASH.test(thumb_sha256));
    items.push({id,version,revision,variant:"thumbnail",size:thumb_bytes,sha256:thumb_sha256});
  }else requireBackup(is_public===0&&thumb_width===null&&thumb_height===null&&thumb_bytes===null&&thumb_sha256===null);
  return items;
}

// No deleted photo rows are permitted by the candidate SQL. The sum of
// versions is exactly the global revision, even after consent changes.
export async function validatePhotoManifest(manifest) {
  const snapshot=await validatePhotoBackupStart(manifest?.start);
  const {start,photos}=manifest;
  requireBackup(Array.isArray(photos)&&photos.length===start.photoCount);
  let prev="",bytes=0,revision=0;
  const covers=new Set(),specimens=new Set(),published=new Set();
  for(const name of ["specimens","public_listings"]){
    const table=snapshot.tables.find(t=>t.name===name);
    requireBackup(Array.isArray(table?.rows));
    for(const row of table.rows){
      requireBackup(Array.isArray(row)&&typeof row[0]==="string");
      (name==="specimens"?specimens:published).add(row[0]);
    }
  }
  for(const row of photos){
    photoDescriptors(row,start.revision);
    requireBackup(row.id>prev&&specimens.has(row.specimen_id)&&(!row.is_public||published.has(row.specimen_id)));
    if(row.kind==="cover"){requireBackup(!covers.has(row.specimen_id));covers.add(row.specimen_id);}
    prev=row.id;bytes+=row.byte_count;revision+=row.version;
    requireBackup(Number.isSafeInteger(revision)&&bytes<=PHOTO_BACKUP_MAX_BYTES);
  }
  requireBackup(bytes===start.bytesUsed&&revision===start.revision);
  return snapshot;
}

export async function createPhotoBackup(start,{readPage,readPart,isCurrent=()=>true,onProgress=()=>{}}) {
  await validatePhotoBackupStart(start);
  const check=()=>{if(!isCurrent())throw new Error("photo_backup_cancelled");};
  const photos=[];
  let after=null;
  do {
    check();
    const page=await readPage({revision:start.revision,after});
    check();
    requireBackup(page?.revision===start.revision&&page.bytesUsed===start.bytesUsed&&
      Array.isArray(page.items)&&page.items.length<=100&&
      (page.nextCursor===null||(page.items.length===100&&page.nextCursor===page.items.at(-1)?.id&&page.nextCursor>(after??""))));
    photos.push(...page.items);
    requireBackup(photos.length<=start.photoCount);
    after=page.nextCursor;
  }while(after!==null);
  const manifest={start,photos};
  await validatePhotoManifest(manifest);
  const encoder=new TextEncoder();
  const header=encoder.encode(JSON.stringify(manifest));
  requireBackup(header.length<=PHOTO_BACKUP_MAX_MANIFEST_BYTES);
  const prefix=encoder.encode(PHOTO_BACKUP_MAGIC+header.length.toString(16).padStart(8,"0")+await photoDigest(header)+"\n");
  const parts=[prefix,header];
  let completed=0;
  for(const row of photos){
    for(const descriptor of photoDescriptors(row,start.revision)){
      check();
      const bytes=await restorePhotoVariant(descriptor,async query=>{check();const part=await readPart(query);check();return part;});
      // Blob construction is bounded per photo; retain Blob parts rather than
      // building a huge base64 string or concatenating all bytes in JS.
      parts.push(new Blob([bytes]));
      completed+=bytes.length;onProgress(completed,start.bytesUsed);
    }
  }
  // Check revision again, including empty archives and after the last block.
  check();
  const final=await readPage({revision:start.revision,after:photos.at(-1)?.id??null});
  check();
  requireBackup(final?.revision===start.revision&&final.bytesUsed===start.bytesUsed&&
    Array.isArray(final.items)&&final.items.length===0&&final.nextCursor===null);
  return new Blob(parts,{type:"application/octet-stream"});
}

export async function inspectPhotoBackup(blob) {
  requireBackup(blob instanceof Blob);
  const prefixLength=PHOTO_BACKUP_MAGIC.length+8+64+1;
  requireBackup(blob.size>=prefixLength&&blob.size<=prefixLength+PHOTO_BACKUP_MAX_MANIFEST_BYTES+PHOTO_BACKUP_MAX_BYTES);
  const decoder=new TextDecoder("utf-8",{fatal:true});
  const prefix=decoder.decode(await blob.slice(0,prefixLength).arrayBuffer());
  requireBackup(prefix.startsWith(PHOTO_BACKUP_MAGIC)&&prefix.endsWith("\n"));
  const lengthHex=prefix.slice(PHOTO_BACKUP_MAGIC.length,PHOTO_BACKUP_MAGIC.length+8);
  const expected=prefix.slice(PHOTO_BACKUP_MAGIC.length+8,-1);
  requireBackup(/^[0-9a-f]{8}$/.test(lengthHex)&&PHOTO_HASH.test(expected));
  const size=Number.parseInt(lengthHex,16);
  requireBackup(size>0&&size<=PHOTO_BACKUP_MAX_MANIFEST_BYTES&&prefixLength+size<=blob.size);
  const header=new Uint8Array(await blob.slice(prefixLength,prefixLength+size).arrayBuffer());
  requireBackup(await photoDigest(header)===expected);
  const manifest=JSON.parse(decoder.decode(header));
  const snapshot=await validatePhotoManifest(manifest);
  requireBackup(blob.size===prefixLength+size+manifest.start.bytesUsed);
  let offset=prefixLength+size;
  // Yield only a complete verified photo. Consumer must keep destination
  // private and uncommitted until this iterator is fully exhausted.
  async function* readPhotos(){
    let position=offset;
    for(const row of manifest.photos){
      const variants=[];
      for(const descriptor of photoDescriptors(row,manifest.start.revision)){
        const bytes=new Uint8Array(await blob.slice(position,position+descriptor.size).arrayBuffer());
        requireBackup(bytes.length===descriptor.size&&await photoDigest(bytes)===descriptor.sha256);
        variants.push(bytes);position+=bytes.length;
      }
      yield {row,image:variants[0],thumbnail:variants[1]??null};
    }
    requireBackup(position===blob.size);
  }
  return {manifest,snapshot,readPhotos};
}
