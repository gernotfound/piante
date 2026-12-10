import test from "node:test";
import assert from "node:assert/strict";
import { browser,url,json,registerTestEnvironment } from "./support.js";
registerTestEnvironment();
test("mobile: ubicazioni gerarchiche, vaso condiviso e storico rinvaso",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const locations=[],containers=[],placements=[];
  const root="/api/v1/admin/";
  try{
    await page.route("**"+root+"session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**"+root+"taxa?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**"+root+"specimens?*",route=>route.fulfill(json({items:[{
      id:"p1",display_label:"Passiflora",code:"ABC234",published_at:null,version:1
    }],nextCursor:null})));
    await page.route("**"+root+"specimens/p1",route=>route.fulfill(json({id:"p1",display_label:"Passiflora",code:"ABC234",published_at:null,version:1})));
    await page.route("**"+root+"specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**"+root+"locations?*",route=>route.fulfill(json({items:locations,nextCursor:null})));
    await page.route("**"+root+"containers?*",route=>route.fulfill(json({items:containers,nextCursor:null})));
    await page.route("**"+root+"locations",route=>{
      const body=route.request().postDataJSON();locations.unshift({...body,version:1,parent_name:locations.find(x=>x.id===body.parent_id)?.name??null});
      return route.fulfill(json({id:body.id,version:1},201));
    });
    await page.route("**"+root+"containers",route=>{
      const body=route.request().postDataJSON();assert.equal(body.capacity_l,60);
      containers.unshift({...body,version:1});return route.fulfill(json({id:body.id,version:1},201));
    });
    await page.route("**"+root+"specimens/p1/placements?*",route=>route.fulfill(json({items:placements,nextCursor:null})));
    await page.route("**"+root+"specimens/p1/placements",route=>{
      const body=route.request().postDataJSON();
      const pot=containers.find(x=>x.id===body.container_id),loc=locations.find(x=>x.id===body.location_id);
      if(body.supersedes_id)placements.find(x=>x.id===body.supersedes_id).superseded=1;
      placements.unshift({supersedes_id:null,voided:0,superseded:0,...body,specimen_id:"p1",container_name:pot?.name??null,capacity_l:pot?.capacity_l??null,location_name:loc?.name??null});
      return route.fulfill(json({...body,specimen_id:"p1"},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Aggiungi",exact:true}).click();
    await page.getByRole("button",{name:"Ubicazione",exact:true}).click();
    await page.getByLabel("Nome ubicazione",{exact:true}).fill("Casa");
    await page.getByRole("button",{name:"Salva ubicazione"}).click();
    await page.waitForFunction(()=>document.querySelector("#new-location-parent").options.length===2);
    await page.getByLabel("Nome ubicazione",{exact:true}).fill("Terrazzo");
    await page.getByLabel("Ubicazione superiore (facoltativa)").selectOption(locations[0].id);
    await page.getByRole("button",{name:"Salva ubicazione"}).click();
    await page.waitForFunction(()=>document.querySelector("#new-location-parent").options.length===3);
    await page.getByRole("button",{name:"Vaso",exact:true}).click();
    await page.getByLabel("Nome contenitore",{exact:true}).fill("Vaso 001");
    await page.getByLabel("Capacità (L)",{exact:true}).fill("60");
    await page.getByRole("button",{name:"Salva contenitore"}).click();
    await page.getByRole("button",{name:"Inventario",exact:true}).click();
    await page.getByRole("button",{name:"Passiflora",exact:true}).click();
    const section=page.locator("section").filter({has:page.getByRole("heading",{name:"Coltivazione e spostamenti",exact:true})}).last();
    await section.getByRole("button",{name:"Carica spostamenti"}).click();
    await section.getByLabel("Modalità di coltivazione").selectOption("container");
    await section.getByLabel("Contenitore",{exact:true}).selectOption(containers[0].id);
    await section.getByLabel("Data spostamento").fill("2026-11-18");
    await section.getByRole("button",{name:"Registra spostamento"}).click();
    await section.getByText("Vaso: Vaso 001 · 60 L",{exact:true}).waitFor();
    await section.getByLabel("Modalità di coltivazione").selectOption("ground");
    await section.getByLabel("Ubicazione",{exact:true}).selectOption({label:"Casa / Terrazzo"});
    await section.getByLabel("Data spostamento").fill("2026-12-01");
    await section.getByRole("button",{name:"Registra spostamento"}).click();
    await section.getByText("Piena terra · Terrazzo",{exact:true}).waitFor();
    assert.equal(await section.getByText("Vaso: Vaso 001 · 60 L",{exact:true}).count(),1);
    await section.getByRole("button",{name:"Correggi spostamento 2026-12-01"}).click();
    await section.getByLabel("Data spostamento").fill("2026-12-02");
    await section.getByRole("button",{name:"Salva correzione spostamento"}).click();
    await section.getByText("Spostamento corretto",{exact:true}).waitFor();
    assert.equal(placements[0].placed_on,"2026-12-02");
    assert.equal(await section.getByText("Spostamento sostituito — non conteggiato",{exact:true}).count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }finally{await page.close();}
});
