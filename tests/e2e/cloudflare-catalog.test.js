import test from "node:test";
import assert from "node:assert/strict";
import { browser, url, specimen, json, registerTestEnvironment } from "./support.js";

registerTestEnvironment();

async function openAdvancedFilters(page) {
  const panel = page.locator("#advanced-filters");
  if (!await panel.evaluate(element => element.open)) await panel.locator("summary").click();
}

test("catalogo mobile e desktop senza overflow; pagina dettaglio e ritorno", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    // Playwright's single * does not cross '/': the detail route needs **.
    await page.route("**/api/v1/catalog**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/categories")) {
        await route.fulfill(json({ categories: [] }));
        return;
      }
      await route.fulfill(json(path.endsWith("/plant-000")
        ? { ...specimen(0), taxon_cold_min_c: 0, taxon_pollination: "Impollinazione incrociata" } : { items: [specimen(0)], nextCursor: null }));
    });
    await page.goto(url + "/", { waitUntil: "networkidle" });
    await page.locator(".plant-card").first().waitFor();
    assert.equal(await page.locator("#advanced-filters").evaluate(x => x.open), false);
    assert.ok(await page.locator(".plant-card").first().evaluate(x => x.getBoundingClientRect().top < innerHeight),
      "Il catalogo deve iniziare nella prima schermata mobile");
    assert.equal(await page.locator(".intro").count(), 0);
    for (const width of [320, 360, 390, 430, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 740 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, "Overflow orizzontale alla larghezza " + width + ": " + overflow);
    }
    // Simula un aumento del testo del 200% e la rotazione dello schermo.
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "Il testo ingrandito non deve creare scorrimento orizzontale a 320 CSS px");
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
    await page.setViewportSize({ width: 568, height: 320 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "La rotazione non deve creare overflow");
    await page.setViewportSize({ width: 390, height: 740 });
    assert.equal(await page.locator(".plant-card").count(), 1);
    await page.getByRole("link", { name: /Dettagli di Pianta di prova/ }).click();
    await page.locator("#plant-detail:not([hidden])").waitFor();
    // La pagina di dettaglio si apre prima della risposta HTTP: attendere il dettaglio effettivo,
    // non scambiare lo stato di caricamento per un risultato definitivo.
    await page.locator("#detail-body").getByText("#A00000", { exact: true }).waitFor();
    await page.locator("#detail-body").getByText("0 °C", { exact: true }).first().waitFor();
    await page.locator("#detail-body").getByText("Impollinazione incrociata", { exact: true }).waitFor();
    await page.getByRole("link", { name: /Torna al catalogo/ }).first().click();
    await page.locator("#plant-detail").waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
});

test("paginazione e duplicati: non perde le piante già mostrate", async () => {
  const page = await browser.newPage();
  try {
    await page.route("**/api/v1/catalog?*", async route => {
      const parsed = new URL(route.request().url());
      const next = parsed.searchParams.has("cursor");
      await route.fulfill(json(next
        ? { items: [specimen(19), specimen(20)], nextCursor: null }
        : { items: Array.from({ length: 20 }, (_, i) => specimen(i)), nextCursor: "next-page" }));
    });
    await page.goto(url + "/");
    await page.locator(".plant-card").nth(19).waitFor();
    await page.getByRole("button", { name: "Mostra altre piante" }).click();
    await page.locator(".plant-card").nth(20).waitFor();
    assert.equal(await page.locator(".plant-card").count(), 21);
    assert.equal(await page.getByRole("button", { name: "Mostra altre piante" }).isVisible(), false);
  } finally { await page.close(); }
});

test("errore di rete, riprova e catalogo realmente vuoto", async () => {
  const page = await browser.newPage();
  let calls = 0;
  try {
    await page.route("**/api/v1/catalog?*", async route => {
      calls++;
      await route.fulfill(calls === 1 ? json({ error: { code: "service_unavailable" } }, 503)
        : json({ items: [], nextCursor: null }));
    });
    await page.goto(url + "/");
    await page.getByRole("button", { name: "Riprova" }).waitFor();
    assert.ok((await page.locator("#catalog-status").innerText()).includes("non è disponibile"));
    await page.getByRole("button", { name: "Riprova" }).click();
    await page.getByText("Non ci sono ancora piante pubblicate.").waitFor();
    assert.equal(await page.locator(".plant-card").count(), 0);
    assert.equal(calls, 2);
  } finally { await page.close(); }
});

