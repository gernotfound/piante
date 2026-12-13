import test from "node:test";
import assert from "node:assert/strict";
import { browser, url, specimen, json, registerTestEnvironment } from "./support.js";

registerTestEnvironment();

test("admin: risposta persa dopo il commit consente retry senza seconda creazione",async()=>{
  const page=await browser.newPage();
  let firstId=null,posts=0,rows=[];
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({items:rows,nextCursor:null})));
    await page.route("**/api/v1/admin/taxa",route=>{
      const body=route.request().postDataJSON();
      posts++;
      assert.match(body.id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      if(!firstId){
        firstId=body.id;
        rows=[{id:firstId,name:body.name,kind:body.kind,version:1}];
        // Simulate a commit followed first by HTTP 503, then by a lost network ACK.
        return route.fulfill(json({error:{code:"service_unavailable"}},503));
      }
      assert.equal(body.id,firstId);
      assert.equal(rows.length,1,"retry must not create another taxon");
      if(posts===2)return route.abort("failed");
      return route.fulfill(json({id:firstId,version:1},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    const save=page.getByRole("button",{name:"Salva specie"});
    await save.click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await page.getByLabel("Nome comune").inputValue(),"Avocado");
    await save.click();
    await page.waitForFunction(()=>document.querySelector("#admin-write-status").textContent.startsWith("Esito del salvataggio non confermato") && document.querySelector("#taxon-create button[type=submit]")?.disabled===false);
    assert.equal(await page.getByLabel("Nome comune").inputValue(),"Avocado");
    await save.click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(posts,3);
    assert.equal(rows.length,1);
  }finally{await page.close();}
});

test("admin: un HTTP 201 senza ricevuta valida non cancella la bozza né conferma il salvataggio", async()=>{
  const page=await browser.newPage();
  let malformed=true,posts=0,createId=null;
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa",route=>{
      posts++;
      const data=route.request().postDataJSON();
      assert.equal(data.name,"Avocado");
      if(createId)assert.equal(data.id,createId,"retry preserves the original creation ID");
      else createId=data.id;
      return route.fulfill(json(malformed?{id:data.id}:{id:data.id,version:1},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    const save=page.getByRole("button",{name:"Salva specie"});
    await save.click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await page.getByLabel("Nome comune").inputValue(),"Avocado");
    assert.equal(await page.getByText("Salvato correttamente.").count(),0);
    assert.equal(posts,1,"nessun retry automatico dopo una risposta ambigua");
    malformed=false;
    await save.click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(await page.getByLabel("Nome comune").inputValue(),"");
    assert.equal(posts,2);
  }finally{await page.close();}
});

test("admin: un aggiornamento cultivar iniziato prima del PATCH non ripristina una versione obsoleta", async()=>{
  const page=await browser.newPage();
  let version=1,fruitNotes="Nota iniziale",hold=false,release,started;
  const pending=new Promise(resolve=>{started=resolve;});
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({items:[{id:"t1",name:"Avocado",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa/t1",route=>route.fulfill(json({id:"t1",name:"Avocado",kind:"species",version:1,harvest_months:[],catalog_class:null,pot_suitability:null,pot_notes:null,aliases:[]})));
    await page.route("**/api/v1/admin/cultivars?*",async route=>{
      const snapshot={id:"c1",taxon_id:"t1",name:"Bacon",fruit_notes:fruitNotes,pollination:null,cold_min_c:null,cold_notes:null,cold_source_url:null,harvest_months:[1],pot_suitability:null,pot_notes:null,version};
      if(hold){
        started();
        await new Promise(resolve=>{release=resolve;});
      }
      await route.fulfill(json({items:[snapshot]}));
    });
    await page.route("**/api/v1/admin/cultivars/c1",route=>{
      const body=route.request().postDataJSON();
      assert.equal(body.version,version);
      fruitNotes=body.fruit_notes;
      return route.fulfill(json({id:"c1",version:++version,harvest_months:body.harvest_months}));
    });
    await page.goto(url+"/admin.html");
    await page.locator("#inventory-archives > summary").click();
    await page.getByRole("button",{name:"Specie e cultivar",exact:true}).click();
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    await page.getByRole("button",{name:"Carica cultivar"}).click();
    const notes=page.locator("#cultivar-c1-fruit_notes");
    await notes.waitFor();
    hold=true;
    await page.getByRole("button",{name:"Aggiorna cultivar"}).click();
    await pending;
    await notes.fill("Nota salvata");
    await page.getByRole("button",{name:"Salva cultivar esistente"}).click();
    await page.getByText("Salvato correttamente.").waitFor();
    const response=page.waitForResponse("**/api/v1/admin/cultivars?*");
    release();
    await response;
    await page.getByText("Le modifiche non salvate sono state conservate.").waitFor();
    assert.equal(await notes.inputValue(),"Nota salvata");
    hold=false;
    await notes.fill("Seconda nota");
    await page.getByRole("button",{name:"Salva cultivar esistente"}).click();
    await page.waitForFunction(()=>document.querySelector("#admin-write-status").textContent==="Salvato correttamente.");
    assert.equal(version,3);
  }finally{if(release)release();await page.close();}
});


test("admin: pubblicazione e ritiro richiedono ricevute coerenti con ID, stato e versione", async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  let version=1,published=false,summary=null,invalidReceipt=true,requests=0;
  const specimen=()=>({id:"p1",taxon_id:"t1",taxon_name:"Avocado",display_label:"Avocado in vaso",
    version,published_at:published?"2026-11-18T10:00:00.000Z":null,publication_summary:summary,publication_photo_url:null});
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[specimen()],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",route=>route.fulfill(json(specimen())));
    await page.route("**/api/v1/admin/specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1/publication",route=>{
      const method=route.request().method(),body=route.request().postDataJSON();
      requests++;
      assert.equal(body.version,version);
      assert.ok(method==="PUT"||method==="DELETE");
      if(invalidReceipt)return route.fulfill(json({id:method==="PUT"?"different":"p1",
        published:method==="PUT",version:method==="PUT"?version+1:version}));
      published=method==="PUT";
      summary=published?body.summary:null;
      version++;
      return route.fulfill(json({id:"p1",published,version}));
    });
    await page.goto(url+"/admin.html");
    const plant=page.getByRole("button",{name:"Avocado in vaso",exact:true});
    await plant.click();
    const description=page.locator("#edit-summary");
    await description.fill("Descrizione pubblica");
    await page.getByRole("button",{name:"Pubblica pianta"}).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await description.inputValue(),"Descrizione pubblica");
    assert.equal(requests,1);
    // The failed fixture did not mutate the record.
    invalidReceipt=false;
    await page.getByRole("button",{name:"Pubblica pianta"}).click();
    await page.getByText("Salvato correttamente.").waitFor();
    await plant.click();
    const remove=page.getByRole("button",{name:"Ritira dal catalogo"});
    await remove.waitFor();
    invalidReceipt=true;
    page.once("dialog",dialog=>dialog.accept());
    await remove.click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await remove.isVisible(),true);
    assert.equal(requests,3);
    invalidReceipt=false;
    page.once("dialog",dialog=>dialog.accept());
    await remove.click();
    await page.getByText("Pianta ritirata dal catalogo.").waitFor();
    await plant.click();
    await page.getByRole("button",{name:"Pubblica pianta"}).waitFor();
    assert.equal(version,3);
    assert.equal(requests,4);
  }finally{await page.close();}
});



