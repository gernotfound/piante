import test from "node:test";
import assert from "node:assert/strict";
import { browser,url,json,registerTestEnvironment } from "./support.js";
registerTestEnvironment();
const fields=["acquisition_source","rootstock","method","scion_label","flower_count","fruit_count","weight_g","water_l","product","dose","dose_unit","target","pollen_source","outcome","propagule_count","health_status","symptoms","death_cause"];
test("mobile: eventi tipizzati, quantità, filtro e recupero dopo ACK perso",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const root="/api/v1/admin/",rows=[];
  let posts=0,fail=true,pending;
  try{
    await page.route("**"+root+"session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**"+root+"specimens?*",route=>route.fulfill(json({items:[{
      id:"p1",display_label:"Guava",code:"ABC234",published_at:null,version:1
    }],nextCursor:null})));
    await page.route("**"+root+"specimens/p1",route=>route.fulfill(json({id:"p1",display_label:"Guava",code:"ABC234",published_at:null,version:1})));
    await page.route("**"+root+"specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**"+root+"specimens/p1/cultivation-events?*",route=>{
      const kind=new URL(route.request().url()).searchParams.get("kind");
      return route.fulfill(json({items:rows.filter(row=>!kind||row.kind===kind),nextCursor:null}));
    });
    await page.route("**"+root+"specimens/p1/cultivation-events",route=>{
      const body=route.request().postDataJSON();posts++;
      if(body.kind==="harvest"){
        assert.equal(body.fruit_count,3);assert.equal(body.weight_g,body.supersedes_id?400:350.5);
        assert.equal(Object.hasOwn(body,"water_l"),false);
        if(!body.supersedes_id){if(pending)assert.equal(body.id,pending);else pending=body.id;}
      }else if(body.kind==="watering"){
        assert.equal(body.water_l,0);assert.equal(Object.hasOwn(body,"fruit_count"),false);
      }else assert.fail("Unexpected event");
      const row={...Object.fromEntries(fields.map(key=>[key,null])),supersedes_id:null,voided:0,superseded:0,...body,specimen_id:"p1",created_at:"2026-12-09T10:00:00Z"};
      if(!rows.some(x=>x.id===row.id)){
        if(row.supersedes_id)rows.find(x=>x.id===row.supersedes_id).superseded=1;
        rows.unshift(row);
      }
      if(fail)return route.fulfill(json({error:{code:"service_unavailable"}},503));
      return route.fulfill(json(row,201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Guava",exact:true}).click();
    const section=page.locator(".admin-cultivation-events");
    await section.getByRole("button",{name:"Carica eventi di coltivazione"}).click();
    await section.getByLabel("Tipo di evento").selectOption("harvest");
    await section.getByLabel("Data evento").fill("2026-11-18");
    await section.getByLabel("Numero di frutti").fill("3");
    await section.getByLabel("Peso raccolto (g)").fill("350.5");
    page.once("dialog",dialog=>dialog.dismiss());
    await section.getByLabel("Tipo di evento").selectOption("watering");
    assert.equal(await section.getByLabel("Tipo di evento").inputValue(),"harvest");
    assert.equal(await section.getByLabel("Numero di frutti").inputValue(),"3");
    await section.getByRole("button",{name:"Registra evento"}).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await section.getByLabel("Peso raccolto (g)").inputValue(),"350.5");
    fail=false;
    await section.getByRole("button",{name:"Registra evento"}).click();
    await section.getByText("Peso raccolto (g): 350,5 g",{exact:true}).waitFor();
    assert.equal(rows.length,1);assert.equal(posts,2);
    await section.getByLabel("Tipo di evento").selectOption("watering");
    await section.getByLabel("Acqua (L)").fill("0");
    await section.getByRole("button",{name:"Registra evento"}).click();
    await section.getByText("Acqua (L): 0 L",{exact:true}).waitFor();
    assert.equal(rows.length,2);
    await section.getByLabel("Filtra eventi").selectOption("harvest");
    await section.getByText("1 eventi caricati.",{exact:true}).waitFor();
    assert.equal(await section.getByText("Acqua (L): 0 L",{exact:true}).count(),0);
    await section.getByRole("button",{name:"Correggi evento Raccolta 2026-11-18"}).click();
    assert.equal(await section.getByLabel("Peso raccolto (g)").inputValue(),"350.5");
    await section.getByLabel("Peso raccolto (g)").fill("400");
    await section.getByRole("button",{name:"Salva correzione evento"}).click();
    await section.getByText("Peso raccolto (g): 400 g",{exact:true}).waitFor();
    assert.equal(await section.getByText("Registrazione sostituita — non conteggiata",{exact:true}).count(),1);
    assert.equal(rows.length,3);
    await section.getByRole("button",{name:"Correggi evento Raccolta 2026-11-18"}).click();
    page.once("dialog",dialog=>dialog.accept());
    await section.getByRole("button",{name:"Annulla registrazione"}).click();
    await section.getByText("Registrazione annullata — non conteggiata",{exact:true}).waitFor();
    assert.equal(rows.length,4);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }finally{await page.close();}
});
