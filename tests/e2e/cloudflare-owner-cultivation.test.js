import test from "node:test";
import assert from "node:assert/strict";
import { browser, url, specimen, json, registerTestEnvironment } from "./support.js";

registerTestEnvironment();

test("mobile: lotto privato e diario append-only senza esposizione nel catalogo",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  let lots=[],lotId=null,notes=[{id:"evt-old",kind:"Irrigazione",note:"Evento precedente",event_on:"2026-11-17",origin:"manual"}],journalReadFailure=false;
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({
      items:[{id:"tax-l",name:"Passiflora",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({
      items:[{id:"plant-l",taxon_name:"Passiflora",display_label:"Passiflora vaso",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/plant-l",route=>route.fulfill(json({
      id:"plant-l",taxon_id:"tax-l",taxon_name:"Passiflora",display_label:"Passiflora vaso",
      internal_notes:"Note interne segrete",version:1,published_at:null,
      publication_summary:null,publication_photo_url:null})));
    await page.route("**/api/v1/admin/seed-lots?*",route=>route.fulfill(json({items:lots,nextCursor:null})));
    await page.route("**/api/v1/admin/seed-lots",route=>{
      assert.equal(route.request().method(),"POST");
      const input=route.request().postDataJSON();
      assert.equal(input.taxon_id,"tax-l");
      assert.equal(input.source_cultivar_label,"Frutto commerciale");
      lotId=input.id;
      lots=[{id:lotId,taxon_id:"tax-l",label:input.label,
        source_cultivar_label:input.source_cultivar_label,private_notes:"RISERVATO",version:1}];
      return route.fulfill(json({id:lotId,version:1},201));
    });
    await page.route("**/api/v1/admin/seed-lots/*",route=>route.fulfill(json(lots[0])));
    await page.route("**/api/v1/admin/cultivars?*",route=>route.fulfill(json({items:[]})));
    await page.route("**/api/v1/admin/specimens/plant-l/journal?*",route=>journalReadFailure?
      route.fulfill(json({error:{code:"service_unavailable"}},503)):
      route.fulfill(json({items:notes,nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/plant-l/journal",route=>{
      assert.equal(route.request().method(),"POST");
      const data=route.request().postDataJSON();
      assert.equal(data.kind,"Concimazione");
      assert.equal(data.note,"Evento privato");
      notes=[{id:data.id,kind:data.kind,note:data.note,event_on:data.event_on,origin:"manual"},...notes];
      journalReadFailure=true;
      return route.fulfill(json({id:data.id,specimen_id:"plant-l",origin:"manual",kind:data.kind,event_on:data.event_on},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="lot-create"]').click();
    await page.waitForFunction(()=>document.querySelector("#new-lot-taxon").options.length===2);
    await page.locator("#new-lot-taxon").selectOption("tax-l");
    await page.locator("#new-lot-label").fill("Semi passiflora");
    await page.locator("#new-lot-cultivar").fill("Frutto commerciale");
    await page.getByRole("button",{name:"Salva lotto"}).click();
    await page.getByText("Salvato correttamente.").waitFor();
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    await page.locator("#inventory-archives > summary").click();
    await page.getByRole("button",{name:"Lotti di semina"}).click();
    await page.getByRole("button",{name:"Semi passiflora"}).waitFor();
    await page.getByRole("button",{name:"Semi passiflora"}).click();
    await page.getByText("RISERVATO").waitFor();
    await page.locator("#inventory-archives > summary").click();
    await page.getByRole("button",{name:"Le mie piante"}).click();
    await page.getByRole("button",{name:"Passiflora vaso"}).click();
    await page.getByText("Diario di coltivazione").waitFor();
    await page.getByText("Evento precedente").waitFor();
    assert.equal(await page.locator('.admin-journal [name="kind"]').getAttribute("maxlength"),"100");
    await page.locator('.admin-journal [name="kind"]').fill("Concimazione");
    await page.locator('.admin-journal [name="event_on"]').fill("2026-11-18");
    await page.locator('.admin-journal [name="note"]').fill("Evento privato");
    await page.getByRole("button",{name:"Registra nel diario"}).click();
    await page.getByText("Diario non disponibile. Gli eventi già caricati sono conservati.").waitFor();
    assert.equal(await page.getByText("Evento precedente").isVisible(),true);
    journalReadFailure=false;
    await page.getByRole("button",{name:"Riprova diario"}).click();
    await page.getByText("Evento privato").waitFor();
    assert.equal(await page.getByText("Evento precedente").count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }finally{await page.close();}
});


test("admin: cambio sezione e dettagli concorrenti ignorano le risposte obsolete", async () => {
  const page = await browser.newPage({viewport:{width:320,height:740}});
  let release, started;
  const pending = new Promise(resolve => { started = resolve; });
  try {
    await page.route("**/api/v1/admin/session", route => route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/taxa?*", route => route.fulfill(json({items:[{id:"tax-1",name:"Avocado"}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens?*", route => route.fulfill(json({items:[
      {id:"plant-1",display_label:"Prima pianta"},{id:"plant-2",display_label:"Seconda pianta"}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/plant-1", async route => {
      started();
      await new Promise(resolve => { release = resolve; });
      await route.fulfill(json({id:"plant-1",display_label:"Prima pianta",internal_notes:"Dettaglio obsoleto",version:1}));
    });
    await page.route("**/api/v1/admin/specimens/plant-2", route =>
      route.fulfill(json({id:"plant-2",display_label:"Seconda pianta",internal_notes:"Dettaglio corrente",version:1})));
    await page.route("**/api/v1/admin/specimens/*/journal?*", route => route.fulfill(json({items:[],nextCursor:null})));
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Prima pianta"}).click();
    await pending;
    await page.getByRole("button",{name:"Seconda pianta"}).click();
    await page.locator("#admin-detail-fields").getByText("Dettaglio corrente").waitFor();
    await page.locator("#edit-display_label").fill("Modifica non salvata");
    page.once("dialog", dialog=>dialog.dismiss());
    await page.getByRole("button",{name:"Chiudi dettaglio"}).click();
    assert.equal(await page.locator("#edit-display_label").inputValue(),"Modifica non salvata");
    page.once("dialog", dialog=>dialog.accept());
    await page.getByRole("button",{name:"Chiudi dettaglio"}).click();
    const response = page.waitForResponse("**/api/v1/admin/specimens/plant-1");
    release();
    await response;
    await page.waitForLoadState("networkidle");
    assert.equal(await page.locator("#admin-detail").isVisible(),false);
    assert.equal(await page.locator("#admin-detail-fields").innerText(),"");
    await page.locator("#inventory-archives > summary").click();
    await page.getByRole("button",{name:"Specie e cultivar"}).click();
    await page.getByRole("button",{name:"Avocado",exact:true}).waitFor();
    assert.equal(await page.locator("#show-taxa").getAttribute("aria-pressed"),"true");
  } finally { if(release)release(); await page.close(); }
});

test("admin: scrittura in corso protegge input e logout; fallimento conserva il modulo", async () => {
  const page = await browser.newPage();
  let release, started;
  const pending = new Promise(resolve => { started = resolve; });
  try {
    await page.route("**/api/v1/admin/session", route => route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*", route => route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*", route => route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa", async route => {
      assert.equal(route.request().postDataJSON().name,"Avocado");
      started();
      await new Promise(resolve => {release=resolve;});
      await route.fulfill(json({error:{code:"service_unavailable"}},503));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    const name=page.getByLabel("Nome comune");
    await name.fill("Avocado");
    await page.getByRole("button",{name:"Salva specie"}).click();
    await pending;
    assert.equal(await name.isDisabled(),true);
    assert.equal(await page.locator("#logout").isDisabled(),true);
    assert.equal(await page.locator(".admin-navigation button:disabled").count(),4);
    assert.equal(await page.locator("#bulk-interventions").isDisabled(),true);
    release();
    await page.getByText("Esito del salvataggio non confermato. I campi compilati sono stati conservati. Controlla l’inventario o il diario prima di riprovare.").waitFor();
    assert.equal(await name.inputValue(),"Avocado");
    assert.equal(await name.isEnabled(),true);
    assert.equal(await page.locator("#logout").isEnabled(),true);
    assert.equal(await page.locator(".admin-navigation button:disabled").count(),0);
  } finally {if(release)release();await page.close();}
});