test("testo pubblico non è interpretato come HTML eseguibile", async () => {
  const page = await browser.newPage();
  try {
    const malicious = specimen(0, "<img src=x onerror=window.injectedByCatalog=true>");
    await page.route("**/api/v1/catalog?*", async route =>
      route.fulfill(json({ items: [malicious], nextCursor: null })));
    await page.goto(url + "/");
    await page.locator(".plant-card").first().waitFor();
    assert.equal(await page.evaluate(() => window.injectedByCatalog === true), false);
    assert.equal(await page.locator(".plant-card img").count(), 0);
    await page.route("**/api/v1/catalog/plant-000", route => route.fulfill(json(malicious)));
    await page.locator(".plant-link").click();
    await page.locator(".detail-summary").waitFor();
    assert.ok((await page.locator(".detail-summary").innerText()).includes("<img"));
    assert.equal(await page.locator("#detail-body img").count(), 0);
    assert.equal(await page.evaluate(() => window.injectedByCatalog === true), false);
  } finally { await page.close(); }
});


test("l'errore alla pagina successiva conserva le schede e il retry riprende dal cursore", async () => {
  const page = await browser.newPage();
  let secondPageCalls = 0;
  try {
    await page.route("**/api/v1/catalog?*", async route => {
      const isSecondPage = new URL(route.request().url()).searchParams.has("cursor");
      if (!isSecondPage) {
        await route.fulfill(json({ items: [specimen(0)], nextCursor: "second-page" }));
        return;
      }
      secondPageCalls++;
      await route.fulfill(secondPageCalls === 1
        ? json({ error: { code: "service_unavailable" } }, 503)
        : json({ items: [specimen(1)], nextCursor: null }));
    });
    await page.goto(url + "/");
    await page.locator(".plant-card").first().waitFor();
    await page.getByRole("button", { name: "Mostra altre piante" }).click();
    await page.getByRole("button", { name: "Riprova" }).waitFor();
    assert.equal(await page.locator(".plant-card").count(), 1);
    await page.getByRole("button", { name: "Riprova" }).click();
    await page.locator(".plant-card").nth(1).waitFor();
    assert.equal(await page.locator(".plant-card").count(), 2);
    assert.equal(secondPageCalls, 2);
  } finally { await page.close(); }
});


test("ricerca e categoria da URL, applicazione esplicita, navigazione Indietro", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const requests = [];
  try {
    await page.route("**/api/v1/catalog?*", async route => {
      const params = new URL(route.request().url()).searchParams;
      requests.push({ q: params.get("q"), category: params.get("category") });
      const result = params.get("q") === "Altro" ? [specimen(1)] : [specimen(0)];
      await route.fulfill(json({ items: result, nextCursor: null }));
    });
    await page.route("**/api/v1/catalog/categories", route =>
      route.fulfill(json({ categories: ["Fruttifere", "Ornamentali"] })));
    await page.goto(url + "/?q=Pianta&category=Fruttifere");
    await page.locator(".plant-card").first().waitFor();
    assert.equal(await page.locator("#search-query").inputValue(), "Pianta");
    assert.equal(await page.locator("#category-filter").inputValue(), "Fruttifere");
    assert.deepEqual(requests[0], { q: "Pianta", category: "Fruttifere" });

    const applyButton = page.getByRole("button", { name: "Applica filtri" });
    const beforeFocus = await applyButton.boundingBox();
    await page.locator("#search-query").fill("Altro");
    const afterFocus = await applyButton.boundingBox();
    assert.equal(afterFocus.y, beforeFocus.y, "La ricerca non deve spostare il pulsante al focus");
    await openAdvancedFilters(page);
    await page.locator("#category-filter").selectOption("Ornamentali");
    assert.equal(requests.length, 1, "Modifiche non applicate non devono inviare richieste");
    await page.getByRole("button", { name: "Applica filtri" }).click();
    await page.locator(".plant-card .plant-code").getByText("#A00001").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("q"), "Altro");
    assert.equal(new URL(page.url()).searchParams.get("category"), "Ornamentali");
    assert.deepEqual(requests.at(-1), { q: "Altro", category: "Ornamentali" });

    await page.goBack();
    await page.locator(".plant-card .plant-code").getByText("#A00000").waitFor();
    assert.equal(await page.locator("#search-query").inputValue(), "Pianta");
    assert.equal(await page.locator("#category-filter").inputValue(), "Fruttifere");

    await page.getByRole("button", { name: "Azzera" }).click();
    await page.waitForURL(href => !new URL(href).searchParams.has("q"));
    assert.equal(await page.locator("#search-query").inputValue(), "");
    assert.equal(await page.locator("#category-filter").inputValue(), "");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1);
  } finally { await page.close(); }
});


