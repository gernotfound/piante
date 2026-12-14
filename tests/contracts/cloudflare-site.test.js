import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { buildCloudflareSite } from "../../scripts/build-cloudflare-site.mjs";

const ROOT = new URL("../../", import.meta.url);
const SOURCES = {
  "index.html": "cloudflare/site/index.html",
  "admin.html": "cloudflare/site/admin.html",
  "admin.css": "cloudflare/site/admin.css",
  "admin.js": "cloudflare/site/admin.js",
  "admin-backup.js": "cloudflare/site/admin-backup.js",
  "photo-upload-format.js": "cloudflare/site/photo-upload-format.js",
  "photo-backup-format.js": "cloudflare/site/photo-backup-format.js",
  "photo-preparation.js": "cloudflare/site/photo-preparation.js",
  "admin-photos.js": "cloudflare/site/admin-photos.js",
  "admin-details.js": "cloudflare/site/admin-details.js",
  "admin-classification.js": "cloudflare/site/admin-classification.js",
  "admin-editor.js": "cloudflare/site/admin-editor.js",
  "admin-events.js": "cloudflare/site/admin-events.js",
  "admin-measurements.js": "cloudflare/site/admin-measurements.js",
  "admin-places.js": "cloudflare/site/admin-places.js",
  "app.js": "cloudflare/site/app.js",
  "catalog-view.js": "cloudflare/site/catalog-view.js",
  "styles.css": "cloudflare/site/styles.css",
  "favicon.svg": "favicon.svg",
  "robots.txt": "cloudflare/site/robots.txt",
  "sitemap.xml": "cloudflare/site/sitemap.xml"
};
const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("Cloudflare costruisce esclusivamente gli asset dichiarati", () => {
  const dir = mkdtempSync(join(tmpdir(), "piantee-cf-build-"));
  try {
    const output = join(dir, "public");
    const emitted = buildCloudflareSite(output);
    assert.deepEqual(emitted, Object.keys(SOURCES).sort());
    for (const [asset, source] of Object.entries(SOURCES)) {
      assert.deepEqual(readFileSync(join(output, asset)), readFileSync(new URL(source, ROOT)));
    }
    assert.deepEqual(readdirSync(output).sort(), Object.keys(SOURCES).sort());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("l'elenco non cresce quando vengono aggiunti file non revisionati", async () => {
  const workspace = mkdtempSync(join(tmpdir(), "piantee-cf-negative-"));
  try {
    for (const source of [...Object.values(SOURCES), "scripts/build-cloudflare-site.mjs"]) {
      const destination = join(workspace, source);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(new URL(source, ROOT), destination);
    }
    const secret = join(workspace, "cloudflare/site/server-secret-never-publish.js");
    writeFileSync(secret, "export const neverPublic = true;\\n");
    const { buildCloudflareSite: isolatedBuild } = await import(
      pathToFileURL(join(workspace, "scripts/build-cloudflare-site.mjs")).href
    );
    const emitted = isolatedBuild();
    assert.deepEqual(emitted, Object.keys(SOURCES).sort());
    assert.equal(existsSync(join(workspace, "cloudflare/dist/server-secret-never-publish.js")), false);
  } finally { rmSync(workspace, { recursive: true, force: true }); }
});

test("tutte le risorse statiche HTML hanno un asset pubblicato", () => {
  const html = read("cloudflare/site/index.html");
  const js = read("cloudflare/site/app.js");
  const css = read("cloudflare/site/styles.css");
  const paths = [...html.matchAll(/(?:href|src)="(\/[a-z.\/-]+)"/g)].map(match => match[1]);
  for (const path of paths) {
    if (path.startsWith("/#") || path === "/") continue;
    assert.ok(path.slice(1) in SOURCES, "Riferimento non pubblicato: " + path);
  }
  assert.match(html, /lang="it"/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /<main>/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /<section id="plant-detail"[^>]*hidden>/);
  assert.doesNotMatch(html, /<dialog\b/);
  assert.match(html, /href="\/favicon.svg"/);
  assert.ok(html.includes('rel="canonical" href="https://piantee.califano-ger.workers.dev/"'));
  assert.ok(html.includes('property="og:type" content="website"'));
  assert.ok(html.includes('property="og:url" content="https://piantee.califano-ger.workers.dev/"'));
  const robots = read("cloudflare/site/robots.txt");
  const sitemap = read("cloudflare/site/sitemap.xml");
  assert.ok(robots.includes("Disallow: /admin"));
  assert.ok(robots.includes("Disallow: /api/auth/"));
  assert.ok(robots.includes("Sitemap: https://piantee.califano-ger.workers.dev/sitemap.xml"));
  assert.ok(sitemap.includes("<loc>https://piantee.califano-ger.workers.dev/</loc>"));
  assert.doesNotMatch(sitemap, /\/api\/|\/admin/);
  assert.deepEqual([...html.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map(match => match[1]), ["/app.js"]);
  assert.match(html, /<script src="\/app\.js" type="module"><\/script>/);
  assert.doesNotMatch(html + js, /login|checkout|pagamento/i);
  assert.match(css, /minmax\(0,\s*1fr\)/);
  assert.match(css, /@media \(min-width: 600px\)/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(js, /\/api\/v1\/catalog/);
  assert.doesNotMatch(js, /innerHTML\s*=/);
});

test("i client caricano solo moduli JavaScript locali dichiarati", () => {
  for (const [asset, source] of Object.entries(SOURCES)) {
    if (!asset.endsWith(".js")) continue;
    const js = read(source);
    // Dynamic loading requires its own review; the current clients use static local modules.
    assert.doesNotMatch(js, /\bimport\s*\(/);
    for (const statement of js.matchAll(/^\s*import\s+([^;]+);/gm)) {
      const match = /(?:^|\bfrom\s+)(["'])([^"']+)\1\s*$/.exec(statement[1]);
      assert.ok(match, "Import non riconosciuto: " + asset);
      const path = match[2];
      assert.ok(path.startsWith("./") && Object.hasOwn(SOURCES, path.slice(2)) &&
        path.endsWith(".js"), "Modulo non autorizzato: " + path);
    }
  }
  const admin = read("cloudflare/site/admin.html");
  assert.deepEqual([...admin.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map(match => match[1]), ["/admin.js"]);
});

test("i moduli dei dettagli e scritture amministrative sono importati solo dall’entrypoint owner", () => {
  const entry = read("cloudflare/site/admin.js");
  const details = read("cloudflare/site/admin-details.js");
  const editor = read("cloudflare/site/admin-editor.js");
  assert.match(entry, /import \{ createAdminDetails \} from "\.\/admin-details\.js"/);
  assert.match(details, /export function createAdminDetails/);
  assert.match(entry, /import \{ createAdminEditor \} from "\.\/admin-editor\.js"/);
  assert.match(editor, /export function createAdminEditor/);
  assert.doesNotMatch(read("cloudflare/site/app.js"), /admin-(?:editor|details)/);
});

test("gli stili del gestionale non vengono caricati nella vetrina e le regole pubbliche restano disponibili", () => {
  const adminHtml = read("cloudflare/site/admin.html");
  const publicHtml = read("cloudflare/site/index.html");
  const publicCss = read("cloudflare/site/styles.css");
  const adminCss = read("cloudflare/site/admin.css");
  assert.match(adminHtml, /href="\/styles\.css">\s*<link rel="stylesheet" href="\/admin\.css"/);
  assert.doesNotMatch(publicHtml, /admin\.css/);
  for (const rule of [".category-nav", ".plant-link", ".plant-category", ".detail-page"]) {
    assert.ok(publicCss.includes(rule), "Regola pubblica mancante: " + rule);
  }
  assert.doesNotMatch(publicCss, /\.admin-(?:shell|navigation|workspace|form)/);
  assert.match(adminCss, /\.admin-navigation/);
  assert.doesNotMatch(adminCss, /^(?:\.intro|\.plant-category|\.plant-content)\b/m);
});

test("catalogo pubblico: markup generato in un modulo esplicito senza inserire HTML non fidato", () => {
  const app = read("cloudflare/site/app.js");
  const view = read("cloudflare/site/catalog-view.js");
  assert.match(app, /import \{[^}]*plantCard[^}]*\} from "\.\/catalog-view\.js"/);
  assert.match(view, /function plantCard\(record, onDetails\)/);
  assert.doesNotMatch(view + app, /innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML\s*\(/);
  assert.match(view, /\.textContent\s*=/);
});

test("script e source map backend, segreti e DB sono esclusi dalla vetrina", () => {
  const assets = Object.keys(SOURCES);
  assert.equal(assets.some(path => /\.map$|\.env|\.sql$|\.json$|worker|server/i.test(path)), false);
  const buildSource = read("scripts/build-cloudflare-site.mjs");
  assert.doesNotMatch(buildSource, /readdirSync|cpSync.*recursive/);
  assert.match(read(".gitignore"), /\/cloudflare\/dist\//);
});
