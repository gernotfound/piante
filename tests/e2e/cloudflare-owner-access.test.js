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
    await page.getByRole("link", { name: "Accedi" }).waitFor();
    assert.equal(await page.locator("#admin-owner").isVisible(), false);
    assert.equal(await page.getByRole("heading", { name: "Accedi al gestionale" }).isVisible(), true);
    assert.equal(await page.getByRole("heading", { name: "Le mie piante", exact: true }).isVisible(), false);
    assert.equal(await page.getByRole("button", { name: "Esci", exact: true }).isVisible(), false);
    assert.equal(await page.getByRole("button", { name: "Verifica di nuovo" }).isVisible(), false);
    assert.equal(await page.getByRole("link", { name: "Accedi" }).getAttribute("href"),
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
    await page.locator("#inventory-archives > summary").click();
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
    await page.getByRole("button", { name: "Panoramica", exact: true }).click();
    await page.locator("#dashboard-settings > summary").click();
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
    await page.getByLabel("Specie (facoltativa)",{exact:true}).selectOption(taxonId);
    await page.getByLabel("Etichetta",{exact:true}).fill("Avocado balcone");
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



test("owner: sessione scaduta durante un POST mantiene la bozza e richiede recupero esplicito", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  let active = true, attempts = 0, firstId;
  const failures = [];
  page.on("pageerror", error => failures.push(error.message));
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(active ? json({ authenticated: true }) : json({ error: { code: "forbidden" } }, 403)));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa", route => {
      attempts++;
      const data = route.request().postDataJSON();
      if (attempts === 1) {
        firstId = data.id;
        active = false;
        return route.fulfill(json({ error: { code: "forbidden" } }, 403));
      }
      assert.equal(data.id, firstId, "A session refresh must not create another operation");
      assert.equal(data.name, "Mango");
      return route.fulfill(json({ id: data.id, version: 1 }, 201));
    });

    await page.goto(url + "/admin.html");
    await page.getByText("Accesso verificato.").waitFor();
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Mango");
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByRole("heading", { name: "Sessione scaduta" }).waitFor();
    assert.equal(await page.locator("#admin-owner").isVisible(), false);
    assert.equal(await page.getByLabel("Nome comune").inputValue(), "Mango");
    assert.equal(attempts, 1);
    const link = page.getByRole("link", { name: "Accedi in un'altra scheda" });
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.getAttribute("href"), "/api/auth/login");
    assert.match(await link.getAttribute("rel"), /noopener/);
    await page.getByRole("button", { name: "Verifica nuovo accesso" }).click();
    await page.getByText(/La nuova sessione non è ancora attiva/).waitFor();
    assert.equal(attempts, 1, "Failed recheck must not repeat a POST");
    active = true;
    await page.getByRole("button", { name: "Verifica nuovo accesso" }).click();
    await page.getByText(/Accesso ripristinato/).waitFor();
    assert.equal(await page.getByLabel("Nome comune").inputValue(), "Mango");
    assert.equal(attempts, 1, "Successful recheck must not submit a draft automatically");
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText("Salvato correttamente.").waitFor();
    assert.equal(attempts, 2);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(failures, []);
  } finally { await page.close(); }
});

test("logout: risposta persa dopo cancellazione cookie non lascia il gestionale aperto", async () => {
  const page = await browser.newPage();
  let active = true;
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(active ? json({ authenticated: true }) : json({ error: { code: "forbidden" } }, 403)));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/auth/logout", route => {
      active = false;
      return route.fulfill(json({ error: { code: "service_unavailable" } }, 503));
    });
    await page.goto(url + "/admin.html");
    await page.getByText("Accesso verificato.").waitFor();
    await page.getByRole("button", { name: "Panoramica", exact: true }).click();
    await page.locator("#dashboard-settings > summary").click();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Esci" }).click();
    await page.getByText(/Sessione Piantee terminata; uscita dal servizio di accesso non confermata/).waitFor();
    assert.equal(await page.locator("#admin-owner").isVisible(), false);
    assert.equal(await page.locator("#admin-guest").isVisible(), true);
  } finally { await page.close(); }
});

test("logout: destinazione Kinde inattesa non consente redirect esterno o riapertura owner", async () => {
  const page = await browser.newPage();
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ authenticated: true })));
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/auth/logout", route =>
      route.fulfill(json({ logoutUrl: "https://not-kinde.example/logout?redirect=https://evil.example" })));
    await page.goto(url + "/admin.html");
    await page.getByText("Accesso verificato.").waitFor();
    await page.getByRole("button", { name: "Panoramica", exact: true }).click();
    await page.locator("#dashboard-settings > summary").click();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Esci" }).click();
    await page.getByText(/Sessione Piantee terminata; uscita dal servizio di accesso non confermata/).waitFor();
    assert.equal(new URL(page.url()).origin, url);
    assert.equal(await page.locator("#admin-owner").isVisible(), false);
  } finally { await page.close(); }
});