test("impollinazione dichiarata: URL, bozza filtri, indietro e reset mobile", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const requests = [];
  try {
    await page.route("**/api/v1/catalog?*", route => {
      const pollination = new URL(route.request().url()).searchParams.get("pollination");
      requests.push(pollination);
      return route.fulfill(json({ items: [specimen(pollination === "incrociata" ? 1 : 0)], nextCursor: null }));
    });
    await page.route("**/api/v1/catalog/categories", route =>
      route.fulfill(json({ categories: [] })));
    await page.goto(url + "/?pollination=autofertile");
    await page.locator(".plant-card .plant-code").getByText("#A00000").waitFor();
    assert.equal(await page.locator("#pollination-filter").inputValue(), "autofertile");
    assert.equal(requests[0], "autofertile");
    await openAdvancedFilters(page);
    await page.locator("#pollination-filter").selectOption("incrociata");
    assert.equal(requests.length, 1, "La scelta non applicata non deve avviare richieste");
    await page.getByRole("button", { name: "Applica filtri" }).click();
    await page.locator(".plant-card .plant-code").getByText("#A00001").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("pollination"), "incrociata");
    assert.equal(requests.at(-1), "incrociata");
    await page.goBack();
    await page.locator(".plant-card .plant-code").getByText("#A00000").waitFor();
    assert.equal(await page.locator("#pollination-filter").inputValue(), "autofertile");
    await page.getByRole("button", { name: "Azzera" }).click();
    await page.waitForURL(href => !new URL(href).searchParams.has("pollination"));
    assert.equal(await page.locator("#pollination-filter").inputValue(), "");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 1, "Nessun overflow con il terzo filtro a 320 CSS px");
  } finally { await page.close(); }
});

test("risposta lenta di un vecchio filtro non sovrascrive il filtro successivo", async () => {
  const page = await browser.newPage();
  let releaseSlow;
  let slowStarted;
  const started = new Promise(resolve => { slowStarted = resolve; });
  try {
    await page.route("**/api/v1/catalog?*", async route => {
      const q = new URL(route.request().url()).searchParams.get("q");
      if (q === "Lenta") {
        slowStarted();
        await new Promise(resolve => { releaseSlow = resolve; });
        try { await route.fulfill(json({ items: [specimen(9)], nextCursor: null })); }
        catch { /* La richiesta è già stata annullata dal nuovo filtro. */ }
        return;
      }
      await route.fulfill(json({ items: [specimen(q === "Veloce" ? 2 : 0)], nextCursor: null }));
    });
    await page.route("**/api/v1/catalog/categories", route =>
      route.fulfill(json({ categories: [] })));
    await page.goto(url + "/");
    await page.locator(".plant-card").first().waitFor();
    await page.locator("#search-query").fill("Lenta");
    await page.getByRole("button", { name: "Applica filtri" }).click();
    await started;
    await page.locator("#search-query").fill("Veloce");
    await page.getByRole("button", { name: "Applica filtri" }).click();
    await page.locator(".plant-card .plant-code").getByText("#A00002").waitFor();
    releaseSlow();
    assert.equal(await page.locator(".plant-card").count(), 1);
    assert.equal(new URL(page.url()).searchParams.get("q"), "Veloce");
  } finally {
    if (releaseSlow) releaseSlow();
    await page.close();
  }
});


