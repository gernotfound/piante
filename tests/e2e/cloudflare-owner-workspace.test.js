import test from "node:test";
import assert from "node:assert/strict";
import { browser, url, specimen, json, registerTestEnvironment } from "./support.js";

registerTestEnvironment();

test("gestionale responsive: pannelli, bozze, filtri globali, dashboard e modifica cultivar",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const plants=[{id:"p1",display_label:"Avocado",taxon_name:"Avocado",code:"ABC123",published_at:null,version:1},
    {id:"p2",display_label:"Mango",taxon_name:"Mango",code:"DEF456",published_at:"2026-11-18T12:00:00Z",version:1}];
  let cultivarVersion=1;
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>{
      const params=new URL(route.request().url()).searchParams;
      const q=params.get("q"),publication=params.get("publication");
      const items=plants.filter(row=>(!q||("#"+row.code).includes(q)||row.display_label.includes(q))&&
        (!publication||(publication==="private"?row.published_at===null:row.published_at!==null)));
      return route.fulfill(json({items,nextCursor:null}));
    });
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({items:[{id:"t1",name:"Avocado",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa/t1",route=>route.fulfill(json({id:"t1",name:"Avocado",kind:"species",version:1,growth_habit:"Arboreo",cold_min_c:0,harvest_months:[1,12],catalog_class:"fruit_tropical",pot_suitability:"conditional",pot_notes:null,aliases:["Aguacate"]})));
    await page.route("**/api/v1/admin/cultivars?*",route=>route.fulfill(json({items:[{id:"c1",taxon_id:"t1",name:"Bacon",fruit_notes:null,pollination:null,cold_min_c:0,cold_notes:null,cold_source_url:null,harvest_months:[7],pot_suitability:null,pot_notes:null,version:cultivarVersion}]})));
    await page.route("**/api/v1/admin/cultivars/c1",route=>{
      assert.equal(route.request().method(),"PATCH");
      const body=route.request().postDataJSON();assert.equal(body.version,cultivarVersion);assert.equal(body.name,"Bacon");
      assert.equal(body.fruit_notes,"Frutto di prova");
      assert.equal(body.pollination,"Impollinazione test");
      assert.equal(body.cold_min_c,0,"Lo zero non deve diventare un campo vuoto");
      assert.equal(body.cold_notes,"Fonte sperimentale");
      assert.equal(body.cold_source_url,"https://example.test/studio");
      assert.deepEqual(body.harvest_months,[7,9]);
      assert.equal(body.pot_suitability,"conditional");
      return route.fulfill(json({id:"c1",version:++cultivarVersion,harvest_months:body.harvest_months}));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Avocado",exact:true}).waitFor();
    for(const width of [320,360,390,430,768,1024,1440]){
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
    await page.getByText(/Filtri modificati, non ancora applicati/).waitFor();
    assert.equal(await page.locator("#admin-list button").count(),2);
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await page.getByRole("button",{name:"Avocado",exact:true}).waitFor({state:"detached"});
    assert.equal(await page.locator("#admin-list button").count(),1);
    await page.locator("#inventory-query").fill("");
    await page.locator("#inventory-publication").selectOption("private");
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await page.getByRole("button",{name:"Mango",exact:true}).waitFor({state:"detached"});
    assert.equal(await page.locator("#admin-list button").count(),1);
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Bozza");
    await page.locator("#new-taxon-kind").selectOption("species");
    // A reduced CSS viewport exercises reflow, not native browser zoom or physical rotation.
    for(const viewport of [{width:360,height:640},{width:568,height:320},{width:640,height:360},{width:1440,height:800},{width:320,height:740}]){
      await page.setViewportSize(viewport);
      assert.equal(await page.getByLabel("Nome comune").inputValue(),"Bozza");
      assert.equal(await page.locator("#new-taxon-kind").inputValue(),"species");
      const layout=await page.evaluate(()=>({
        overflow:document.documentElement.scrollWidth>innerWidth+1,
        navigation:getComputedStyle(document.querySelector(".admin-navigation")).position,
        touchTargets:[...document.querySelectorAll(".admin-navigation button")].every(button=>{
          const rect=button.getBoundingClientRect();
          return rect.width>=44&&rect.height>=44&&rect.left>=0&&rect.right<=innerWidth+1;
        })
      }));
      assert.equal(layout.overflow,false,"Overflow con bozza a "+viewport.width+" × "+viewport.height);
      assert.equal(layout.navigation,viewport.width>=1000?"sticky":"fixed");
      assert.equal(layout.touchTargets,true,"Navigazione utilizzabile a "+viewport.width+" × "+viewport.height);
    }
    await page.locator('[data-create="specimen-create"]').click();
    await page.locator('[data-create="taxon-create"]').click();
    assert.equal(await page.getByLabel("Nome comune").inputValue(),"Bozza");
    assert.equal(await page.locator("#new-taxon-kind").inputValue(),"species");
    await page.getByRole("button",{name:"Panoramica",exact:true}).click();
    await page.waitForFunction(()=>document.querySelector("#metric-plants").textContent==="2");
    assert.equal(await page.locator("#metric-public").innerText(),"1");
    assert.equal(await page.locator("#metric-private").innerText(),"1");
    for(const width of [320,390,768,1440]){
      await page.setViewportSize({width,height:740});
      const layout=await page.evaluate(()=>{
        const numbers=[...document.querySelectorAll(".dashboard-metric strong")].map(node=>node.getBoundingClientRect().top);
        return {overflow:document.documentElement.scrollWidth>innerWidth+1,aligned:Math.max(...numbers)-Math.min(...numbers)<=1};
      });
      assert.deepEqual(layout,{overflow:false,aligned:true},"Contatori leggibili e allineati a "+width+"px");
    }
    await page.setViewportSize({width:320,height:740});
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    assert.equal(await page.locator("#inventory-publication").inputValue(),"private");
    await page.locator("#inventory-archives > summary").click();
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
    assert.equal(await page.locator('form[data-field-prefix="cultivar-c1"]').getByRole("checkbox",{name:"Luglio"}).isChecked(),true);
    await page.locator('form[data-field-prefix="cultivar-c1"]').getByRole("checkbox",{name:"Settembre"}).check();
    await page.locator('form[data-field-prefix="cultivar-c1"] select[name="pot_suitability"]').selectOption("conditional");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.getByRole("button",{name:"Salva cultivar esistente"}).click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(cultivarVersion,2);
  } finally {await page.close();}
});


test("admin: associazioni indisponibili o incoerenti impediscono di salvare e il retry conserva la bozza", async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  let failCultivar=true,omitCultivar=false,wrongLot=true,malformedCode=true,posts=0,plants=[],createId=null;
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({
      items:[{id:"t1",name:"Avocado",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:plants,nextCursor:null})));
    await page.route("**/api/v1/admin/cultivars?*",route=>failCultivar?
      route.fulfill(json({error:{code:"service_unavailable"}},503)):
      route.fulfill(json({items:omitCultivar?[]:[{id:"c1",taxon_id:"t1",name:"Bacon",version:1}]})));
    await page.route("**/api/v1/admin/seed-lots?*",route=>route.fulfill(json({
      items:[{id:"l1",taxon_id:wrongLot?"other":"t1",label:"Lotto avocado",version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens",route=>{
      posts++;
      const payload=route.request().postDataJSON();
      assert.deepEqual({...payload,id:null},{taxon_id:"t1",cultivar_id:"c1",seed_lot_id:"l1",
        display_label:"Bozza avocado",temperature_min_c:-4.5,temperature_max_c:35,soil_ph_min:5.5,soil_ph_max:7,wind_min_kmh:0,wind_max_kmh:45,private_location:null,internal_notes:null,id:null});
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
    const ranges={temperature_min_c:-4.5,temperature_max_c:35,soil_ph_min:5.5,soil_ph_max:7,wind_min_kmh:0,wind_max_kmh:45};
    for(const [key,value] of Object.entries(ranges))await page.locator("#new-specimen-"+key).fill(String(value));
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
    wrongLot=false;omitCultivar=true;
    await retry.click();
    await retry.waitFor();
    assert.equal(await page.locator("#new-specimen-cultivar").inputValue(),"c1");
    assert.equal(await save.isDisabled(),true);
    omitCultivar=false;
    await retry.click();
    await page.waitForFunction(()=>!document.querySelector("#specimen-save").disabled);
    assert.equal(await page.locator("#new-specimen-cultivar").inputValue(),"c1");
    assert.equal(await page.locator("#new-specimen-label").inputValue(),"Bozza avocado");
    await page.locator("#new-specimen-lot").selectOption("l1");
    await page.locator("#new-specimen-temperature_min_c").fill("36");
    await save.click();
    await page.getByText("Il limite minimo non può superare quello massimo.").waitFor();
    assert.equal(posts,0);
    await page.locator("#new-specimen-temperature_min_c").fill("-4.5");
    await save.click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await page.locator("#new-specimen-label").inputValue(),"Bozza avocado");
    assert.equal(await page.locator("#new-specimen-lot").inputValue(),"l1");
    assert.equal(posts,1);
    for(const [key,value] of Object.entries(ranges))assert.equal(await page.locator("#new-specimen-"+key).inputValue(),String(value));
    // Synthetic response did not create a record: explicitly retry with a valid receipt.
    malformedCode=false;
    await save.click();
    await page.getByRole("button",{name:"Bozza avocado"}).waitFor();
    assert.equal(posts,2);
    for(const key of Object.keys(ranges))assert.equal(await page.locator("#new-specimen-"+key).inputValue(),"");
  }finally{await page.close();}
});



test("workspace: navigazione mobile essenziale, scheda affiancata su desktop e sezioni distinte",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const failures=[];
  page.on("pageerror",error=>failures.push(error.message));
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[
      {id:"plant-1",display_label:"Avocado in vaso",taxon_name:"Avocado",code:"ABC234",published_at:null,version:1,cover_photo_id:"30000000-0000-4000-8000-000000000001",profile_cold_min_c:0,temperature_min_c:-4.5,temperature_max_c:35,location_name:"Ubicazione dettagliata",height_cm:150},
      {id:"plant-2",display_label:"Mango",taxon_name:"Mango",code:"DEF234",published_at:"2026-12-01T10:00:00Z",version:1}
    ],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/plant-1",route=>route.fulfill(json({
      id:"plant-1",display_label:"Avocado in vaso",taxon_name:"Avocado",code:"ABC234",
      private_location:"Serra",internal_notes:"Nota interna"
    })));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Avocado in vaso"}).waitFor();
    assert.deepEqual(await page.locator(".admin-navigation button").allTextContents(),["Panoramica","Funzioni","Inventario","Aggiungi"]);
    assert.equal(await page.locator(".admin-navigation svg[aria-hidden='true']").count(),4);
    assert.equal(await page.locator("#inventory-new").count(),0);
    assert.equal(await page.locator("#bulk-interventions").isVisible(),false);
    assert.equal(await page.locator("#inventory-archives").evaluate(node=>node.open),false);
    assert.equal(await page.locator("#show-taxa").isVisible(),false);
    assert.equal(await page.locator("#show-lots").isVisible(),false);
    assert.equal(await page.locator("#show-containers").isVisible(),false);
    assert.equal(await page.locator(".admin-navigation #logout").count(),0);
    assert.equal(await page.locator(".admin-row-status").count(),2);
    assert.deepEqual(await page.locator(".admin-row-status").allTextContents(),["Privata","Pubblicata"]);
    const description=await page.getByRole("button",{name:"Avocado in vaso"}).getAttribute("aria-describedby");
    const descriptionParts=description.split(" ");
    assert.equal(await page.locator("#"+descriptionParts[0]).innerText(),"Privata");
    assert.match(await page.locator("#"+descriptionParts[1]).innerText(),/#ABC234/);
    const compact=page.locator('[data-record-id="plant-1"]');
    assert.match(await compact.innerText(),/Avocado/);
    assert.match(await compact.innerText(),/Min\. -4,5 °C/);
    assert.match(await compact.innerText(),/Max\. 35 °C/);
    assert.doesNotMatch(await compact.innerText(),/Ubicazione dettagliata|150 cm/);
    assert.equal(await page.locator('[data-record-id="plant-2"] .specimen-row-temperature').count(),0);
    assert.equal(await page.locator('[data-record-id="plant-2"] .specimen-row-cover').innerText(),"Senza foto");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await page.getByRole("button",{name:"Avocado in vaso"}).click();
    await page.locator("#admin-detail").waitFor({state:"visible"});
    assert.equal(await page.locator("#admin-detail").evaluate(node=>node.nextElementSibling.classList.contains("inventory-results")),true);
    assert.equal(await page.evaluate(()=>document.activeElement.id),"admin-detail-title");
    assert.equal(await page.locator("#admin-detail-fields").getByText("Nota interna").count(),1);
    await page.setViewportSize({width:1200,height:800});
    assert.equal(await page.locator("#inventory-browser").evaluate(node=>getComputedStyle(node).display),"grid");
    assert.equal(await page.locator(".admin-navigation").evaluate(node=>getComputedStyle(node).position),"sticky");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await page.getByRole("button",{name:"Chiudi dettaglio"}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("aria-label")),"Avocado in vaso");
    assert.equal(await page.locator("#inventory-browser").evaluate(node=>getComputedStyle(node).display),"block");
    await page.getByRole("button",{name:"Panoramica",exact:true}).click();
    await page.waitForFunction(()=>document.querySelector("#metric-plants").textContent==="2");
    assert.equal(await page.locator("#dashboard-status").innerText(),"");
    assert.equal(await page.getByText("Da dove vuoi iniziare?").count(),0);
    assert.equal(await page.locator("#dashboard-settings").evaluate(node=>node.open),false);
    assert.equal(await page.locator("#download-backup").isVisible(),false);
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    assert.equal(await page.locator("#create-panel").isVisible(),true);
    assert.equal(await page.locator("#specimen-create").isVisible(),true);
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    assert.equal(await page.locator("#specimen-create").isVisible(),true);
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    await page.locator("#inventory-archives > summary").click();
    await page.getByRole("button",{name:"Specie e cultivar",exact:true}).click();
    assert.equal(await page.locator("#inventory-archives").evaluate(node=>node.open),false);
    assert.equal(await page.evaluate(()=>document.activeElement.id),"admin-list-title");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    assert.equal(await page.locator("#taxon-create").isVisible(),true);
    assert.deepEqual(failures,[]);
  } finally {await page.close();}
});


test("workspace: paginazione durante un salvataggio non riattiva righe o filtri",async()=>{
  const page=await browser.newPage({viewport:{width:1024,height:740}});
  let releasePage,releaseWrite,startPage,startWrite;
  const pageStarted=new Promise(resolve=>{startPage=resolve;});
  const writeStarted=new Promise(resolve=>{startWrite=resolve;});
  try {
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",async route=>{
      const cursor=new URL(route.request().url()).searchParams.get("cursor");
      if(!cursor)return route.fulfill(json({items:[{id:"p1",display_label:"Avocado",code:"ABC234",published_at:null,version:1}],nextCursor:"page2"}));
      startPage();
      await new Promise(resolve=>{releasePage=resolve;});
      return route.fulfill(json({items:[{id:"p2",display_label:"Mango",code:"DEF234",published_at:null,version:1}],nextCursor:null}));
    });
    await page.route("**/api/v1/admin/specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",async route=>{
      if(route.request().method()==="GET")return route.fulfill(json({id:"p1",display_label:"Avocado",code:"ABC234",published_at:null,version:1}));
      assert.equal(route.request().method(),"PATCH");
      startWrite();
      await new Promise(resolve=>{releaseWrite=resolve;});
      return route.fulfill(json({error:{code:"service_unavailable"}},503));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    await page.locator("#edit-display_label").fill("Bozza");
    await page.locator("#load-more").click();
    await pageStarted;
    await page.getByRole("button",{name:"Salva modifiche"}).click();
    await writeStarted;
    releasePage();
    await page.getByRole("button",{name:"Mango",exact:true}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Mango",exact:true}).isDisabled(),true);
    assert.equal(await page.locator("#inventory-query").isDisabled(),true);
    assert.equal(await page.locator("#logout").isDisabled(),true);
    releaseWrite();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await page.locator("#edit-display_label").inputValue(),"Bozza");
    assert.equal(await page.getByRole("button",{name:"Mango",exact:true}).isEnabled(),true);
    assert.equal(await page.locator("#inventory-query").isEnabled(),true);
    assert.equal(await page.locator("#logout").isEnabled(),true);
  } finally {if(releasePage)releasePage();if(releaseWrite)releaseWrite();await page.close();}
});

test("workspace: una scheda lenta non sottrae il focus al filtro e la chiusura ha un fallback",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  let start,release;
  const started=new Promise(resolve=>{start=resolve;});
  try {
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>{
      const q=new URL(route.request().url()).searchParams.get("q");
      const items=[
        {id:"p1",display_label:"Avocado",code:"ABC234",published_at:null},
        {id:"p2",display_label:"Avocado",code:"DEF234",published_at:null}
      ].filter(row=>!q||row.code.includes(q));
      return route.fulfill(json({items,nextCursor:null}));
    });
    await page.route("**/api/v1/admin/specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",async route=>{
      start();
      await new Promise(resolve=>{release=resolve;});
      return route.fulfill(json({id:"p1",display_label:"Avocado",code:"ABC234"}));
    });
    await page.goto(url+"/admin.html");
    const rows=page.getByRole("button",{name:"Avocado",exact:true});
    await rows.first().waitFor();
    assert.match(await rows.first().getAttribute("aria-describedby"),/admin-row-meta-p1/);
    assert.match(await rows.nth(1).getAttribute("aria-describedby"),/admin-row-meta-p2/);
    await rows.first().click();
    await started;
    await page.locator("#inventory-query").fill("DEF234");
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await page.locator('[data-record-id="p1"]').waitFor({state:"detached"});
    await page.locator("#inventory-query").focus();
    release();
    await page.locator("#admin-detail").waitFor({state:"visible"});
    assert.equal(await page.evaluate(()=>document.activeElement.id),"inventory-query");
    await page.getByRole("button",{name:"Chiudi dettaglio"}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),"admin-list-title");
  } finally {if(release)release();await page.close();}
});

