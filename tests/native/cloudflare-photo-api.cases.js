import test from "node:test";
import assert from "node:assert/strict";
import {setup,seed,ownerSessionCookie} from "./support.js";
import {photoUploadBody} from "../../cloudflare/site/photo-upload-format.js";
import {createPhotoBackup,inspectPhotoBackup} from "../../cloudflare/site/photo-backup-format.js";

// Synthetic solid-color WebP, generated from 64x48, 32x24 and 16x12 canvases.
const cover=Buffer.from("UklGRkoAAABXRUJQVlA4ID4AAAAwAwCdASpAADAAPjEYi0QiIaERVAAgAwSzgAAK0iPrHmywAP74I2/9VHam5H//7Gb//ozf/9Gb+t64+AAAAA==","base64");
const thumb=Buffer.from("UklGRkYAAABXRUJQVlA4IDoAAADQAgCdASogABgAPjEYikOiIaEUBAAgAwSygAAhPHIAAP74I2/9VHam5H//7Gb//ozf/9Gb+t64+AAA","base64");
const archive=Buffer.from("UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoQAAwAAMASJaACdLoAA5gA/vp5X9eepji//fAn/vAn/vAn+2wAAA==","base64");
const webp=bytes=>new Blob([bytes],{type:"image/webp"});
const origin="https://piantee.example.test";
const root="/api/v1/admin/specimens/plant-1/photos";
const privateRoot="/api/v1/admin/specimens/plant-2/photos";
const id="30000000-0000-4000-8000-000000000001";
const id2="30000000-0000-4000-8000-000000000002";
const id3="30000000-0000-4000-8000-000000000003";
const publicPath=(version,variant="image")=>"/api/v1/catalog/photos/"+id+"/"+version+"/"+variant;
async function setupPhoto(t){
  const {worker,db}=await setup(t,{owner:true});
  await seed(db);
  const cookie=await ownerSessionCookie(db);
  const call=(path,{method="GET",body,auth=true,site=origin,contentType}={})=>worker.dispatchFetch(origin+path,{
    method,headers:{...(auth?{Cookie:cookie}:{}),...(method==="GET"?{}:{Origin:site}),
      ...(body?{"Content-Type":contentType??body.type??"application/json"}:{})},...(body?{body}:{}),
  });
  return {call,db};
}
function createBody(photoId=id,kind="cover",date="2026-12-01"){
  return photoUploadBody({id:photoId,kind,taken_on:date,note:"Nota privata"},webp(kind==="cover"?cover:archive),kind==="cover"?webp(thumb):null);
}
const json=value=>JSON.stringify(value);
async function body(response,status){
  assert.equal(response.status,status,await response.clone().text());
  return response.json();
}