test("il dettaglio obsoleto non riapre la pagina di dettaglio né sovrascrive una nuova pianta", async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  let startSlow, finishSlow;
  const started = new Promise(resolve => { startSlow = resolve; });
  const settled = new Promise(resolve => { finishSlow = resolve; });
  let releaseSlow;
  try {
    await page.route("**/api/v1/catalog**", async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/categories")) {
        await route.fulfill(json({ categories: [] }));
      } else if (path.endsWith("/plant-000")) {
        startSlow();
        await new Promise(resolve => { releaseSlow = resolve; });
        try { await route.fulfill(json({ ...specimen(0), summary: "DETTAGLIO OBSOLETO" })); }
        catch { /* La pagina di dettaglio chiuso ha annullato questa richiesta. */ }
        finally { finishSlow(); }
      } else if (path.endsWith("/plant-001")) {
        await route.fulfill(json({ ...specimen(1), summary: "DETTAGLIO CORRENTE" }));
      } else {
        await route.fulfill(json({ items: [specimen(0), specimen(1)], nextCursor: null }));
      }
    });
    await page.goto(url + "/");
    await page.locator(".plant-card").nth(1).waitFor();
    await page.locator(".plant-card").nth(0).getByRole("link", { name: /Dettagli/ }).click();
    await started;
    await page.getByRole("link", { name: /Torna al catalogo/ }).first().click();
    await page.locator("#plant-detail").waitFor({ state: "hidden" });
    await page.locator(".plant-card").nth(1).getByRole("link", { name: /Dettagli/ }).click();
    await page.locator("#detail-body").getByText("DETTAGLIO CORRENTE", { exact: true }).waitFor();
    releaseSlow();
    await settled;
    assert.equal(await page.locator("#plant-detail").evaluate(element => element.hidden), false);
    assert.equal(await page.locator("#detail-body").getByText("DETTAGLIO CORRENTE", { exact: true }).count(), 1);
    assert.equal(await page.locator("#detail-body").getByText("DETTAGLIO OBSOLETO").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    releaseSlow?.();
    await page.close();
  }
});

test("link con categoria in maiuscole diverse non duplica il selettore; Unicode resta distinto", async () => {
  const page = await browser.newPage();
  try {
    await page.route("**/api/v1/catalog?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/catalog/categories", route =>
      route.fulfill(json({ categories: ["Fruttifere", "Épices", "épices"] })));
    await page.goto(url + "/?category=fruttifere");
    await page.waitForFunction(() =>
      document.querySelector("#category-filter").options.length === 4);
    assert.deepEqual(await page.locator("#category-filter option").evaluateAll(options =>
      options.map(option => option.value)), ["", "Fruttifere", "Épices", "épices"]);
    assert.equal(await page.locator("#category-filter").inputValue(), "Fruttifere");
    assert.equal(new URL(page.url()).searchParams.get("category"), "fruttifere");
  } finally { await page.close(); }
});


