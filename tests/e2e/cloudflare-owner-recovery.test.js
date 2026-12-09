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
    await page.route("**/api/v1/admin/taxa/t1",route=>route.fulfill(json({id:"t1",name:"Avocado",kind:"species",version:1})));
    await page.route("**/api/v1/admin/cultivars?*",async route=>{
      const snapshot={id:"c1",taxon_id:"t1",name:"Bacon",fruit_notes:fruitNotes,pollination:null,cold_min_c:null,cold_notes:null,cold_source_url:null,version};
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
      return route.fulfill(json({id:"c1",version:++version}));
    });
    await page.goto(url+"/admin.html");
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


test("admin: quota 429 e risposta HTML Cloudflare 5xx preservano UUID e bozza", async () => {
  const page = await browser.newPage();
  let firstId = null, attempts = 0;
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ authenticated: true })));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa", route => {
      const body = route.request().postDataJSON();
      attempts++;
      if (firstId === null) firstId = body.id;
      assert.equal(body.id, firstId, "retry dopo quota/errori non crea un nuovo UUID");
      assert.equal(body.name, "Pianta in bozza");
      if (attempts === 1) return route.fulfill(json({ error: { code: "rate_limited" } }, 429));
      if (attempts === 2) {
        return route.fulfill({
          status: 503,
          contentType: "text/html; charset=utf-8",
          body: "<html><body>Cloudflare quota/error 1027</body></html>"
        });
      }
      return route.fulfill(json({ id: firstId, version: 1 }, 201));
    });

    await page.goto(url + "/admin.html");
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Pianta in bozza");
    const save = page.getByRole("button", { name: "Salva specie" });
    for (const failedAttempt of [1, 2]) {
      await save.click();
      await page.getByText(/Esito del salvataggio non confermato/).waitFor();
      assert.equal(await page.getByLabel("Nome comune").inputValue(), "Pianta in bozza");
      assert.equal(attempts, failedAttempt, "nessun retry automatico dopo esito ambiguo");
    }
    await save.click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(attempts, 3);
    assert.equal(await page.getByLabel("Nome comune").inputValue(), "");
  } finally { await page.close(); }
});

test("admin: risposta persa e reload riusano lo stesso UUID senza conservare bozze", async () => {
  const page = await browser.newPage();
  let firstId = null, posts = 0, rows = [];
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ authenticated: true })));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa?*", route =>
      route.fulfill(json({ items: rows, nextCursor: null })));
    await page.route("**/api/v1/admin/taxa", route => {
      const body = route.request().postDataJSON();
      posts++;
      if (firstId === null) {
        firstId = body.id;
        rows = [{ id: firstId, name: body.name, kind: body.kind, version: 1 }];
        return route.fulfill(json({ error: { code: "service_unavailable" } }, 503));
      }
      assert.equal(body.id, firstId, "La ricarica deve riusare l'UUID del commit non confermato");
      assert.equal(rows.length, 1, "Nessun secondo inserimento");
      assert.equal(body.name, "Avocado");
      return route.fulfill(json({ id: firstId, version: 1 }, 201));
    });
    await page.goto(url + "/admin.html");
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(await page.evaluate(() =>
      Object.keys(sessionStorage).filter(k => k.startsWith("piantee:pending-create:v1:")).length), 1);
    assert.ok(await page.evaluate(() => !JSON.stringify(sessionStorage).includes("Avocado")),
      "Non si persistono nomi botanici o note private");
    await page.reload();
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(posts, 2);
    assert.equal(rows.length, 1);
    assert.equal(await page.evaluate(() =>
      Object.keys(sessionStorage).filter(k => k.startsWith("piantee:pending-create:v1:")).length), 0);
  } finally { await page.close(); }
});

test("admin: il conflitto dopo reload richiede verifica esplicita per un nuovo UUID", async () => {
  const page = await browser.newPage();
  let firstId, secondId, attempts = 0;
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ authenticated: true })));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa", route => {
      const body = route.request().postDataJSON();
      attempts++;
      if (attempts === 1) {
        firstId = body.id;
        return route.fulfill(json({ error: { code: "service_unavailable" } }, 503));
      }
      if (attempts === 2) {
        assert.equal(body.id, firstId, "Una nuova bozza non può cambiare implicitamente l'UUID");
        return route.fulfill(json({ error: { code: "conflict" } }, 409));
      }
      secondId = body.id;
      assert.notEqual(secondId, firstId, "Solo una conferma manuale deve generare un nuovo UUID");
      return route.fulfill(json({ id: secondId, version: 1 }, 201));
    });
    await page.goto(url + "/admin.html");
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    await page.reload();
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Mango");
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText(/Conflitto/).waitFor();
    assert.equal(attempts, 2);
    const reset = page.getByRole("button", { name: "Nuova creazione dopo verifica" });
    assert.equal(await reset.isVisible(), true);
    page.once("dialog", dialog => dialog.dismiss());
    await reset.click();
    assert.equal(await reset.isVisible(), true, "Un annullamento conserva il vecchio UUID");
    page.once("dialog", dialog => dialog.accept());
    await reset.click();
    assert.equal(await reset.isVisible(), false);
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(attempts, 3);
  } finally { await page.close(); }
});

// A confirmed retry and an intended new creation are different operations even if
// their form contents coincide; after reload the UI cannot infer user intent.
test("admin: dopo reload non riusa silenziosamente l'UUID per una creazione nuova", async () => {
  const page = await browser.newPage();
  let requests = 0, originalId = null;
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ authenticated: true })));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa", route => {
      requests++;
      originalId ??= route.request().postDataJSON().id;
      return route.fulfill(json({ error: { code: "service_unavailable" } }, 503));
    });
    await page.goto(url + "/admin.html");
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText(/Esito del salvataggio non confermato/).waitFor();
    assert.equal(requests, 1);
    await page.reload();
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Avocado");
    page.once("dialog", dialog => dialog.dismiss());
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText(/Invio annullato/).waitFor();
    assert.equal(requests, 1, "Nessun retry dopo una conferma negata");
    const reset = page.getByRole("button", { name: "Nuova creazione dopo verifica" });
    assert.equal(await reset.isVisible(), true);
    assert.equal(await page.evaluate(id =>
      Object.values(sessionStorage).includes(id), originalId), true);
    page.once("dialog", dialog => dialog.dismiss());
    await reset.click();
    assert.equal(await reset.isVisible(), true, "Il rifiuto non perde l'UUID precedente");
    page.once("dialog", dialog => dialog.accept());
    await reset.click();
    assert.equal(await reset.isVisible(), false);
    assert.equal(await page.evaluate(() =>
      Object.keys(sessionStorage).filter(k => k.startsWith("piantee:pending-create:v1:")).length), 0);
    assert.equal(requests, 1, "La cancellazione del marker non avvia POST");
  } finally { await page.close(); }
});