test("owner: errore OAuth nel browser mostra solo un nuovo login e rimuove il marker URL", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ error: { code: "forbidden" } }, 403)));
    await page.goto(url + "/admin.html?auth=failed");
    await page.getByText("Accesso non completato. Riprova.").waitFor();
    assert.equal(new URL(page.url()).search, "");
    assert.equal(await page.locator("#admin-owner").isVisible(), false);
    assert.equal(await page.locator("#admin-reauth").isVisible(), false);
    assert.equal(await page.getByRole("link", { name: "Accedi" }).getAttribute("href"),
      "/api/auth/login");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  } finally { await page.close(); }
});

test("owner: 403 della scrittura con sessione ancora valida non forza un nuovo login", async () => {
  const page = await browser.newPage();
  let checked = 0;
  try {
    await page.route("**/api/v1/admin/session", route => {
      checked++;
      return route.fulfill(json({ authenticated: true }));
    });
    await page.route("**/api/v1/admin/specimens?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa?*", route =>
      route.fulfill(json({ items: [], nextCursor: null })));
    await page.route("**/api/v1/admin/taxa", route =>
      route.fulfill(json({ error: { code: "forbidden" } }, 403)));

    await page.goto(url + "/admin.html");
    await page.getByText("Accesso verificato.").waitFor();
    await page.getByRole("button", { name: "Aggiungi", exact: true }).click();
    await page.locator('[data-create="taxon-create"]').click();
    await page.getByLabel("Nome comune").fill("Guava");
    await page.getByRole("button", { name: "Salva specie" }).click();
    await page.getByText(/Richiesta rifiutata con sessione ancora valida/).waitFor();
    assert.equal(await page.locator("#admin-owner").isVisible(), true);
    assert.equal(await page.locator("#admin-reauth").isVisible(), false);
    assert.equal(await page.getByLabel("Nome comune").inputValue(), "Guava");
    assert.ok(checked >= 2, "Read-back distinguishes authorization from expired authentication");
  } finally { await page.close(); }
});


test("login dedicato: verifica iniziale, errore recuperabile e ripristino senza login inutile", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  let release, started, attempts = 0, privateReads = 0;
  const waiting = new Promise(resolve => { started = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  try {
    await page.route("**/api/v1/admin/session", async route => {
      attempts++;
      if (attempts === 1) {
        started();
        await held;
        return route.fulfill(json({ error: { code: "service_unavailable" } }, 503));
      }
      return route.fulfill(json({ authenticated: true }));
    });
    await page.route("**/api/v1/admin/specimens?*", route => {
      privateReads++;
      return route.fulfill(json({ items: [], nextCursor: null }));
    });
    await page.goto(url + "/admin.html");
    await waiting;
    await page.getByText("Verifica accesso…").waitFor();
    assert.equal(await page.locator("#admin-owner").isVisible(), false);
    assert.equal(await page.getByRole("link", { name: "Accedi", exact: true }).isVisible(), false);
    assert.equal(privateReads, 0);
    release();
    await page.getByText("Non è stato possibile verificare l’accesso. Riprova.").waitFor();
    const card = page.locator(".admin-access-panel");
    const bounds = await card.boundingBox();
    assert.ok(bounds && bounds.width <= 460 && Math.abs(bounds.x + bounds.width / 2 - 720) <= 2);
    assert.equal(await page.locator("#admin-owner").isVisible(), false);
    assert.equal(privateReads, 0);
    assert.doesNotMatch(await page.locator("body").innerText(), /kinde/i);
    await page.getByRole("button", { name: "Verifica di nuovo" }).click();
    await page.getByText("Accesso verificato.").waitFor();
    await page.getByRole("heading", { name: "Le mie piante", exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Esci", exact: true }).isVisible(), false);
    assert.equal(await page.locator("#auth-status").evaluate(node=>getComputedStyle(node).position),"absolute");
    await page.getByRole("button", { name: "Panoramica", exact: true }).click();
    assert.equal(await page.locator("#logout").isVisible(), false);
    await page.locator("#dashboard-settings > summary").click();
    assert.equal(await page.getByRole("button", { name: "Esci", exact: true }).isVisible(), true);
    assert.equal(await page.locator("#admin-guest").isVisible(), false);
    assert.equal(await page.getByRole("heading", { name: "Accedi al gestionale" }).isVisible(), false);
    assert.equal(attempts, 2);
    await page.waitForFunction(() => document.querySelector("#admin-owner").hidden === false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  } finally { release(); await page.close(); }
});

test("login su 320px: azione di accesso raggiungibile da tastiera anche con schermo basso", async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 400 } });
  try {
    await page.route("**/api/v1/admin/session", route =>
      route.fulfill(json({ error: { code: "forbidden" } }, 403)));
    await page.route("**/api/auth/login", route => {
      assert.equal(route.request().method(), "GET");
      return route.fulfill({ contentType: "text/html", body: "<h1>Accesso simulato</h1>" });
    });
    await page.goto(url + "/admin.html");
    const login = page.getByRole("link", { name: "Accedi", exact: true });
    await login.waitFor();
    assert.ok((await login.boundingBox()).height >= 44);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.doesNotMatch(await page.locator("body").innerText(), /kinde/i);
    await login.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Accesso simulato" }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/api/auth/login");
  } finally { await page.close(); }
});