test("filtro freddo su mobile: URL, bozza non applicata, Indietro e azzeramento", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const requests = [];
  try {
    await page.route("**/api/v1/catalog?*", route => {
      const cold = new URL(route.request().url()).searchParams.get("cold_at_c");
      requests.push(cold);
      return route.fulfill(json({ items: [specimen(cold === "-10" ? 1 : 0)], nextCursor: null }));
    });
    await page.route("**/api/v1/catalog/categories", route =>
      route.fulfill(json({ categories: [] })));
    await page.goto(url + "/?cold_at_c=-5");
    await page.locator(".plant-card .plant-code").getByText("#A00000").waitFor();
    assert.equal(await page.locator("#cold-filter").inputValue(), "-5");
    assert.deepEqual(requests, ["-5"]);
    await openAdvancedFilters(page);
    await page.locator("#cold-filter").fill("-10");
    assert.equal(requests.length, 1, "Il filtro in bozza non avvia ricerche");
    await page.getByRole("button", { name: "Applica filtri" }).click();
    await page.locator(".plant-card .plant-code").getByText("#A00001").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("cold_at_c"), "-10");
    await page.goBack();
    await page.locator(".plant-card .plant-code").getByText("#A00000").waitFor();
    assert.equal(await page.locator("#cold-filter").inputValue(), "-5");
    await page.getByRole("button", { name: "Azzera" }).click();
    await page.waitForURL(href => !new URL(href).searchParams.has("cold_at_c"));
    assert.equal(await page.locator("#cold-filter").inputValue(), "");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    // HTML number input accepts exponential notation: do not silently drop it.
    await openAdvancedFilters(page);
    await page.locator("#cold-filter").fill("1e1");
    await page.getByRole("button", { name: "Applica filtri" }).click();
    await page.waitForURL(href => new URL(href).searchParams.get("cold_at_c") === "10");
    await page.locator(".plant-card .plant-code").getByText("#A00000").waitFor();
    assert.equal(requests.at(-1), "10");
  } finally { await page.close(); }
});


test("cursore non più valido: ripartenza esplicita, filtri applicati e bozza conservati", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const calls = [];
  try {
    await page.route("**/api/v1/catalog/categories", route => route.fulfill(json({ categories: [] })));
    await page.route("**/api/v1/catalog?*", async route => {
      const params = new URL(route.request().url()).searchParams;
      calls.push({ q: params.get("q"), cursor: params.get("cursor") });
      if (params.has("cursor")) return route.fulfill(json({ error: { code: "invalid_request" } }, 400));
      return route.fulfill(json(calls.length === 1
        ? { items: [specimen(0)], nextCursor: "old-cursor" }
        : { items: [specimen(1)], nextCursor: null }));
    });
    await page.goto(url + "/?q=Pianta");
    await page.locator(".plant-card .plant-code").getByText("#A00000").waitFor();
    await page.locator("#search-query").fill("Bozza non applicata");
    await page.getByRole("button", { name: "Mostra altre piante" }).click();
    await page.getByRole("button", { name: "Ricarica risultati" }).waitFor();
    assert.equal(await page.locator(".plant-card").count(), 1);
    await page.getByRole("button", { name: "Ricarica risultati" }).click();
    await page.locator(".plant-card .plant-code").getByText("#A00001").waitFor();
    assert.deepEqual(calls, [{q:"Pianta",cursor:null},{q:"Pianta",cursor:"old-cursor"},{q:"Pianta",cursor:null}]);
    assert.equal(await page.locator("#search-query").inputValue(), "Bozza non applicata");
    assert.equal(new URL(page.url()).searchParams.get("q"), "Pianta");
  } finally { await page.close(); }
});

