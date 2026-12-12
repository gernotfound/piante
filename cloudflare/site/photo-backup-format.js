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
    for(let i=0;i<count;i++)bytes[offset+i]=Number.parseInt(part.data.slice(i*2,i*2+2),16);
  }
  if(await photoDigest(bytes)!==sha256)throw new Error("photo_backup_digest_mismatch");
  return bytes;
}
