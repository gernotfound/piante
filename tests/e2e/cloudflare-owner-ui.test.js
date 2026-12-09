import test from "node:test";
import assert from "node:assert/strict";
import { browser, url, specimen, json, registerTestEnvironment } from "./support.js";

registerTestEnvironment();

test("area privata: guest bloccato, owner legge solo dati protetti anche su 320px", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ error: { code: "forbidden" } }, 403)));
    await page.goto(url + "/admin.html");
    await page.getByRole("link", { name: "Accedi con Kinde" }).waitFor();
    assert.equal(await page.locator("#admin-owner").isVisible(), false);
    assert.equal(await page.getByRole("link", { name: "Accedi con Kinde" }).getAttribute("href"),
      "/api/auth/login");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

    await page.unroute("**/api/v1/admin/session");
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ authenticated: true })));
    await page.route("**/api/v1/admin/specimens?*", route => route.fulfill(json({
      items: [{ id: "plant-1", display_label: "Avocado innestato", code: "A00001" }],
      nextCursor: null
    })));
    await page.route("**/api/v1/admin/specimens/plant-1", route => route.fulfill(json({
      id: "plant-1", display_label: "Avocado innestato",
      internal_notes: "<script>private</script>", private_location: "Balcone"
    })));
    await page.route("**/api/v1/admin/taxa?*", route => route.fulfill(json({
      items: [{ id: "tax-1", name: "Persea americana" }], nextCursor: null
    })));
    await page.reload();
    await page.getByRole("button", { name: "Avocado innestato" }).waitFor();
    await page.getByRole("button", { name: "Avocado innestato" }).click();
    await page.getByText("<script>private</script>").waitFor();
    assert.equal(await page.locator("script").count(), 1, "Private values must remain text");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole("button", { name: "Specie e cultivar" }).click();
    await page.getByRole("button", { name: "Persea americana" }).waitFor();
    assert.deepEqual(pageErrors, []);
  } finally { await page.close(); }
});


test("logout admin: errore recuperabile e redirect Kinde solo dopo risposta valida", async () => {
  const page = await browser.newPage();
  let logoutCalls = 0;
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ authenticated: true })));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    const logoutDestination = "https://piantee-tests.kinde.com/logout?redirect=" +
      encodeURIComponent(url + "/");
    await page.route("https://piantee-tests.kinde.com/logout?*", route =>
      route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Logout Kinde simulato</h1>" }));
    await page.route("**/api/auth/logout", route => {
      logoutCalls++;
      assert.equal(route.request().method(), "POST");
      const headers = route.request().headers();
      assert.equal(headers.origin, url);
      // Chrome può omettere Sec-Fetch-Site nella richiesta intercettata;
      // il Worker accetta header assente o same-origin, mai cross-site.
      if (headers["sec-fetch-site"] !== undefined) {
        assert.equal(headers["sec-fetch-site"], "same-origin");
      }
      return route.fulfill(logoutCalls === 1 ?
        json({ error: { code: "service_unavailable" } }, 503) :
        json({ logoutUrl: logoutDestination }));
    });

    await page.goto(url + "/admin.html");
    await page.getByText("Accesso verificato.").waitFor();
    const logout = page.getByRole("button", { name: "Esci" });
    page.once("dialog", async dialog => {
      assert.equal(dialog.type(), "confirm");
      await dialog.dismiss();
    });
    await logout.click();
    assert.equal(logoutCalls, 0);
    assert.equal(await logout.isEnabled(), true);
    assert.equal(new URL(page.url()).pathname, "/admin.html");
    page.once("dialog", dialog => dialog.accept());
    await logout.click();
    await page.getByText("Non è stato possibile disconnettersi. Riprova.").waitFor();
    assert.equal(await logout.isEnabled(), true);
    assert.equal(new URL(page.url()).pathname, "/admin.html");
    page.once("dialog", dialog => dialog.accept());
    await logout.click();
    await page.getByRole("heading", { name: "Logout Kinde simulato" }).waitFor();
    assert.equal(page.url(), logoutDestination);
    assert.equal(logoutCalls, 2);
    assert.deepEqual(failures, []);
  } finally { await page.close(); }
});