test("admin: ACK perso di PATCH conferma solo lo stato esatto e non ripete la scrittura",async()=>{
  const page=await browser.newPage();
  let writes=0,reads=0,readUnavailable=false;
  let row={id:"p1",taxon_id:"t1",taxon_name:"Avocado",display_label:"Avocado",version:1,
    published_at:null,publication_summary:null,publication_photo_url:null,life_stage:null,
    propagation_method:null,source_details:null,private_location:null,internal_notes:null,sown_on:null,image_url:null};
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[row],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",route=>{
      if(route.request().method()==="GET"){
        reads++;
        return route.fulfill(readUnavailable?json({error:{code:"service_unavailable"}},503):json(row));
      }
      assert.equal(route.request().method(),"PATCH");writes++;
      const body=route.request().postDataJSON();
      if(body.version!==row.version)return route.fulfill(json({error:{code:"conflict"}},409));
      row={...row,...body,version:row.version+1,image_url:body.image_url?new URL(body.image_url).href:null};
      readUnavailable=true;
      return route.abort("failed");
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    const label=page.locator("#edit-display_label");
    await label.fill("Avocado modificato");
    await page.locator("#edit-image_url").fill("https://example.test");
    await page.getByRole("button",{name:"Salva modifiche"}).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(writes,1);
    assert.equal(await label.inputValue(),"Avocado modificato");
    assert.ok(reads>=2);
    readUnavailable=false;
    // A changed draft must not be acknowledged by the earlier, different commit.
    await label.fill("Altra modifica");
    await page.getByRole("button",{name:"Salva modifiche"}).click();
    await page.getByText(/Conflitto: il record/).waitFor();
    assert.equal(await label.inputValue(),"Altra modifica");
    assert.equal(writes,2);
    await label.fill("Avocado modificato");
    await page.getByRole("button",{name:"Salva modifiche"}).click();
    await page.getByText(/Stato registrato verificato/).waitFor();
    assert.equal(writes,3);
    assert.equal(row.version,2);
  }finally{await page.close();}
});

