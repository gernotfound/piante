import test from "node:test";
import assert from "node:assert/strict";
import {browser,url,json,registerTestEnvironment} from "./support.js";
import {parsePhotoUpload} from "../../cloudflare/worker/photo-upload.js";
registerTestEnvironment();

const source=Buffer.from("UklGRkoAAABXRUJQVlA4ID4AAAAwAwCdASpAADAAPjEYi0QiIaERVAAgAwSzgAAK0iPrHmywAP74I2/9VHam5H//7Gb//ozf/9Gb+t64+AAAAA==","base64");
test("mobile photo creation: confirmed specimen survives a failed upload; retry only the same photo UUID",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  let plant=null,photo=null,posts=0,uploads=0,photoId=null,taxa=[],failTaxa=true;
  try{
    await page.route("**/api/v1/admin/session",r=>r.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/taxa?*",r=>r.fulfill(failTaxa?
      json({error:{code:"service_unavailable"}},503):json({items:taxa,nextCursor:null})));
    await page.route("**/api/v1/admin/taxa",r=>{
      const body=r.request().postDataJSON();
      assert.equal(body.name,"Avocado");
      taxa=[{id:body.id,name:body.name,version:1}];
      return r.fulfill(json({id:body.id,version:1},201));
    });
    await page.route("**/api/v1/admin/cultivars?*",r=>r.fulfill(json({items:[]})));
    await page.route("**/api/v1/admin/seed-lots?*",r=>r.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens?*",r=>r.fulfill(json({items:plant?[plant]:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens",r=>{
      posts++;const body=r.request().postDataJSON();
      assert.equal(body.taxon_id,null);assert.equal(body.cultivar_id,null);assert.equal(body.seed_lot_id,null);
      plant={id:body.id,code:"ABC234",version:1,taxon_id:null,taxon_name:null,cultivar_id:null,cultivar_name:null,seed_lot_id:null,seed_lot_label:null,display_label:body.display_label,published_at:null};
      return r.fulfill(json({id:plant.id,code:plant.code,version:1},201));
    });
    await page.route("**/api/v1/admin/specimens/*",async r=>{
      const target=new URL(r.request().url()).pathname.split("/").at(-1);
      if(!plant||target!==plant.id)return r.fulfill(json({error:{code:"not_found"}},404));
      if(r.request().method()==="PATCH"){
        const body=r.request().postDataJSON();
        assert.deepEqual(body,{version:1,taxon_id:"t1",cultivar_id:null,seed_lot_id:null});
        plant={...plant,taxon_id:"t1",taxon_name:"Avocado",version:2};
        return r.fulfill(json({id:plant.id,version:2}));
      }
      return r.fulfill(json(plant));
    });
    await page.route("**/api/v1/admin/specimens/*/journal?*",r=>r.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/*/photos",async r=>{
      if(r.request().method()==="GET")return r.fulfill(json({cover:photo,archive:[],nextCursor:null,
        budget:{photo_count:photo?1:0,bytes_used:photo?.byte_count??0,revision:photo?1:0}}));
      uploads++;
      const body=await parsePhotoUpload(new Request(r.request().url(),{method:"POST",
        headers:{"Content-Type":r.request().headers()["content-type"]},body:r.request().postDataBuffer()}));
      assert.equal(body.kind,"cover");assert.equal(body.note,"Foto di prova");
      if(photoId)assert.equal(body.id,photoId);else photoId=body.id;
      if(uploads===1)return r.fulfill(json({error:{code:"service_unavailable"}},503));
      const {id,kind,taken_on,note,image,thumbnail}=body;
      photo={id,specimen_id:plant.id,kind,taken_on,note,created_at:"2026-12-12T10:00:00Z",version:1,is_public:0,
        width:image.width,height:image.height,sha256:image.sha256,image_bytes:image.bytes.length,
        thumb_width:thumbnail.width,thumb_height:thumbnail.height,thumb_sha256:thumbnail.sha256,thumb_bytes:thumbnail.bytes.length,
        byte_count:image.bytes.length+thumbnail.bytes.length};
      return r.fulfill(json(photo,201));
    });
    await page.route("**/api/v1/admin/specimens/*/photos/*",r=>r.fulfill(json({error:{code:"not_found"}},404)));
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    assert.equal(await page.locator("#specimen-create input, #specimen-create select").first().getAttribute("id"),"new-specimen-label");
    await page.locator("#new-specimen-label").fill("Avocado foto");
    await page.locator("#new-specimen-photo").setInputFiles({name:"synthetic.webp",mimeType:"image/webp",buffer:source});
    await page.locator("#new-specimen-photo-note").fill("Foto di prova");
    const save=page.locator("#specimen-save");
    const retryTaxa=page.getByRole("button",{name:"Riprova specie",exact:true});
    await retryTaxa.waitFor();
    assert.equal(await save.isEnabled(),true);
    assert.equal(posts,0);
    await save.click();
    const retry=page.getByRole("button",{name:"Riprova solo la foto"});
    await retry.waitFor();
    assert.equal(posts,1);assert.equal(uploads,1);
    assert.equal(await page.locator("#specimen-save").isDisabled(),true);
    assert.equal(await page.locator("#new-specimen-label").isDisabled(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await retry.click();
    await page.getByRole("button",{name:"Avocado foto",exact:true}).waitFor();
    assert.equal(posts,1);assert.equal(uploads,2);assert.equal(photo.id,photoId);
    failTaxa=false;taxa=[{id:"t1",name:"Avocado",version:1}];
    const row=page.getByRole("button",{name:"Avocado foto",exact:true});
    await row.click();
    await page.getByText("Per pubblicare la pianta, associa prima la specie.").waitFor();
    assert.equal(await page.getByRole("button",{name:"Pubblica pianta",exact:true}).count(),0);
    await page.getByRole("button",{name:"Modifica classificazione",exact:true}).click();
    await page.locator("#classification-taxon_id").selectOption("t1");
    await page.getByRole("button",{name:"Salva classificazione",exact:true}).click();
    await page.waitForFunction(()=>document.querySelector("#admin-detail").hidden);
    await row.click();
    await page.getByRole("button",{name:"Pubblica pianta",exact:true}).waitFor();
    assert.equal(plant.version,2);assert.equal(photo.id,photoId);assert.equal(posts,1);
  }finally{await page.close();}
});
test("public catalog selects thumbnail and high-quality image only from a public photo reference",async()=>{
  const page=await browser.newPage({viewport:{width:390,height:740}});
  const ref="/api/v1/catalog/photos/30000000-0000-4000-8000-000000000001/2/";
  const item={id:"p1",code:"ABC234",taxon_name:"Avocado",taxon_aliases:[],harvest_months:[],photo_url:ref+"thumbnail",published_at:"2026-12-12T10:00:00Z"};
  try{
    await page.route("**/api/v1/catalog?*",r=>r.fulfill(json({items:[item],nextCursor:null})));
    await page.route("**/api/v1/catalog/categories",r=>r.fulfill(json({categories:[]})));
    await page.route("**/api/v1/catalog/p1",r=>r.fulfill(json(item)));
    await page.route("**/api/v1/catalog/photos/**",r=>r.fulfill({status:200,contentType:"image/webp",body:source}));
    await page.goto(url+"/");
    const card=page.locator(".plant-card img");
    await card.waitFor();
    assert.equal(await card.getAttribute("src"),ref+"thumbnail");
    await page.getByRole("link",{name:/Dettagli di Avocado/}).click();
    const image=page.locator("#plant-detail img");
    await image.waitFor();
    assert.equal(await image.getAttribute("src"),ref+"image");
  }finally{await page.close();}
});
