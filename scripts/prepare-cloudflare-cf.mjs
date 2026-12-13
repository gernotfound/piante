import { copyFileSync, existsSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCloudflareSite } from "./build-cloudflare-site.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const generated = join(root, "cloudflare", "dist");
const publicDir = join(root, "cloudflare", "public");
const expected = ["admin-backup.js", "admin-classification.js", "admin-details.js", "admin-editor.js", "admin-events.js", "admin-measurements.js", "admin-photos.js", "admin-places.js", "admin.css", "admin.html", "admin.js", "app.js", "catalog-view.js", "favicon.svg", "index.html", "photo-backup-format.js", "photo-preparation.js", "photo-upload-format.js", "robots.txt", "sitemap.xml", "styles.css"];

const files = buildCloudflareSite();
if (JSON.stringify(files) !== JSON.stringify(expected)) {
  throw new Error("Asset Cloudflare inatteso; verificare prima la pubblicazione.");
}
if (existsSync(publicDir)) {
  if (lstatSync(publicDir).isSymbolicLink() || !lstatSync(publicDir).isDirectory()) {
    throw new Error("Directory pubblica Cloudflare non sicura.");
  }
  rmSync(publicDir, { recursive: true, force: true });
}
mkdirSync(publicDir);
for (const filename of ["favicon.svg", "robots.txt", "sitemap.xml"]) {
  copyFileSync(join(generated, filename), join(publicDir, filename));
}