test("admin mobile: aggiunta specie e pianta, reazione a conflitto senza perdere input", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 690 } });
  let species = [], plants = [], conflict = false, taxonId = null;
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/taxa?*", route =>
      route.fulfill(json({items:species,nextCursor:null})));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({items:plants,nextCursor:null})));
    await page.route("**/api/v1/admin/taxa", async route => {
      assert.equal(route.request().method(),"POST");
      if(conflict) { await route.fulfill(json({error:{code:"conflict"}},409));return; }
      const data=route.request().postDataJSON();
      assert.equal(data.name,"Avocado");
      assert.equal(data.kind,"species");
      taxonId=data.id;
      species=[{id:taxonId,name:data.name,kind:data.kind,version:1}];
      await route.fulfill(json({id:taxonId,version:1},201));
    });
    await page.route("**/api/v1/admin/cultivars?*", route =>
      route.fulfill(json({items:[]})));
    await page.route("**/api/v1/admin/seed-lots?*", route =>
      route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens", async route => {
      const data=route.request().postDataJSON();
      assert.equal(data.taxon_id,taxonId);
      assert.equal(data.display_label,"Avocado balcone");
      plants=[{id:data.id,taxon_name:"Avocado",display_label:data.display_label,version:1}];
      await route.fulfill(json({id:data.id,code:"ABC234",version:1},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    await page.locator("#new-taxon-kind").selectOption("species");
    await page.getByRole("button",{name:"Salva specie"}).click();
    await page.waitForFunction(()=>document.querySelector("#new-specimen-taxon").options.length===2);
    await page.locator('[data-create="specimen-create"]').click();
    await page.getByLabel("Specie",{exact:true}).selectOption(taxonId);
    await page.getByLabel("Etichetta (facoltativa)").fill("Avocado balcone");
    await page.waitForFunction(()=>!document.querySelector("#new-specimen-cultivar").disabled && !document.querySelector("#new-specimen-lot").disabled);
    await page.getByRole("button",{name:"Salva pianta"}).click();
    await page.getByRole("button",{name:"Avocado balcone"}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    conflict=true;
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    await page.getByRole("button",{name:"Salva specie"}).click();
    await page.getByText(/Conflitto: il record/).waitFor();
    assert.equal(await page.getByLabel("Nome comune").inputValue(),"Avocado");
  } finally {await page.close();}
});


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
    await page.getByRole("button",{name:"Lotti di semina"}).click();
    await page.getByRole("button",{name:"Semi passiflora"}).waitFor();
    await page.getByRole("button",{name:"Semi passiflora"}).click();
    await page.getByText("RISERVATO").waitFor();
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
    assert.equal(await page.getByRole("button",{name:"Esci"}).isDisabled(),true);
    assert.equal(await page.locator(".admin-navigation button:disabled").count(),4);
    release();
    await page.getByText("Esito del salvataggio non confermato. I campi compilati sono stati conservati. Controlla l’inventario o il diario prima di riprovare.").waitFor();
    assert.equal(await name.inputValue(),"Avocado");
    assert.equal(await name.isEnabled(),true);
    assert.equal(await page.getByRole("button",{name:"Esci"}).isEnabled(),true);
    assert.equal(await page.locator(".admin-navigation button:disabled").count(),0);
  } finally {if(release)release();await page.close();}
});