test("owner photo HTTP: upload, retry, private bytes, explicit consent, withdrawal and atomic archive",async t=>{
  const {call,db}=await setupPhoto(t);
  assert.equal((await call(root,{auth:false})).status,403);
  assert.equal((await call(root,{method:"POST",body:createBody(),auth:false})).status,403);
  assert.equal((await call(root,{method:"POST",body:createBody(),site:"https://other.example.test"})).status,403);
  const created=await body(await call(root,{method:"POST",body:createBody()}),201);
  assert.equal(created.id,id);assert.equal(created.version,1);assert.equal(created.width,64);assert.equal(created.is_public,0);
  const inventory=await body(await call("/api/v1/admin/specimens"),200);
  assert.equal(inventory.items.find(row=>row.id==="plant-1").cover_photo_id,id);
  assert.equal(inventory.items.find(row=>row.id==="plant-2").cover_photo_id,null);
  assert.equal(Object.hasOwn(inventory.items.find(row=>row.id==="plant-1"),"thumbnail"),false);
  assert.equal((await call("/api/v1/admin/specimens",{auth:false})).status,403);
  assert.deepEqual(await body(await call(root,{method:"POST",body:createBody()}),201),created);
  assert.equal((await call(root,{method:"POST",body:createBody(id2)})).status,409);
  assert.equal((await call(root,{method:"POST",body:createBody(id,"cover","2026-12-02")})).status,409);
  assert.equal((await call(publicPath(1),{auth:false})).status,404);
  assert.equal((await call(root+"/"+id+"/image",{auth:false})).status,403);
  const own=await call(root+"/"+id+"/image");
  assert.equal(own.status,200);assert.equal(own.headers.get("content-type"),"image/webp");
  assert.deepEqual(Buffer.from(await own.arrayBuffer()),cover);
  assert.equal((await call(root+"/"+id+"/visibility",{method:"PUT",body:json({version:1,is_public:true}),contentType:"application/json"})).status,200);
  const listing=await body(await call("/api/v1/catalog/plant-1",{auth:false}),200);
  assert.equal(listing.photo_url,publicPath(2,"thumbnail"));
  const catalog=await body(await call("/api/v1/catalog",{auth:false}),200);
  assert.equal(catalog.items.find(p=>p.id==="plant-1").photo_url,publicPath(2,"thumbnail"));
  assert.equal(JSON.stringify(catalog).includes("Nota privata"),false);
  const published=await call(publicPath(2),{auth:false});
  assert.equal(published.status,200);assert.equal(published.headers.get("cache-control"),"no-store, max-age=0");
  assert.deepEqual(Buffer.from(await published.arrayBuffer()),cover);
  assert.deepEqual(Buffer.from(await (await call(publicPath(2,"thumbnail"),{auth:false})).arrayBuffer()),thumb);
  assert.equal((await call(publicPath(1),{auth:false})).status,404);
  const privateCover=await body(await call(privateRoot,{method:"POST",body:createBody(id2)}),201);
  assert.equal(privateCover.is_public,0);
  const denied=await body(await call(privateRoot+"/"+id2+"/visibility",{method:"PUT",body:json({version:1,is_public:true}),contentType:"application/json"}),409);
  assert.equal(denied.error.code,"specimen_not_published");
  // Retiring a listing through the actual owner endpoint revokes photo consent.
  const specimen=await db.prepare("SELECT version FROM specimens WHERE id='plant-1'").first();
  assert.equal((await call("/api/v1/admin/specimens/plant-1/publication",{method:"DELETE",body:json({version:specimen.version}),contentType:"application/json"})).status,200);
  assert.equal((await call(publicPath(2),{auth:false})).status,404);
  const withdrawn=await body(await call(root+"/"+id),200);
  assert.equal(withdrawn.version,3);assert.equal(withdrawn.is_public,0);
  const archivedBody=photoUploadBody({version:3},webp(archive));
  const result=await body(await call(root+"/"+id+"/archive",{method:"POST",body:archivedBody}),200);
  assert.equal(result.kind,"archive");assert.equal(result.version,4);assert.equal(result.is_public,0);assert.equal(result.thumb_bytes,null);
  assert.deepEqual(await body(await call(root+"/"+id+"/archive",{method:"POST",body:archivedBody}),200),result);
  assert.equal((await call(publicPath(4),{auth:false})).status,404);
  assert.equal((await call(root+"/"+id+"/thumbnail")).status,404);
  assert.equal((await body(await call("/api/v1/admin/specimens/plant-1"),200)).cover_photo_id,null);
  assert.equal((await call(root+"/"+id+"/visibility",{method:"PUT",body:json({version:4,is_public:true}),contentType:"application/json"})).status,409);
  assert.equal((await call(root,{method:"POST",body:createBody(id3)})).status,201);
  const list=await body(await call(root),200);
  assert.equal(list.cover.id,id3);assert.equal(list.archive[0].id,id);assert.equal(list.budget.photo_count,3);
  assert.equal(list.budget.bytes_used,cover.length*2+thumb.length*2+archive.length);
});

