import test from "node:test";
import assert from "node:assert/strict";
import { browser,url,json,registerTestEnvironment } from "./support.js";
registerTestEnvironment();
test("mobile: ricerca globale, filtri applicati distinti dalle bozze e paginazione coerente",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const root="/api/v1/admin/";
  const row=(id,label)=>({id,display_label:label,code:"ABC234",published_at:null,version:1});
  let fail=false,release,started;
  const slow=new Promise(resolve=>{started=resolve;});
  let requested=[];
  try{
    await page.route("**"+root+"session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**"+root+"locations?*",route=>route.fulfill(json({items:[{id:"l1",name:"Casa",parent_id:null}],nextCursor:null})));
    await page.route("**"+root+"containers?*",route=>route.fulfill(json({items:[{id:"v1",name:"Vaso 001",capacity_l:60}],nextCursor:null})));
    await page.route("**"+root+"specimens?*",async route=>{
      const params=new URL(route.request().url()).searchParams;
      const q=params.get("q");requested.push(Object.fromEntries(params));
      if(!q)return route.fulfill(json({items:[row("p1","Prima pianta")],nextCursor:"original"}));
      if(q==="Fuori pagina"){
        assert.equal(params.get("mode"),"container");assert.equal(params.get("location_id"),"l1");
        assert.equal(params.get("min_capacity_l"),"60");
        if(fail)return route.fulfill(json({error:{code:"service_unavailable"}},503));
        if(params.get("cursor")==="match-page")return route.fulfill(json({items:[row("p3","Altro risultato")],nextCursor:null}));
        started();await new Promise(resolve=>{release=resolve;});
        return route.fulfill(json({items:[row("p2","Fuori pagina")],nextCursor:"match-page"}));
      }
      return route.fulfill(json({items:[row("p4","Nuova ricerca")],nextCursor:null}));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Prima pianta"}).waitFor();
    await page.getByText("Filtri di coltivazione",{exact:true}).click();
    await page.getByRole("button",{name:"Carica ubicazioni e vasi"}).click();
    await page.getByLabel("Ubicazione (incluse sottozone)").selectOption("l1");
    await page.getByLabel("Modalità",{exact:true}).selectOption("container");
    await page.getByLabel("Capacità minima (L)").fill("60");
    await page.locator("#inventory-query").fill("Fuori pagina");
    assert.equal(requested.length,1);
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await slow;
    await page.locator("#inventory-query").fill("Nuova ricerca");
    release();
    await page.getByRole("button",{name:"Fuori pagina",exact:true}).waitFor();
    assert.equal(await page.locator("#inventory-query").inputValue(),"Nuova ricerca");
    await page.getByText(/Filtri modificati, non ancora applicati/).waitFor();
    await page.getByRole("button",{name:"Carica altre"}).click();
    await page.getByRole("button",{name:"Altro risultato"}).waitFor();
    assert.equal(requested.at(-1).q,"Fuori pagina");assert.equal(requested.at(-1).cursor,"match-page");
    await page.locator("#inventory-query").fill("Fuori pagina");
    fail=true;
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await page.getByText(/Ricerca non riuscita/).waitFor();
    assert.equal(await page.getByRole("button",{name:"Altro risultato"}).count(),1);
    await page.locator("#inventory-query").fill("Nuova ricerca");
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await page.getByRole("button",{name:"Nuova ricerca"}).waitFor();
    assert.equal(await page.getByRole("button",{name:"Altro risultato"}).count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }finally{if(release)release();await page.close();}
});