test("filtri botanici combinati, cronologia e dettaglio a 320 pixel",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:700}});
  const queries=[];
  try {
    await page.route("**/api/v1/catalog**",async route=>{
      const parsed=new URL(route.request().url());
      if(parsed.pathname.endsWith("/categories"))return route.fulfill(json({categories:[]}));
      const item={...specimen(0),catalog_class:"fruit_tropical",pot_suitability:"conditional",pot_notes:"Considerare il portainnesto",harvest_months:[2,11],taxon_aliases:["Mélia"]};
      if(parsed.pathname.endsWith("/"+item.id))return route.fulfill(json(item));
      queries.push(Object.fromEntries(parsed.searchParams));
      return route.fulfill(json({items:[item],nextCursor:null}));
    });
    await page.goto(url+"/?catalog_class=fruit&harvest_month=11&pot_suitability=conditional");
    await page.locator(".plant-card").first().waitFor();
    assert.equal(await page.locator("#class-filter").inputValue(),"fruit");
    assert.equal(await page.locator("#harvest-filter").inputValue(),"11");
    assert.equal(await page.locator("#pot-filter").inputValue(),"conditional");
    assert.equal(queries[0].harvest_month,"11");
    await openAdvancedFilters(page);
    await page.locator("#harvest-filter").selectOption("2");
    assert.equal(queries.length,1);
    await page.locator("#catalog-filters button[type=submit]").click();
    await page.waitForURL("**/*harvest_month=2**");
    await page.waitForFunction(()=>!document.querySelector("#catalog-grid").matches('[aria-busy="true"]'));
    assert.equal(queries.at(-1).harvest_month,"2");
    assert.equal(queries.at(-1).pot_suitability,"conditional");
    await page.locator(".plant-card .plant-link").first().click();
    await page.getByText("Febbraio, Novembre",{exact:true}).first().waitFor();
    assert.ok(await page.getByText("Considerare il portainnesto",{exact:true}).isVisible());
    assert.ok(await page.getByText("Mélia",{exact:true}).isVisible());
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.locator("#back-catalog").click();
    await page.locator("#plant-detail").waitFor({ state: "hidden" });
    await page.goBack();
    assert.equal(await page.locator("#harvest-filter").inputValue(),"11");
    await page.locator("#clear-filters").click();
    assert.equal(await page.locator("#class-filter").inputValue(),"");
    assert.equal(await page.locator("#pot-filter").inputValue(),"");
    assert.equal(await page.locator("#harvest-filter").inputValue(),"");
  } finally {await page.close();}
});

