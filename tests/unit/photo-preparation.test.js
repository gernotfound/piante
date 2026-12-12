import test from "node:test";
import assert from "node:assert/strict";
import {photoDimensions,PHOTO_PROFILES} from "../../cloudflare/site/photo-preparation.js";

test("photo dimensions: cap, portrait, square, small and extreme aspect ratio",()=>{
  assert.deepEqual(photoDimensions(4032,3024,3840),{width:3840,height:2880});
  assert.deepEqual(photoDimensions(3024,4032,1600),{width:1200,height:1600});
  assert.deepEqual(photoDimensions(400,400,640),{width:400,height:400});
  assert.deepEqual(photoDimensions(10000,1,640),{width:640,height:1});
  for(const dimensions of [[0,20,640],[20,-1,640],[Infinity,20,640],[20,20,0],[1.5,20,640]])
    assert.throws(()=>photoDimensions(...dimensions),/invalid_photo_dimensions/);
});
test("photo profiles preserve the storage and quality hierarchy",()=>{
  const {cover,archive,thumbnail}=PHOTO_PROFILES;
  assert.equal(cover.maxEdge,3840);
  assert.equal(archive.maxEdge,1600);
  assert.ok(cover.maxBytes<2000000 && archive.maxBytes<cover.maxBytes && thumbnail.maxBytes<archive.maxBytes);
  assert.ok(cover.qualities.at(-1)>=.80);
  assert.ok(cover.qualities.every((q,i,a)=>i===0||q<a[i-1]));
});
