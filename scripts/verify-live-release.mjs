import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { awaitPublishedVersion, verifyPublishedSmoke } from "./live-release-identity.mjs";

const origin = "https://piantee.califano-ger.workers.dev";
const database = "f85671bc-a83c-4319-aa0f-503d0a81f042";
const secrets = ["KINDE_CLIENT_ID", "KINDE_CLIENT_SECRET", "KINDE_ISSUER",
  "KINDE_OWNER_SUB", "KINDE_SESSION_KEY", "KINDE_SITE_ORIGIN"];
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const sha = process.env.GITHUB_SHA;
const mode = process.argv[2];
assert.match(account || "", /^[a-f0-9]{32}$/);
assert.match(sha || "", /^[a-f0-9]{40}$/);
assert.ok(token && ["preflight", "postdeploy"].includes(mode));
const worker = "https://api.cloudflare.com/client/v4/accounts/" + account + "/workers/scripts/piantee";

async function api(path) {
  const response = await fetch(worker + path, { headers: { Authorization: "Bearer " + token },
    redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("Cloudflare read-back HTTP " + response.status);
  const data = await response.json();
  if (data.success !== true) throw new Error("Cloudflare read-back failed");
  return data.result;
}
function assertBindings(version) {
  const bindings = version.resources?.bindings;
  assert.ok(Array.isArray(bindings), "Binding mancanti");
  assert.ok(!bindings.some(b => b.name === "PIANTEE_RECOVERY_LOCK"), "Recovery attivo: pubblicazione vietata");
  assert.deepEqual(bindings.map(b => b.name).sort(), ["DB", ...secrets].sort());
  assert.equal(bindings.find(b => b.name === "DB").type, "d1");
  assert.equal(bindings.find(b => b.name === "DB").id, database);
  for (const name of secrets) assert.equal(bindings.find(b => b.name === name).type, "secret_text");
  const runtime = version.resources.script_runtime;
  assert.equal(runtime.compatibility_date, "2026-08-06");
  assert.deepEqual(runtime.compatibility_flags || [], []);
  assert.equal(runtime.assets.not_found_handling, "none");
  assert.deepEqual(runtime.assets.raw_run_worker_first, ["/api", "/api/*"]);
}
async function liveVersion() {
  const result = await api("/deployments");
  const current = result.deployments[0];
  assert.equal(current.versions.length, 1, "Deployment non esclusivo: non sovrascrivere una distribuzione graduale");
  assert.equal(current.versions[0].percentage, 100);
  const id = current.versions[0].version_id;
  assert.match(id, /^[a-f0-9-]{36}$/);
  const version = await api("/versions/" + id);
  assertBindings(version);
  const route = await api("/subdomain");
  assert.equal(route.enabled, true);
  assert.equal(route.previews_enabled, false);
  return version;
}
async function publicFetch(path, probe) {
  const url = new URL(path, origin);
  url.searchParams.set("release", sha);
  url.searchParams.set("probe", probe);
  // Only public static assets accept arbitrary query parameters; API callers use their own URLs.
  const response = await fetch(url, { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(20000) });
  assert.equal(new URL(response.url).origin, origin);
  return response;
}
async function compareAssets(directory, probe, prefix = "") {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) { await compareAssets(join(directory, entry.name), probe, relative + "/"); continue; }
    assert.ok(entry.isFile());
    const route = relative === "index.html" ? "/" : relative === "admin.html" ? "/admin" : "/" + relative;
    const response = await publicFetch(route, probe);
    assert.equal(response.status, 200, "Asset non servito: " + relative);
    const digest = value => createHash("sha256").update(value).digest("hex");
    const actual=digest(Buffer.from(await response.arrayBuffer()));
    const expected=digest(await readFile(join(directory, entry.name)));
    const evidence=["etag","cf-ray","content-type","age"].map(name=>name+"="+(response.headers.get(name)||"assente")).join("; ");
    assert.equal(actual,expected,"Asset live diverso dal pacchetto verificato: "+relative+
      " ("+new URL(response.url).pathname+"; "+evidence+")");
  }
}
async function smoke() {
  await compareAssets(".cloudflare/output/v1/workers/default/assets", randomUUID());
  const catalog = await fetch(origin + "/api/v1/catalog?limit=1", { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000) });
  assert.equal(catalog.status, 200);
  const body = await catalog.json();
  assert.ok(Array.isArray(body.items));
  const botanical = await fetch(origin + "/api/v1/catalog?limit=1&catalog_class=fruit&harvest_month=12&pot_suitability=conditional&q=Piantee", {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000)
  });
  assert.equal(botanical.status, 200, "Filtri botanici non disponibili");
  const filtered = await botanical.json();
  assert.ok(Array.isArray(filtered.items));
  for (const item of filtered.items) {
    assert.equal(item.pot_suitability, "conditional");
    assert.ok(Array.isArray(item.harvest_months) && item.harvest_months.includes(12));
  }
  const invalidMonth = await fetch(origin + "/api/v1/catalog?harvest_month=13", {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000)
  });
  assert.equal(invalidMonth.status, 400);
  assert.equal((await invalidMonth.json()).error?.code, "invalid_request");
  const privateSession = await fetch(origin + "/api/v1/admin/session", { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(20000) });
  assert.equal(privateSession.status, 403);
  assert.equal((await privateSession.json()).error?.code, "forbidden");
}
try {
  const version = mode === "postdeploy"
    ? await awaitPublishedVersion(liveVersion, sha)
    : await liveVersion();
  if (mode === "postdeploy") {
    await verifyPublishedSmoke(liveVersion,version.id,sha,smoke);
  }
  if (mode === "preflight") {
    const annotation = version.annotations || {};
    const deployedSha = annotation["workers/commit_sha"] ||
      /^Piantee main ([a-f0-9]{40})$/.exec(annotation["workers/message"] || "")?.[1];
    // Unknown historic release metadata must never suppress a required deployment.
    console.log(/^[a-f0-9]{40}$/.test(deployedSha || "") ? deployedSha : "unknown");
    console.error("Preflight Piantee: binding e routing verificati.");
  } else console.log("Postdeploy Piantee: versione " + version.id + "; binding, routing e asset verificati.");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Verifica release non riuscita");
  process.exitCode = 1;
}
