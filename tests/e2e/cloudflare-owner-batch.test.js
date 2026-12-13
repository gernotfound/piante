import test from "node:test";
import assert from "node:assert/strict";
import { browser,url,json,registerTestEnvironment } from "./support.js";
registerTestEnvironment();
test("mobile: creazione multipla e intervento su selezione attraverso pagine, senza duplicati dopo ACK perso",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const root="/api/v1/admin/";
  const plants=[];let pendingCreate,pendingEvent,createAttempts=0,eventAttempts=0,confirmedEvents=[];
  try{
    await page.route("**"+root+"session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**"+root+"taxa?*",route=>route.fulfill(json({items:[{id:"t1",name:"Avocado",version:1}],nextCursor:null})));
    await page.route("**"+root+"cultivars?*",route=>route.fulfill(json({items:[]})));
    await page.route("**"+root+"seed-lots?*",route=>route.fulfill(json({items:[{id:"l1",taxon_id:"t1",label:"Lotto",version:1}],nextCursor:null})));
    await page.route("**"+root+"specimens?*",route=>{
      const cursor=new URL(route.request().url()).searchParams.get("cursor");
      return route.fulfill(json({items:cursor?plants.slice(1):plants.slice(0,1),nextCursor:!cursor&&plants.length>1?"other-page":null}));
    });
    await page.route("**"+root+"specimens",route=>{
      const body=route.request().postDataJSON();createAttempts++;
      assert.equal(body.quantity,3);assert.equal(body.seed_lot_id,"l1");
      if(pendingCreate)assert.equal(body.id,pendingCreate);
      else{
        pendingCreate=body.id;
        for(let i=1;i<=3;i++)plants.push({id:crypto.randomUUID(),code:"ABC23"+(i+1),version:1,display_label:"Avocado "+i+"/3",published_at:null});
      }
      if(createAttempts===1)return route.fulfill(json({error:{code:"service_unavailable"}},503));
      return route.fulfill(json({id:body.id,quantity:3,items:plants.map(({id,code,version})=>({id,code,version}))},201));
    });
    await page.route("**"+root+"cultivation-events/batch",route=>{
      const body=route.request().postDataJSON();eventAttempts++;
      assert.deepEqual(body.specimen_ids,[plants[0].id,plants[1].id].sort());
      assert.equal(body.kind,"watering");assert.equal(body.water_l,1.5);
      if(pendingEvent)assert.equal(body.id,pendingEvent);
      else{
        pendingEvent=body.id;
        confirmedEvents=body.specimen_ids.map(specimen_id=>({id:crypto.randomUUID(),specimen_id}));
      }
      if(eventAttempts===1)return route.fulfill(json({error:{code:"service_unavailable"}},503));
      return route.fulfill(json({id:body.id,quantity:2,items:confirmedEvents},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.locator("#new-specimen-taxon").selectOption("t1");
    await page.locator("#new-specimen-lot").selectOption("l1");
    await page.getByLabel("Numero di esemplari").fill("3");
    await page.locator("#new-specimen-label").fill("Avocado");
    for(let i=0;i<2;i++){
      page.once("dialog",dialog=>dialog.accept());
      await page.locator("#specimen-save").click();
      if(i===0){
        await page.getByText(/Esito del salvataggio non confermato/).waitFor();
        assert.equal(await page.getByLabel("Numero di esemplari").inputValue(),"3");
      }
    }
    await page.getByRole("button",{name:"Avocado 1/3",exact:true}).waitFor();
    assert.equal(plants.length,3);assert.equal(createAttempts,2);
    assert.equal(await page.locator("#bulk-interventions").isVisible(),false);
    await page.getByRole("button",{name:"Funzioni",exact:true}).click();
    assert.equal(await page.locator("#inventory-panel").isVisible(),false);
    await page.getByRole("button",{name:"Interventi multipli",exact:true}).click();
    assert.equal(await page.locator("#show-functions").getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("#functions-workspace #inventory-content").count(),1);
    assert.equal(await page.locator("#inventory-archives").isVisible(),false);
    await page.getByRole("button",{name:"Avocado 1/3",exact:true}).click();
    await page.getByText("1 piante selezionate",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Carica altre"}).click();
    await page.getByRole("button",{name:"Avocado 2/3",exact:true}).click();
    await page.getByText("2 piante selezionate",{exact:true}).waitFor();
    await page.getByLabel("Tipo di intervento").selectOption("watering");
    await page.getByLabel("Acqua (L)").fill("1.5");
    for(let i=0;i<2;i++){
      page.once("dialog",dialog=>dialog.accept());
      await page.getByRole("button",{name:"Registra intervento multiplo"}).click();
      if(i===0){
        await page.getByText(/Esito del salvataggio non confermato/).waitFor();
        assert.equal(await page.getByLabel("Acqua (L)").inputValue(),"1.5");
        assert.equal(await page.getByText("2 piante selezionate",{exact:true}).count(),1);
        page.once("dialog",dialog=>dialog.dismiss());
        await page.getByRole("button",{name:"Inventario",exact:true}).click();
        assert.equal(await page.locator("#show-functions").getAttribute("aria-pressed"),"true");
        assert.equal(await page.getByLabel("Acqua (L)").inputValue(),"1.5");
      }
    }
    await page.getByText("2 interventi registrati.",{exact:true}).waitFor();
    assert.equal(eventAttempts,2);assert.equal(confirmedEvents.length,2);
    assert.equal(await page.getByText("0 piante selezionate",{exact:true}).count(),1);
    await page.getByRole("button",{name:"Chiudi interventi"}).click();
    assert.equal(await page.locator("#functions-menu").isVisible(),true);
    assert.equal(await page.locator("#functions-workspace").isVisible(),false);
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    assert.equal(await page.locator("#inventory-panel #inventory-content").count(),1);
    assert.equal(await page.locator("#admin-list .admin-row[aria-pressed]").count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }finally{await page.close();}
});

test("Funzioni: archivio precedente e bozze conservati, nessun selettore duplicato",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const plant={id:"p1",code:"ABC234",display_label:"Avocado",taxon_id:null,version:1,published_at:null};
  try{
    await page.route("**/api/v1/admin/session",r=>r.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",r=>r.fulfill(json({items:[plant],nextCursor:null})));
    await page.route("**/api/v1/admin/taxa?*",r=>r.fulfill(json({items:[{id:"t1",name:"Persea",version:1}],nextCursor:null})));
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Avocado",exact:true}).waitFor();
    await page.locator("#inventory-query").fill("Bozza filtro");
    await page.locator("#inventory-archives > summary").click();
    await page.locator("#show-taxa").click();
    await page.getByRole("button",{name:"Persea",exact:true}).waitFor();
    await page.getByRole("button",{name:"Funzioni",exact:true}).click();
    await page.locator("#bulk-interventions").click();
    await page.getByRole("button",{name:"Avocado",exact:true}).waitFor();
    assert.equal(await page.locator("#inventory-query").inputValue(),"Bozza filtro");
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    page.once("dialog",dialog=>dialog.dismiss());
    await page.getByRole("button",{name:"Chiudi interventi"}).click();
    assert.equal(await page.locator("#functions-workspace").isVisible(),true);
    assert.equal(await page.getByText("1 piante selezionate",{exact:true}).count(),1);
    page.once("dialog",dialog=>dialog.accept());
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    await page.getByRole("button",{name:"Persea",exact:true}).waitFor();
    assert.equal(await page.locator("#inventory-content").count(),1);
    assert.equal(await page.locator("#show-taxa").getAttribute("aria-pressed"),"true");
    await page.locator("#inventory-archives > summary").click();
    await page.locator("#show-specimens").click();
    assert.equal(await page.locator("#inventory-query").inputValue(),"Bozza filtro");
    await page.getByRole("button",{name:"Avocado",exact:true}).waitFor();
    assert.equal(await page.locator("#admin-list .admin-row[aria-pressed]").count(),0);
    assert.equal(await page.locator("#admin-detail").isVisible(),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }finally{await page.close();}
});