test("workspace: un read-back 403 obsoleto non sospende la sessione ripristinata",async()=>{
  const page=await browser.newPage({viewport:{width:390,height:740}});
  let sessionCalls=0, releaseOld, oldStarted;
  const oldCheck=new Promise(resolve=>{oldStarted=resolve;});
  try {
    await page.route("**/api/v1/admin/session",async route=>{
      sessionCalls++;
      if(sessionCalls===2){
        oldStarted();
        await new Promise(resolve=>{releaseOld=resolve;});
        return route.fulfill(json({error:{code:"forbidden"}},403));
      }
      if(sessionCalls===3)return route.fulfill(json({error:{code:"forbidden"}},403));
      return route.fulfill(json({authenticated:true}));
    });
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[
      {id:"p1",display_label:"Prima pianta"},{id:"p2",display_label:"Seconda pianta"}
    ],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",route=>route.fulfill(json({error:{code:"forbidden"}},403)));
    await page.route("**/api/v1/admin/specimens/p2",route=>route.fulfill(json({error:{code:"forbidden"}},403)));
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Prima pianta"}).click();
    await oldCheck;
    await page.getByRole("button",{name:"Seconda pianta"}).click();
    await page.getByRole("heading",{name:"Sessione scaduta"}).waitFor();
    await page.getByRole("button",{name:"Verifica nuovo accesso"}).click();
    await page.getByText(/Accesso ripristinato/).waitFor();
    const response=page.waitForResponse("**/api/v1/admin/session");
    releaseOld();
    await response;
    await page.waitForLoadState("networkidle");
    assert.equal(await page.locator("#admin-owner").isVisible(),true);
    assert.equal(await page.locator("#admin-reauth").isVisible(),false);
    assert.equal(sessionCalls,4);
  } finally {if(releaseOld)releaseOld();await page.close();}
});


