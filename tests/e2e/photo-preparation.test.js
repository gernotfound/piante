import test from "node:test";
import assert from "node:assert/strict";
import {browser,url,registerTestEnvironment} from "./support.js";
import {webpDimensions} from "../../cloudflare/worker/photo-upload.js";

registerTestEnvironment();

test("preparazione reale nel browser: WebP 4K, miniatura, archivio, input non valido",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  try {
    await page.goto(url+"/");
    const result=await page.evaluate(async()=>{
      const {prepareCover,prepareArchivePhoto}=await import("/photo-preparation.js");
      const canvas=document.createElement("canvas");
      canvas.width=4032;canvas.height=3024;
      const ctx=canvas.getContext("2d");
      const gradient=ctx.createLinearGradient(0,0,4032,3024);
      gradient.addColorStop(0,"#184324");gradient.addColorStop(1,"#e1c87d");
      ctx.fillStyle=gradient;ctx.fillRect(0,0,4032,3024);
      const source=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.95));
      const {cover,thumbnail}=await prepareCover(source);
      const archived=await prepareArchivePhoto(cover.blob);
      const details=async photo=>{
        const decoded=await createImageBitmap(photo.blob);
        const info={width:decoded.width,height:decoded.height,type:photo.blob.type,bytes:photo.blob.size,encoded:Array.from(new Uint8Array(await photo.blob.arrayBuffer()))};
        decoded.close();return info;
      };
      let rejected=false;
      try{await prepareCover(new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"],{type:"image/png"}));}
      catch{rejected=true;}
      return {cover:await details(cover),thumbnail:await details(thumbnail),archive:await details(archived),rejected};
    });
    for(const [name,width,height,max] of [["cover",3840,2880,1400000],["thumbnail",640,480,80000],["archive",1600,1200,200000]]) {
      assert.equal(result[name].width,width);
      assert.equal(result[name].height,height);
      assert.equal(result[name].type,"image/webp");
      assert.ok(result[name].bytes>0&&result[name].bytes<=max);
      assert.deepEqual(webpDimensions(Uint8Array.from(result[name].encoded)),{width,height});
    }
    assert.equal(result.rejected,true);
  }finally{await page.close();}
});

test("JPEG EXIF orientation 6 is baked into WebP; unsupported HEIF fails without upload",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  try{
    await page.goto(url+"/");
    const result=await page.evaluate(async()=>{
      const {prepareCover}=await import("/photo-preparation.js");
      const canvas=document.createElement("canvas");
      canvas.width=80;canvas.height=40;
      const ctx=canvas.getContext("2d");
      ctx.fillStyle="#ff0000";ctx.fillRect(0,0,40,40);
      ctx.fillStyle="#0000ff";ctx.fillRect(40,0,40,40);
      const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.98));
      // Minimal APP1 EXIF, little-endian TIFF, IFD0 Orientation=6.
      const exif=Uint8Array.from([255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,
        18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0]);
      const oriented=new Blob([jpeg.slice(0,2),exif,jpeg.slice(2)],{type:"image/jpeg"});
      const {cover}=await prepareCover(oriented);
      const bitmap=await createImageBitmap(cover.blob);
      canvas.width=bitmap.width;canvas.height=bitmap.height;
      const c=canvas.getContext("2d");c.drawImage(bitmap,0,0);
      const top=Array.from(c.getImageData(20,10,1,1).data);
      const bottom=Array.from(c.getImageData(20,70,1,1).data);
      bitmap.close();
      let errorCode;
      try{await prepareCover(new Blob([Uint8Array.from([0,0,0,20,102,116,121,112,104,101,105,99,0,0,0,0,104,101,105,99])],{type:"image/heic"}));}
      catch(e){errorCode=e.message;}
      return {width:cover.width,height:cover.height,top,bottom,errorCode,encoded:Array.from(new Uint8Array(await cover.blob.arrayBuffer()))};
    });
    assert.equal(result.width,40);assert.equal(result.height,80);
    assert.ok(result.top[0]>180&&result.top[2]<80);
    assert.ok(result.bottom[2]>180&&result.bottom[0]<80);
    assert.deepEqual(webpDimensions(Uint8Array.from(result.encoded)),{width:40,height:80});
    assert.equal(result.errorCode,"photo_decode_failed");
  }finally{await page.close();}
});