test("photo HTTP: reject malformed bytes, bounded backup owner and archive chronology",async t=>{
  const {call}=await setupPhoto(t);
  const invalid=photoUploadBody({id,kind:"archive"},webp(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")));
  assert.equal((await call(root,{method:"POST",body:invalid})).status,400);
  const trailing=photoUploadBody({id,kind:"archive"},webp(Buffer.concat([archive,Buffer.from([1])])));
  assert.equal((await call(root,{method:"POST",body:trailing})).status,400);
  assert.equal((await call(root,{method:"POST",body:createBody(id,"archive","2026-12-01")})).status,201);
  assert.equal((await call(root,{method:"POST",body:createBody(id2,"archive","2026-12-03")})).status,201);
  assert.equal((await call(root,{method:"POST",body:createBody(id3,"archive","2026-11-28")})).status,201);
  const list=await body(await call(root),200);
  assert.deepEqual(list.archive.map(p=>p.id),[id2,id,id3]);
  const after=await body(await call(root+"?after="+id2),200);
  assert.deepEqual(after.archive.map(p=>p.id),[id,id3]);
  const backupPath="/api/v1/admin/photo-backup/";
  assert.equal((await call(backupPath+"start",{method:"POST",auth:false})).status,403);
  const start=await body(await call(backupPath+"start",{method:"POST"}),200);
  const request=async (action,data)=>body(await call(backupPath+action,{method:"POST",body:json(data),contentType:"application/json"}),200);
  const blob=await createPhotoBackup(start,{readPage:data=>request("page",data),readPart:data=>request("part",data)});
  const restored=await inspectPhotoBackup(blob);
  assert.equal(restored.manifest.photos.length,3);
  for await(const p of restored.readPhotos())assert.deepEqual(Buffer.from(p.image),archive);
});

test("D1 native: maximum-sized synthetic BLOB and thumbnail through private/public read, no truncation",async t=>{
  const {call,db}=await setupPhoto(t);
  const image=new Uint8Array(1400000).map((_,i)=>i%251);
  const thumbBytes=new Uint8Array(80000).fill(127);
  const digest=async bytes=>Buffer.from(await crypto.subtle.digest("SHA-256",bytes)).toString("hex");
  const [imageHash,thumbHash]=await Promise.all([digest(image),digest(thumbBytes)]);
  // Storage fixture only, not a decoded image. Exercise the exact maximum
  // BLOB sizes separately from the real browser codec tests.
  const written=await db.prepare(`INSERT INTO specimen_photos
    (id,specimen_id,kind,created_at,width,height,sha256,image,thumb_width,thumb_height,thumb_sha256,thumbnail,byte_count)
    VALUES (?,'plant-1','cover','2026-12-01T10:00:00Z',3840,2880,?,?,640,480,?,?,?)`)
    .bind(id,imageHash,image.buffer,thumbHash,thumbBytes.buffer,image.length+thumbBytes.length).run();
  assert.equal(written.success,true);
  const start=performance.now();
  const privateResponse=await call(root+"/"+id+"/image");
  assert.equal(privateResponse.status,200);
  assert.equal(await digest(await privateResponse.arrayBuffer()),imageHash);
  await db.prepare("UPDATE specimen_photos SET is_public=1,version=2 WHERE id=?").bind(id).run();
  const publicResponse=await call(publicPath(2),{auth:false});
  assert.equal(publicResponse.status,200);
  assert.equal(await digest(await publicResponse.arrayBuffer()),imageHash);
  const thumbnailResponse=await call(publicPath(2,"thumbnail"),{auth:false});
  assert.equal(thumbnailResponse.status,200);
  assert.equal(await digest(await thumbnailResponse.arrayBuffer()),thumbHash);
  t.diagnostic(JSON.stringify({fixtureBytes:image.length+thumbBytes.length,readWallMs:Math.round(performance.now()-start)}));
});
