import test from "node:test";
import assert from "node:assert/strict";
import {photoDigest,restorePhotoVariant,PHOTO_BACKUP_PART_BYTES} from "../../cloudflare/site/photo-backup-format.js";

const source=new Uint8Array(PHOTO_BACKUP_PART_BYTES+17).map((_,i)=>i%256);
const descriptor={id:"30000000-0000-4000-8000-000000000001",version:2,revision:10,variant:"image",size:source.length,sha256:await photoDigest(source)};
function part(query) {
  return {...descriptor,...query,data:Buffer.from(source.subarray(query.offset,query.offset+PHOTO_BACKUP_PART_BYTES)).toString("hex").toUpperCase()};
}
test("binary backup round-trip, exact offsets and bounded variant",async()=>{
  const offsets=[];
  const restored=await restorePhotoVariant(descriptor,query=>{offsets.push(query.offset);return part(query);});
  assert.deepEqual(restored,source);
  assert.deepEqual(offsets,[0,PHOTO_BACKUP_PART_BYTES]);
});
test("binary backup rejects missing, stale, reordered, truncated and altered parts",async()=>{
  for(const mutate of [
    p=>null,p=>({...p,revision:9}),p=>({...p,id:"30000000-0000-4000-8000-000000000002"}),
    p=>({...p,offset:p.offset+1}),p=>({...p,size:p.size-1}),p=>({...p,data:p.data.slice(2)}),
    p=>({...p,data:"GG"+p.data.slice(2)}),p=>({...p,sha256:"0".repeat(64)})
  ])await assert.rejects(restorePhotoVariant(descriptor,q=>mutate(part(q))),/invalid_photo_backup_part/);
  await assert.rejects(restorePhotoVariant(descriptor,q=>{const p=part(q);return {...p,data:"FF"+p.data.slice(2)};}),/photo_backup_digest_mismatch/);
  await assert.rejects(restorePhotoVariant({...descriptor,size:2000001},part),/invalid_photo_backup_descriptor/);
  await assert.rejects(restorePhotoVariant(descriptor,()=>{throw Error("network failure");}),/network failure/);
});