test("admin: pubblicazione e ritiro con ACK perso richiedono stato e versione esatti",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  let writes=0,diverge=false;
  let row={id:"p1",taxon_id:"t1",taxon_name:"Avocado",display_label:"Avocado",version:1,
    published_at:null,publication_summary:null,publication_photo_url:null};
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[row],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",route=>route.fulfill(json(row)));
    await page.route("**/api/v1/admin/specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1/publication",route=>{
      writes++;
      const method=route.request().method(),body=route.request().postDataJSON();
      assert.equal(body.version,row.version);
      row={...row,version:row.version+(diverge?2:1),published_at:method==="PUT"?"2026-12-10T09:00:00.000Z":null,
        publication_summary:method==="PUT"?body.summary:null,
        publication_photo_url:method==="PUT"&&body.photo_url?new URL(body.photo_url).href:null};
      return route.fulfill(json({error:{code:"service_unavailable"}},503));
    });
    await page.goto(url+"/admin.html");
    const plant=page.getByRole("button",{name:"Avocado",exact:true});
    await plant.click();
    await page.locator("#edit-summary").fill("Descrizione pubblica");
    await page.locator("#edit-photo_url").fill("https://example.test");
    await page.getByRole("button",{name:"Pubblica pianta"}).click();
    await page.getByText(/Stato registrato verificato/).waitFor();
    assert.equal(writes,1);
    await plant.click();
    let remove=page.getByRole("button",{name:"Ritira dal catalogo"});
    await remove.waitFor();
    page.once("dialog",dialog=>dialog.accept());
    await remove.click();
    await page.getByText(/Stato registrato verificato/).waitFor();
    assert.equal(writes,2);
    assert.equal(row.version,3);
    await plant.click();
    await page.locator("#edit-summary").fill("Nuova descrizione");
    diverge=true;
    await page.getByRole("button",{name:"Pubblica pianta"}).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await page.locator("#edit-summary").inputValue(),"Nuova descrizione");
    assert.equal(writes,3);
    assert.equal(row.version,5);
  }finally{await page.close();}
});

test("admin: cultivar con ACK perso richiede il taxon giusto e tutti i mesi; un 409 ordinario resta conflitto",async()=>{
  const page=await browser.newPage();
  let writes=0,reads=0,wrongParent=false,wrongMonths=false,mode="conflict";
  let row={id:"c1",taxon_id:"t1",name:"Bacon",fruit_notes:null,pollination:null,cold_min_c:null,
    cold_notes:null,cold_source_url:null,pot_suitability:null,pot_notes:null,harvest_months:[1],version:1};
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({items:[{id:"t1",name:"Avocado",kind:"species",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa/t1",route=>route.fulfill(json({id:"t1",name:"Avocado",kind:"species",version:1,harvest_months:[],aliases:[],catalog_class:null,pot_suitability:null})));
    await page.route("**/api/v1/admin/cultivars?*",route=>{
      assert.equal(new URL(route.request().url()).searchParams.get("taxon_id"),"t1");
      reads++;
      return route.fulfill(json({items:[{...row,taxon_id:wrongParent?"t2":row.taxon_id,
        harvest_months:wrongMonths?[]:row.harvest_months}]}));
    });
    await page.route("**/api/v1/admin/cultivars/c1",route=>{
      assert.equal(route.request().method(),"PATCH");writes++;
      const body=route.request().postDataJSON();
      if(body.version!==row.version)return route.fulfill(json({error:{code:"conflict"}},409));
      row={...row,...body,version:row.version+1};
      if(mode==="conflict")return route.fulfill(json({error:{code:"conflict"}},409));
      if(mode==="lost")return route.abort("failed");
      return route.fulfill(json({id:row.id,version:row.version,harvest_months:row.harvest_months}));
    });
    await page.goto(url+"/admin.html");
    await page.locator("#inventory-archives > summary").click();
    await page.getByRole("button",{name:"Specie e cultivar",exact:true}).click();
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    await page.getByRole("button",{name:"Carica cultivar"}).click();
    const notes=page.locator("#cultivar-c1-fruit_notes"),save=page.getByRole("button",{name:"Salva cultivar esistente"});
    await notes.fill("Nota concorrente");
    const initialReads=reads;
    await save.click();
    await page.getByText(/Conflitto: il record/).waitFor();
    assert.equal(reads,initialReads,"un 409 ordinario non attiva la riconciliazione");
    assert.equal(await notes.inputValue(),"Nota concorrente");
    page.once("dialog",dialog=>dialog.accept());
    await page.getByRole("button",{name:"Aggiorna cultivar"}).click();
    await page.getByText("1 cultivar registrate.").waitFor();
    // Wait for the reload to replace the old form before starting the next edit.
    await page.waitForFunction(()=>!Array.from(document.querySelectorAll("button")).find(b=>b.textContent==="Aggiorna cultivar")?.disabled);
    await notes.fill("Nota dopo ACK perso");
    mode="lost";wrongParent=true;
    await save.click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await notes.inputValue(),"Nota dopo ACK perso");
    wrongParent=false;wrongMonths=true;
    await save.click();
    await page.getByText(/Conflitto: il record/).waitFor();
    assert.equal(await notes.inputValue(),"Nota dopo ACK perso");
    wrongMonths=false;
    await save.click();
    await page.getByText(/Stato registrato verificato/).waitFor();
    assert.equal(row.version,3);
    await notes.fill("Nota successiva");
    mode="normal";
    await save.click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(row.version,4);
    assert.equal(writes,5);
  }finally{await page.close();}
});