test("cursore ripetuto: offre ripartenza invece di un retry infinito",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  const calls=[];
  try {
    await page.route("**/api/v1/catalog?*",route=>{
      const params=new URL(route.request().url()).searchParams;
      calls.push({q:params.get("q"),cursor:params.get("cursor")});
      return route.fulfill(json(params.has("cursor")?{items:[specimen(1)],nextCursor:"loop"}:
        calls.length===1?{items:[specimen(0)],nextCursor:"loop"}:{items:[specimen(2)],nextCursor:null}));
    });
    await page.route("**/api/v1/catalog/categories",route=>route.fulfill(json({categories:[]})));
    await page.goto(url+"/?q=Pianta");
    await page.locator(".plant-card").first().waitFor();
    await page.locator("#search-query").fill("Bozza");
    await page.getByRole("button",{name:"Mostra altre piante"}).click();
    await page.getByRole("button",{name:"Ricarica risultati"}).waitFor();
    assert.equal(await page.locator(".plant-card").count(),1);
    await page.getByRole("button",{name:"Ricarica risultati"}).click();
    await page.locator(".plant-code").getByText("#A00002").waitFor();
    assert.equal(await page.locator("#search-query").inputValue(),"Bozza");
    assert.deepEqual(calls,[{q:"Pianta",cursor:null},{q:"Pianta",cursor:"loop"},{q:"Pianta",cursor:null}]);
  }finally{await page.close();}
});
test("ricerca non valida da URL o da input: nessun retry inutile né allargamento silenzioso",async()=>{
  const page=await browser.newPage();
  const calls=[];
  try {
    await page.route("**/api/v1/catalog?*",route=>{
      const q=new URL(route.request().url()).searchParams.get("q");
      calls.push(q);
      return route.fulfill(q==="Respinto"?json({error:{code:"invalid_request"}},400):json({items:[specimen(0)],nextCursor:null}));
    });
    await page.route("**/api/v1/catalog/categories",route=>route.fulfill(json({categories:[]})));
    await page.goto(url+"/?q=%23");
    await page.getByText("Inserisci il codice dopo #.",{exact:true}).waitFor();
    assert.equal(calls.length,0);
    assert.equal(await page.locator("#retry-button").isVisible(),false);
    await page.locator("#search-query").fill(Array(13).fill("a").join(" "));
    await page.getByRole("button",{name:"Applica filtri"}).click();
    assert.equal(calls.length,0);
    assert.equal(await page.locator("#search-query").evaluate(x=>x.validity.customError),true);
    await page.locator("#search-query").fill("Respinto");
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await page.getByText("I filtri applicati non sono validi. Modificali o azzerali.").waitFor();
    assert.equal(await page.locator("#retry-button").isVisible(),false);
    await page.locator("#search-query").fill("Pianta");
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await page.locator(".plant-card").first().waitFor();
    assert.deepEqual(calls,["Respinto","Pianta"]);
  }finally{await page.close();}
});
test("catalogo e filtri a sette viewport, dettaglio con tastiera e testo lungo",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:740}});
  try {
    const item={...specimen(0),catalog_class:"fruit_tropical",pot_suitability:"conditional",harvest_months:[1,2,3,4,5,6,7,8,9,10,11,12],pot_notes:"X".repeat(2000),taxon_aliases:["Y".repeat(120)]};
    await page.route("**/api/v1/catalog**",route=>{
      const path=new URL(route.request().url()).pathname;
      return route.fulfill(json(path.endsWith("/categories")?{categories:["Z".repeat(120)]}:path.endsWith("/"+item.id)?item:{items:[item],nextCursor:null}));
    });
    await page.goto(url+"/");
    await page.locator(".plant-card").first().waitFor();
    await openAdvancedFilters(page);
    for(const width of [320,360,390,430,768,1024,1440]){
      await page.setViewportSize({width,height:740});
      const result=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth+1,
        controls:[...document.querySelectorAll("#catalog-filters input,#catalog-filters select")].every(x=>x.getBoundingClientRect().width<=innerWidth&&x.getBoundingClientRect().height>=44)}));
      assert.equal(result.overflow,false,"Overflow alla larghezza "+width);
      assert.equal(result.controls,true,"Dimensione controlli alla larghezza "+width);
    }
    await page.setViewportSize({width:320,height:740});
    const details=page.locator(".plant-card .plant-link");
    await details.focus();
    await page.keyboard.press("Enter");
    await page.getByText(item.pot_notes,{exact:true}).waitFor();
    assert.equal(await page.locator("#plant-detail").evaluate(x=>x.scrollWidth<=x.clientWidth+1),true);
    await page.locator(".skip-link").focus();
    await page.keyboard.press("Enter");
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(await page.locator("#detail-title").evaluate(x => document.activeElement === x), true);
    await page.locator("#back-catalog").focus();
    await page.keyboard.press("Enter");
    await page.locator("#plant-detail").waitFor({state:"hidden"});
    assert.equal(await details.evaluate(x=>document.activeElement===x),true);
  }finally{await page.close();}
});

test("link con filtri botanici non validi non mostra risultati più ampi del richiesto",async()=>{
  const page=await browser.newPage();
  const calls=[];
  try {
    await page.route("**/api/v1/catalog?*",route=>{
      calls.push(new URL(route.request().url()).searchParams);
      return route.fulfill(json({items:[specimen(0)],nextCursor:null}));
    });
    await page.route("**/api/v1/catalog/categories",route=>route.fulfill(json({categories:[]})));
    for(const query of ["harvest_month=13","catalog_class=unknown","pot_suitability=unknown","cold_at_c=90","pollination=unknown","harvest_month=1&harvest_month=12"]){
      await page.goto(url+"/?"+query);
      await page.getByText("Il link contiene filtri non validi o duplicati. Correggili e applicali, oppure azzerali.").waitFor();
      assert.equal(calls.length,0,query);
      assert.equal(await page.locator("#retry-button").isVisible(),false);
    }
    await openAdvancedFilters(page);
    await page.locator("#harvest-filter").selectOption("11");
    await page.getByRole("button",{name:"Applica filtri"}).click();
    await page.locator(".plant-card").first().waitFor();
    assert.equal(calls.length,1);
    assert.deepEqual(new URL(page.url()).searchParams.getAll("harvest_month"),["11"]);
    assert.equal(calls[0].get("harvest_month"),"11");
  }finally{await page.close();}
});

