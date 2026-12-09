import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { buildCloudflareSite } from "../../scripts/build-cloudflare-site.mjs";

const MIME = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/admin.html": ["admin.html", "text/html; charset=utf-8"],
  "/admin.js": ["admin.js", "text/javascript; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/favicon.svg": ["favicon.svg", "image/svg+xml"]
};
let directory;
let server;
let browser;
let url;

function specimen(i = 0, summary = "Descrizione pubblica") {
  return {
    id: "plant-" + String(i).padStart(3, "0"), code: "A" + String(i).padStart(5, "0"),
    taxon_name: "Pianta di prova", scientific_name: null, taxon_kind: "unverified",
    category: null, taxon_description: null, growth_habit: null,
    light: null, water: null, taxon_pollination: null, taxon_cold_min_c: null,
    cultivar_name: null, cultivar_fruit_notes: null, cultivar_cold_min_c: null,
    cultivar_pollination: null, summary, photo_url: null,
    published_at: new Date(Date.parse("2026-01-01T00:00:00Z") - i * 1000).toISOString()
  };
}
function json(data, status = 200) {
  return { status, contentType: "application/json; charset=utf-8", body: JSON.stringify(data) };
}

test.before(async () => {
  directory = mkdtempSync(join(tmpdir(), "piantee-cf-e2e-"));
  buildCloudflareSite(join(directory, "site"));
  server = createServer((req, res) => {
    const path = new URL(req.url, "http://127.0.0.1").pathname;
    const asset = MIME[path];
    if (!asset || req.method !== "GET") { res.writeHead(404).end(); return; }
    try {
      res.writeHead(200, { "Content-Type": asset[1], "Cache-Control": "no-store" });
      res.end(readFileSync(join(directory, "site", asset[0])));
    } catch { res.writeHead(500).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  url = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ headless: true,
    ...(process.env.PIANTE_CHROME_CHANNEL === "chrome" ? { channel: "chrome" } : {}),
    args: ["--no-sandbox"] });
});

test.after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  if (directory) rmSync(directory, { recursive: true, force: true });
});

test("vetrina mobile e desktop senza overflow; scheda dettaglio e chiusura", async () => {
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
    await page.getByRole("button", { name: "Dettagli di Pianta di prova" }).click();
    await page.locator("#plant-dialog[open]").waitFor();
    // Il dialog si apre prima della risposta HTTP: attendere il dettaglio effettivo,
    // non scambiare lo stato di caricamento per un risultato definitivo.
    await page.locator("#dialog-body").getByText("#A00000", { exact: true }).waitFor();
    await page.locator("#dialog-body").getByText("0 °C", { exact: true }).waitFor();
    await page.locator("#dialog-body").getByText("Impollinazione incrociata", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Chiudi dettagli" }).click();
    assert.equal(await page.locator("#plant-dialog").evaluate(element => element.open), false);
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
    assert.ok((await page.locator(".plant-description").innerText()).includes("<img"));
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

    await page.locator("#search-query").fill("Altro");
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
    await page.locator("#cold-filter").fill("1e1");
    await page.getByRole("button", { name: "Applica filtri" }).click();
    await page.waitForURL(href => new URL(href).searchParams.get("cold_at_c") === "10");
    await page.locator(".plant-card .plant-code").getByText("#A00000").waitFor();
    assert.equal(requests.at(-1), "10");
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
