import test from "node:test";
import assert from "node:assert/strict";
import { browser, url, specimen, json, registerTestEnvironment } from "./support.js";

registerTestEnvironment();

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
