import test from "node:test";
import assert from "node:assert/strict";
import { browser, url, json, registerTestEnvironment } from "./support.js";
registerTestEnvironment();

test("mobile: registra misure numeriche, storico e recupero dopo ACK perso",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const rows=[];let pendingId,fail=true,posts=0;
  try {
    await page.route("**/api/v1/admin/session",route=>route.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",route=>route.fulfill(json({items:[{
      id:"p1",display_label:"Avocado",code:"ABC234",published_at:null,version:1}],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1",route=>route.fulfill(json({
      id:"p1",display_label:"Avocado",code:"ABC234",published_at:null,version:1
    })));
    await page.route("**/api/v1/admin/specimens/p1/journal?*",route=>route.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1/measurements?*",route=>route.fulfill(json({items:rows,nextCursor:null})));
    await page.route("**/api/v1/admin/specimens/p1/measurements",route=>{
      const body=route.request().postDataJSON();posts++;
      assert.equal(body.height_cm,0);assert.equal(body.stem_diameter_mm,3.5);assert.equal(body.crown_width_cm,null);
      if(pendingId)assert.equal(body.id,pendingId);
      else {
        pendingId=body.id;
        rows.push({...body,specimen_id:"p1",version:1,created_at:"2026-12-09T10:00:00Z"});
      }
      if(fail)return route.fulfill(json({error:{code:"service_unavailable"}},503));
      return route.fulfill(json({...body,specimen_id:"p1",version:1},201));
    });
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Avocado",exact:true}).click();
    const section=page.locator(".admin-measurements");
    await section.getByRole("button",{name:"Registra misurazione"}).click();
    await section.getByText("Inserisci almeno una misurazione.").waitFor();
    assert.equal(posts,0);
    await section.getByLabel("Data misurazione").fill("2026-11-18");
    await section.getByLabel("Altezza (cm)").fill("0");
    await section.getByLabel("Diametro del fusto (mm)").fill("3.5");
    await section.getByRole("button",{name:"Registra misurazione"}).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await section.getByLabel("Altezza (cm)").inputValue(),"0");
    fail=false;
    await section.getByRole("button",{name:"Registra misurazione"}).click();
    await section.getByText("Diametro del fusto: 3,5 mm").waitFor();
    assert.equal(await section.getByText("Altezza: 0 cm",{exact:true}).count(),1);
    assert.equal(await section.getByLabel("Altezza (cm)").inputValue(),"");
    assert.equal(rows.length,1);assert.equal(posts,2);
    let patchAttempts=0;
    await page.route("**/api/v1/admin/specimens/p1/measurements/"+pendingId,route=>{
      assert.equal(route.request().method(),"PATCH");
      const body=route.request().postDataJSON();
      assert.equal(body.version,1);assert.equal(body.height_cm,25);
      patchAttempts++;
      if(patchAttempts===1){
        rows[0]={...rows[0],...body,version:2};
        return route.fulfill(json({error:{code:"service_unavailable"}},503));
      }
      assert.equal(rows[0].version,2);
      return route.fulfill(json({id:pendingId,specimen_id:"p1",...body,version:2}));
    });
    await section.getByRole("button",{name:"Correggi misurazione 18/11/2026"}).click();
    await section.getByLabel("Correggi altezza (cm)").fill("25");
    await section.getByRole("button",{name:"Salva correzione"}).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await section.getByLabel("Correggi altezza (cm)").inputValue(),"25");
    await section.getByRole("button",{name:"Salva correzione"}).click();
    await section.getByText("Altezza: 25 cm",{exact:true}).waitFor();
    assert.equal(patchAttempts,2);
    assert.equal(rows.length,1);
    rows.unshift({id:"m2",specimen_id:"p1",version:1,measured_on:"2026-12-01",height_cm:40,stem_diameter_mm:null,crown_width_cm:null});
    await section.getByRole("button",{name:"Aggiorna storico"}).click();
    await section.getByText("Variazione dall'ultima data: +15 cm",{exact:true}).waitFor();
    assert.equal(await section.locator("svg[role=img]").count(),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  }finally{await page.close();}
});