test("vetrina: accessi per categoria e filtri avanzati richiudibili senza perdere la bozza", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  const calls = [];
  try {
    await page.route("**/api/v1/catalog/categories", route => route.fulfill(json({ categories: [] })));
    await page.route("**/api/v1/catalog?*", route => {
      calls.push(new URL(route.request().url()).searchParams);
      return route.fulfill(json({ items: [specimen(0)], nextCursor: null }));
    });
    await page.goto(url + "/");
    await page.locator(".plant-card").first().waitFor();
    assert.equal(await page.locator("#advanced-filters").evaluate(x => x.open), false);
    await page.locator("#collezioni").getByRole("link", { name: /Tropicali e subtropicali/ }).click();
    await page.locator(".plant-card").first().waitFor();
    assert.equal(calls.at(-1).get("catalog_class"), "fruit_tropical");
    assert.equal(await page.locator("#class-filter").inputValue(), "fruit_tropical");
    await openAdvancedFilters(page);
    await page.locator("#cold-filter").fill("-5");
    await page.locator("#advanced-filters summary").click();
    assert.equal(await page.locator("#cold-filter").inputValue(), "-5");
    assert.equal(calls.at(-1).get("cold_at_c"), null);
    await page.getByRole("button", { name: "Applica filtri" }).click();
    await page.locator(".plant-card").first().waitFor();
    assert.equal(calls.at(-1).get("cold_at_c"), "-5");
    await page.reload();
    await page.locator(".plant-card").first().waitFor();
    assert.equal(await page.locator("#advanced-filters").evaluate(x => x.open), true);
    assert.equal(await page.locator("#cold-filter").inputValue(), "-5");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  } finally { await page.close(); }
});

test("pagina condivisibile: apertura diretta, retry, URL e ritorno ai filtri", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 740 } });
  let calls = 0;
  try {
    await page.route("**/api/v1/catalog/categories", route => route.fulfill(json({ categories: [] })));
    await page.route("**/api/v1/catalog?*", route => route.fulfill(json({ items: [specimen(0)], nextCursor: null })));
    await page.route("**/api/v1/catalog/plant-000", route => route.fulfill(++calls === 1 ? json({}, 503) : json(specimen(0))));
    await page.goto(url + "/?q=Pianta&pianta=plant-000");
    await page.getByRole("button", { name: "Riprova dettagli" }).click();
    await page.getByRole("heading", { name: "Pianta di prova", exact: true }).waitFor();
    assert.equal(await page.locator("#catalogo").isVisible(), false);
    await page.reload();
    await page.getByRole("heading", { name: "Pianta di prova", exact: true }).waitFor();
    await page.locator("#back-catalog").click();
    await page.locator(".plant-card").first().waitFor();
    assert.equal(await page.locator("#search-query").inputValue(), "Pianta");
    await page.locator("#search-query").fill("Bozza non applicata");
    await page.locator(".plant-link").click();
    await page.getByRole("heading", { name: "Pianta di prova", exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("pianta"), "plant-000");
    await page.goBack();
    await page.locator(".plant-card").first().waitFor();
    assert.equal(await page.locator("#search-query").inputValue(), "Bozza non applicata");
    await page.goForward();
    await page.getByRole("heading", { name: "Pianta di prova", exact: true }).waitFor();
  } finally { await page.close(); }
});

test("pagina non pubblicata o URL non valido non mostra dati inventati", async () => {
  const page = await browser.newPage();
  let requests = 0;
  try {
    await page.route("**/api/v1/catalog/categories", route => route.fulfill(json({ categories: [] })));
    await page.route("**/api/v1/catalog/plant-000", route => { requests++; return route.fulfill(json({}, 404)); });
    await page.goto(url + "/?pianta=plant-000");
    await page.getByText("Questa pianta non è più disponibile nel catalogo.").waitFor();
    assert.equal(await page.locator("#retry-detail").isVisible(), false);
    await page.goto(url + "/?pianta=plant-000&pianta=other");
    await page.getByText("Il collegamento alla pianta non è valido.").waitFor();
    assert.equal(requests, 1);
  } finally { await page.close(); }
});