test("workspace: i link al catalogo proteggono bozze nascoste e salvataggi in corso",async()=>{
  const page=await browser.newPage({viewport:{width:390,height:740}});
  let releaseWrite,startWrite;
  const writing=new Promise(resolve=>{startWrite=resolve;});
  try {
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[
      {id:"p1",display_label:"Avocado",code:"ABC234",published_at:null,version:1}
    ],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",route=>route.fulfill(json({
      id:"p1",display_label:"Avocado",code:"ABC234",published_at:null,version:1
    })));
    await page.route("**/api/v1/admin/specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa",async route=>{
      const body=route.request().postDataJSON();
      startWrite();
      await new Promise(resolve=>{releaseWrite=resolve;});
      return route.fulfill(json({id:body.id,version:1},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Bozza specie");
    const catalog=page.getByRole("link",{name:"Catalogo",exact:true});
    const logo=page.getByRole("link",{name:"Piantee, home del gestionale"});
    await logo.click();
    assert.equal(await page.locator("#inventory-panel").isVisible(),true);
    page.once("dialog",dialog=>{assert.match(dialog.message(),/modifiche non salvate/);return dialog.dismiss();});
    await catalog.click();
    assert.equal(new URL(page.url()).pathname,"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    assert.equal(await page.getByLabel("Nome comune").inputValue(),"Bozza specie");
    await page.getByRole("button",{name:"Salva specie"}).click();
    await writing;
    await logo.click();
    assert.equal(new URL(page.url()).pathname,"/admin.html");
    assert.equal(await page.locator("#create-panel").isVisible(),true);
    releaseWrite();
    await page.getByText("Salvato correttamente.").waitFor();
    await page.waitForFunction(()=>document.querySelector("#new-taxon-name").value==="");
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    await page.locator("#edit-display_label").fill("Bozza pianta");
    page.once("dialog",dialog=>{assert.match(dialog.message(),/modifiche non salvate/);return dialog.dismiss();});
    await logo.click();
    assert.equal(await page.locator("#edit-display_label").inputValue(),"Bozza pianta");
    await page.locator("#inventory-archives > summary").click();
    page.once("dialog",dialog=>{assert.match(dialog.message(),/modifiche non salvate/);return dialog.dismiss();});
    await page.getByRole("button",{name:"Specie e cultivar",exact:true}).click();
    assert.equal(await page.locator("#inventory-archives").evaluate(node=>node.open),true);
    assert.equal(await page.locator("#edit-display_label").inputValue(),"Bozza pianta");
    assert.equal(await page.locator("#show-specimens").getAttribute("aria-pressed"),"true");
    await page.locator("#edit-display_label").fill("Avocado");
    await page.getByRole("button",{name:"Specie e cultivar",exact:true}).click();
    await logo.click();
    assert.equal(await page.locator("#show-specimens").getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("#admin-detail").isVisible(),false);
    await catalog.click();
    await page.waitForURL(url+"/");
  } finally {if(releaseWrite)releaseWrite();await page.close();}
});

test("workspace: associazioni in volo non modificano i controlli durante una scrittura",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  let releaseTaxa,releasePost,startTaxa,startPost;
  const taxaStarted=new Promise(r=>{startTaxa=r;});
  const postStarted=new Promise(r=>{startPost=r;});
  try{
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*",async route=>{
      startTaxa();await new Promise(r=>{releaseTaxa=r;});
      await route.fulfill(json({items:[{id:"t1",name:"Avocado",version:1}],nextCursor:null}));
    });
    await page.route("**/api/v1/admin/containers",async route=>{
      const body=route.request().postDataJSON();startPost();
      await new Promise(r=>{releasePost=r;});
      await route.fulfill(json({id:body.id,version:1},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await taxaStarted;
    await page.getByRole("button",{name:"Vaso",exact:true}).click();
    await page.getByLabel("Nome contenitore",{exact:true}).fill("Vaso di prova");
    await page.getByRole("button",{name:"Salva contenitore"}).click();
    await postStarted;
    const response=page.waitForResponse(response=>response.url().includes("/api/v1/admin/taxa?"));
    releaseTaxa();
    await (await response).finished();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.locator("#new-specimen-taxon").isDisabled(),true);
    assert.equal(await page.locator("#new-specimen-taxon option").count(),1);
    releasePost();
    await page.waitForFunction(()=>document.querySelector("#new-specimen-taxon").options.length===2);
    assert.equal(await page.locator("#new-specimen-taxon").isDisabled(),false);
  }finally{releaseTaxa?.();releasePost?.();await page.close();}
});


test("workspace: accesso diretto alle azioni e ai risultati senza intestazioni introduttive",async()=>{
  const page=await browser.newPage({viewport:{width:1440,height:800}});
  try {
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[
      {id:"p1",display_label:"Avocado operativo",taxon_name:"Avocado",code:"ABC234",published_at:null,version:1}
    ],nextCursor:null})));
    await page.goto(url+"/admin.html");
    const row=page.getByRole("button",{name:"Avocado operativo",exact:true});
    await row.waitFor();
    assert.equal(await page.locator("#inventory-panel").isVisible(),true);
    assert.equal(await page.getByRole("heading",{name:"Le mie piante",exact:true,level:1}).isVisible(),true);
    assert.equal(await page.locator("#logout").isVisible(),false);
    assert.equal(await page.locator("#dashboard-panel #logout").count(),1);
    assert.equal(await page.locator("#auth-status").evaluate(node=>getComputedStyle(node).position),"absolute");
    assert.equal(await page.getByText("Piantee / Spazio di lavoro",{exact:true}).count(),0);
    assert.equal(await page.getByText("Archivio botanico",{exact:true}).count(),0);
    for(const viewport of [{width:1440,height:800},{width:390,height:844},{width:320,height:740}]){
      await page.setViewportSize(viewport);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      const nav=await page.locator(".admin-navigation").boundingBox();
      const bottom=viewport.width<1000?nav.y:viewport.height;
      for(const selector of ["#inventory-query","#inventory-filter-apply","#inventory-filter-reset"]){
        const bounds=await page.locator(selector).boundingBox();
        assert.ok(bounds && bounds.height>=44 && bounds.y>=0 && bounds.y+bounds.height<=bottom,
          selector+" deve essere subito raggiungibile a "+viewport.width+"px: "+JSON.stringify({bounds,bottom}));
      }
      const bounds=await row.boundingBox();
      if(viewport.width>=390)assert.ok(bounds && bounds.y+bounds.height<=bottom,
        "La prima pianta deve essere visibile sopra la navigazione a "+viewport.width+"px: "+JSON.stringify({bounds,bottom}));
    }
    await page.locator("#inventory-query").fill("Avocado");
    await page.locator("#inventory-advanced summary").click();
    await page.locator("#filter-min-height").fill("20");
    await page.locator("#inventory-advanced summary").click();
    assert.equal(await page.locator("#filter-min-height").inputValue(),"20");
    assert.equal(await page.locator("#inventory-query").inputValue(),"Avocado");
  }finally{await page.close();}
});
