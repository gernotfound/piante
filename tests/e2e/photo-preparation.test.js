import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {browser,url,registerTestEnvironment} from "./support.js";
import {webpDimensions} from "../../cloudflare/worker/photo-upload.js";

registerTestEnvironment();

test("preparazione reale nel browser: WebP 4K, miniatura, archivio, input non valido",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  try {
    // The feature is not exposed yet: exercise the exact source module without
    // changing the production asset allowlist before integration.
    await page.route("**/photo-preparation.js",route=>route.fulfill({
      contentType:"text/javascript",body:readFileSync(new URL("../../cloudflare/site/photo-preparation.js",import.meta.url),"utf8")
    }));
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
