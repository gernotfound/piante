import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { awaitPublishedVersion, verifyPublishedSmoke } from "./live-release-identity.mjs";
import { assertReleaseBindings, assertTransitionRequest, assertTransitionStart,
  assertManagedVersion, awaitTransition, verifyMaintenanceHttp, releaseMessage } from "./maintenance-release-state.mjs";

const origin = "https://piantee.califano-ger.workers.dev";
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const sha = process.env.GITHUB_SHA;
const mode = process.argv[2];
assert.match(account || "", /^[a-f0-9]{32}$/);
assert.match(sha || "", /^[a-f0-9]{40}$/);
assert.ok(token && ["preflight", "postdeploy", "maintenance-preflight", "maintenance-postdeploy"].includes(mode));
const transition = mode.startsWith("maintenance-");
const operation = process.env.RELEASE_OPERATION;
const expectedVersion = process.env.EXPECTED_VERSION;
const targetLocked = operation === "maintenance-enter";
if (transition) assertTransitionRequest({operation,event:process.env.GITHUB_EVENT_NAME,sha,expectedVersion,confirmation:process.env.MAINTENANCE_CONFIRMATION});
const accountUrl = "https://api.cloudflare.com/client/v4/accounts/" + account;
const worker = accountUrl + "/workers/scripts/piantee";

async function api(path, base = worker) {
  const response = await fetch(base + path, { headers: { Authorization: "Bearer " + token },
    redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("Cloudflare read-back HTTP " + response.status);
  const data = await response.json();
  if (data.success !== true) throw new Error("Cloudflare read-back failed");
  return data.result;
}
async function liveVersion(expectedLocked = false) {
  const result = await api("/deployments");
  const current = result.deployments[0];
  assert.equal(current.versions.length, 1, "Deployment non esclusivo: non sovrascrivere una distribuzione graduale");
  assert.equal(current.versions[0].percentage, 100);
  const id = current.versions[0].version_id;
  assert.match(id, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  const version = await api("/versions/" + id);
  assertReleaseBindings(version,expectedLocked);
  const route = await api("/subdomain");
  assert.equal(route.enabled, true);
  assert.equal(route.previews_enabled, false);
  assert.equal(version.id,id,"Read-back versione non coerente");
  return version;
}
async function assertManaged(version) {
  const [versions,service]=await Promise.all([
    api("/versions"),api("/workers/services/piantee",accountUrl)
  ]);
  assertManagedVersion(version,versions.items?.[0],service.default_environment?.script?.last_deployed_from);
}
// A transition is not a release of new code. Compare the actual live module
// with the exact verified package, before switching and after deployment.
async function assertLiveModule(version) {
  const details=await api("/workers/workers/67bf919ba2cd4c86b292196ea879544f/versions/"+
    version.id+"?include=modules",accountUrl);
  const local=await readFile(".cloudflare/output/v1/workers/default/bundle/index.js");
  assert.ok(details.id===version.id && details.main_module==="index.js" &&
    details.modules?.length===1 && details.modules[0].name==="index.js" &&
    Buffer.from(details.modules[0].content_base64,"base64").equals(local),
    "Modulo live diverso dal pacchetto verificato");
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
  const privateBackup = await fetch(origin + "/api/v1/admin/backup",{method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000),headers:{Origin:origin}});
  assert.equal(privateBackup.status,403);
  assert.equal(privateBackup.headers.get("content-disposition"),null);
  assert.equal((await privateBackup.json()).error?.code,"forbidden");
  const anonymousPhoto=await fetch(origin+"/api/v1/admin/specimens/fixture/photos",{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000)});
  assert.equal(anonymousPhoto.status,403);
  const anonymousPhotoBackup=await fetch(origin+"/api/v1/admin/photo-backup/start",{method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000),headers:{Origin:origin}});
  assert.equal(anonymousPhotoBackup.status,403);
  assert.equal(anonymousPhotoBackup.headers.get("content-disposition"),null);
  const unknownPhoto=await fetch(origin+"/api/v1/catalog/photos/"+randomUUID()+"/1/thumbnail",{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000)});
  assert.equal(unknownPhoto.status,404);
  assert.equal((await unknownPhoto.json()).error?.code,"not_found");
}
async function lockedSmoke() {
  await compareAssets(".cloudflare/output/v1/workers/default/assets",randomUUID());
  await verifyMaintenanceHttp(origin);
}
async function verifyTransitionSmoke(version, locked) {
  // Check the same version on both sides of the bounded edge propagation retries.
  const read=async()=>{
    const current=await liveVersion(locked);
    assert.equal(current.annotations?.["workers/message"],releaseMessage(sha,locked));
    return current;
  };
  await verifyPublishedSmoke(read,version.id,sha,locked?lockedSmoke:smoke,undefined,
    current=>current.annotations?.["workers/message"]===releaseMessage(sha,locked));
}
try {
  if (transition) {
    const version=mode==="maintenance-preflight"
      ? await liveVersion(!targetLocked)
      : await awaitTransition(()=>liveVersion(null),expectedVersion,sha,targetLocked);
    if(mode==="maintenance-preflight")assertTransitionStart(version,sha,expectedVersion,targetLocked);
    await assertManaged(version);
    await assertLiveModule(version);
    await verifyTransitionSmoke(version,mode==="maintenance-preflight"?!targetLocked:targetLocked);
    // Reject a new upload or management change during the probes, even if traffic
    // remained on the same deployment.
    const current=await liveVersion(mode==="maintenance-preflight"?!targetLocked:targetLocked);
    assert.equal(current.id,version.id,"Versione cambiata durante la verifica manutenzione");
    await assertManaged(current);
    console.log("Manutenzione "+mode+": versione "+version.id+" verificata.");
  } else {
    const version=mode==="postdeploy"
      ? await awaitPublishedVersion(liveVersion,sha,undefined,process.env.PREVIOUS_VERSION)
      : await liveVersion();
    await assertManaged(version);
    if(mode==="postdeploy") {
      await assertLiveModule(version);
      await verifyPublishedSmoke(liveVersion,version.id,sha,smoke);
      await assertManaged(version);
    }
    if(mode==="preflight") {
      const annotation=version.annotations||{};
      const deployedSha=annotation["workers/commit_sha"]||
        /^Piantee main ([a-f0-9]{40})$/.exec(annotation["workers/message"]||"")?.[1];
      // Unknown historic release metadata must never suppress a required deployment.
      console.log((/^[a-f0-9]{40}$/.test(deployedSha||"")?deployedSha:"unknown")+" "+version.id);
      console.error("Preflight Piantee: binding e routing verificati.");
    } else console.log("Postdeploy Piantee: versione "+version.id+"; binding, routing e asset verificati.");
  }
} catch (error) {
  // Provider response bodies, bindings and credentials must never be logged.
  console.error(error instanceof Error ? error.message : "Verifica release non riuscita");
  process.exitCode=1;
}
