import test from "node:test";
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
  "/admin.css": ["admin.css", "text/css; charset=utf-8"],
  "/admin.js": ["admin.js", "text/javascript; charset=utf-8"],
  "/admin-backup.js": ["admin-backup.js", "text/javascript; charset=utf-8"],
  "/photo-upload-format.js": ["photo-upload-format.js", "text/javascript; charset=utf-8"],
  "/photo-backup-format.js": ["photo-backup-format.js", "text/javascript; charset=utf-8"],
  "/photo-preparation.js": ["photo-preparation.js", "text/javascript; charset=utf-8"],
  "/admin-photos.js": ["admin-photos.js", "text/javascript; charset=utf-8"],
  "/admin-classification.js": ["admin-classification.js", "text/javascript; charset=utf-8"],
  "/admin-details.js": ["admin-details.js", "text/javascript; charset=utf-8"],
  "/admin-editor.js": ["admin-editor.js", "text/javascript; charset=utf-8"],
  "/admin-events.js": ["admin-events.js", "text/javascript; charset=utf-8"],
  "/admin-measurements.js": ["admin-measurements.js", "text/javascript; charset=utf-8"],
  "/admin-places.js": ["admin-places.js", "text/javascript; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/catalog-view.js": ["catalog-view.js", "text/javascript; charset=utf-8"],
  "/styles.css": ["styles.css", "text/css; charset=utf-8"],
  "/favicon.svg": ["favicon.svg", "image/svg+xml"]
};
let directory;
let server;
export let browser;
export let url;

export function specimen(i = 0, summary = "Descrizione pubblica") {
  return {
    id: "plant-" + String(i).padStart(3, "0"), code: "A" + String(i).padStart(5, "0"),
    taxon_name: "Pianta di prova", scientific_name: null, taxon_kind: "unverified",
    category: null, taxon_description: null, growth_habit: null,
    light: null, water: null, taxon_pollination: null, taxon_cold_min_c: null,
    cultivar_name: null, cultivar_fruit_notes: null, cultivar_cold_min_c: null,
    cultivar_pollination: null, summary, photo_url: null,
    catalog_class:null,pot_suitability:null,pot_notes:null,harvest_months:[],taxon_aliases:[],
    published_at: new Date(Date.parse("2026-01-01T00:00:00Z") - i * 1000).toISOString()
  };
}
export function json(data, status = 200) {
  return { status, contentType: "application/json; charset=utf-8", body: JSON.stringify(data) };
}

export function registerTestEnvironment() {
test.before(async () => {
  directory = mkdtempSync(join(tmpdir(), "piantee-cf-e2e-"));
  const assets=buildCloudflareSite(join(directory, "site"));
  // Fail before launching Chrome if a client module is missing from the test server.
  for(const name of assets.filter(name=>name.endsWith(".js")))
    if(!MIME["/"+name])throw Error("Browser fixture missing client module: "+name);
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
}