test("gestionale responsive: pannelli, bozze, filtri locali, dashboard e modifica cultivar",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const plants=[{id:"p1",display_label:"Avocado",taxon_name:"Avocado",code:"ABC123",published_at:null,version:1},
    {id:"p2",display_label:"Mango",taxon_name:"Mango",code:"DEF456",published_at:"2026-11-18T12:00:00Z",version:1}];
  let cultivarVersion=1;
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:plants,nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({items:[{id:"t1",name:"Avocado",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa/t1",route=>route.fulfill(json({id:"t1",name:"Avocado",kind:"species",version:1,growth_habit:"Arboreo",cold_min_c:0})));
    await page.route("**/api/v1/admin/cultivars?*",route=>route.fulfill(json({items:[{id:"c1",taxon_id:"t1",name:"Bacon",fruit_notes:null,pollination:null,cold_min_c:0,cold_notes:null,cold_source_url:null,version:cultivarVersion}]})));
    await page.route("**/api/v1/admin/cultivars/c1",route=>{
      assert.equal(route.request().method(),"PATCH");
      const body=route.request().postDataJSON();assert.equal(body.version,cultivarVersion);assert.equal(body.name,"Bacon");
      assert.equal(body.fruit_notes,"Frutto di prova");
      assert.equal(body.pollination,"Impollinazione test");
      assert.equal(body.cold_min_c,0,"Lo zero non deve diventare un campo vuoto");
      assert.equal(body.cold_notes,"Fonte sperimentale");
      assert.equal(body.cold_source_url,"https://example.test/studio");
      return route.fulfill(json({id:"c1",version:++cultivarVersion}));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Avocado",exact:true}).waitFor();
    for(const width of [320,390,768,1024,1440]){
      await page.setViewportSize({width,height:740});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      const layout = await page.evaluate(() => ({
        forms: getComputedStyle(document.querySelector(".admin-forms")).display,
        navigation: getComputedStyle(document.querySelector(".admin-navigation")).position
      }));
      assert.equal(layout.forms, "block", "I moduli rimangono un solo pannello alla larghezza " + width);
      assert.equal(layout.navigation, width >= 1000 ? "sticky" : "fixed",
        "La navigazione deve seguire il dispositivo alla larghezza " + width);
    }
    await page.setViewportSize({width:320,height:740});
    await page.locator("#inventory-query").fill("#DEF456");
    assert.equal(await page.locator("#admin-list button").count(),1);
    await page.locator("#inventory-query").fill("");
    await page.locator("#inventory-publication").selectOption("private");
    assert.equal(await page.locator("#admin-list button").count(),1);
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Bozza");
    await page.locator("#new-taxon-kind").selectOption("species");
    await page.locator('[data-create="specimen-create"]').click();
    await page.locator('[data-create="taxon-create"]').click();
    assert.equal(await page.getByLabel("Nome comune").inputValue(),"Bozza");
    assert.equal(await page.locator("#new-taxon-kind").inputValue(),"species");
    await page.getByRole("button",{name:"Panoramica",exact:true}).click();
    await page.waitForFunction(()=>document.querySelector("#metric-plants").textContent==="2");
    assert.equal(await page.locator("#metric-public").innerText(),"1");
    assert.equal(await page.locator("#metric-private").innerText(),"1");
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    assert.equal(await page.locator("#inventory-publication").inputValue(),"private");
    await page.getByRole("button",{name:"Specie e cultivar",exact:true}).click();
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    assert.equal(await page.locator('#admin-detail select[name="kind"]').inputValue(),"species");
    assert.equal(await page.locator('#admin-detail input[name="growth_habit"]').inputValue(),"Arboreo");
    assert.match(await page.locator("#edit-pollination-filter-hint").innerText(),/Autofertile/);
    await page.getByRole("button",{name:"Carica cultivar"}).click();
    assert.equal(await page.locator("#cultivar-c1-pollination").getAttribute("aria-describedby"),
      "cultivar-c1-pollination-filter-hint");
    assert.equal(await page.locator("#cultivar-c1-cold_min_c").inputValue(),"0");
    await page.locator("#cultivar-c1-fruit_notes").fill("Frutto di prova");
    await page.locator("#cultivar-c1-pollination").fill("Impollinazione test");
    await page.locator("#cultivar-c1-cold_notes").fill("Fonte sperimentale");
    await page.locator("#cultivar-c1-cold_source_url").fill("https://example.test/studio");
    await page.getByRole("button",{name:"Salva cultivar esistente"}).click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(cultivarVersion,2);
  } finally {await page.close();}
});


test("admin: associazioni indisponibili o incoerenti impediscono di salvare e il retry conserva la bozza", async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  let failCultivar=true,wrongLot=true,malformedCode=true,posts=0,plants=[],createId=null;
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({
      items:[{id:"t1",name:"Avocado",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:plants,nextCursor:null})));
    await page.route("**/api/v1/admin/cultivars?*",route=>failCultivar?
      route.fulfill(json({error:{code:"service_unavailable"}},503)):
      route.fulfill(json({items:[{id:"c1",taxon_id:"t1",name:"Bacon",version:1}]})));
    await page.route("**/api/v1/admin/seed-lots?*",route=>route.fulfill(json({
      items:[{id:"l1",taxon_id:wrongLot?"other":"t1",label:"Lotto avocado",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens",route=>{
      posts++;
      const payload=route.request().postDataJSON();
      assert.deepEqual({...payload,id:null},{taxon_id:"t1",cultivar_id:"c1",seed_lot_id:"l1",
        display_label:"Bozza avocado",private_location:null,internal_notes:null,id:null});
      if(createId)assert.equal(payload.id,createId,"uncertain retry must keep its UUID");
      else createId=payload.id;
      if(malformedCode)return route.fulfill(json({id:payload.id,code:234567,version:1},201));
      plants=[{id:payload.id,display_label:"Bozza avocado",taxon_name:"Avocado",version:1}];
      return route.fulfill(json({id:payload.id,code:"ABC234",version:1},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator("#new-specimen-taxon").selectOption("t1");
    await page.locator("#new-specimen-label").fill("Bozza avocado");
    const retry=page.getByRole("button",{name:"Riprova associazioni"});
    const save=page.getByRole("button",{name:"Salva pianta"});
    await retry.waitFor();
    assert.equal(await save.isDisabled(),true);
    assert.equal(await page.locator("#new-specimen-cultivar").isDisabled(),true);
    assert.equal(await page.locator("#new-specimen-lot").isDisabled(),true);
    // Also cover a programmatic submit that does not use the disabled button.
    await page.locator("#specimen-create").evaluate(form=>form.requestSubmit());
    await page.getByText("Verifica le associazioni della specie prima di salvare.").waitFor();
    assert.equal(posts,0);
    failCultivar=false;
    await retry.click();
    await page.waitForFunction(()=>!document.querySelector("#new-specimen-cultivar").disabled);
    await page.locator("#new-specimen-cultivar").selectOption("c1");
    await retry.waitFor();
    assert.equal(await save.isDisabled(),true);
    wrongLot=false;
    await retry.click();
    await page.waitForFunction(()=>!document.querySelector("#specimen-save").disabled);
    assert.equal(await page.locator("#new-specimen-cultivar").inputValue(),"c1");
    assert.equal(await page.locator("#new-specimen-label").inputValue(),"Bozza avocado");
    await page.locator("#new-specimen-lot").selectOption("l1");
    await save.click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await page.locator("#new-specimen-label").inputValue(),"Bozza avocado");
    assert.equal(await page.locator("#new-specimen-lot").inputValue(),"l1");
    assert.equal(posts,1);
    // Synthetic response did not create a record: explicitly retry with a valid receipt.
    malformedCode=false;
    await save.click();
    await page.getByRole("button",{name:"Bozza avocado"}).waitFor();
    assert.equal(posts,2);
  }finally{await page.close();}
});

