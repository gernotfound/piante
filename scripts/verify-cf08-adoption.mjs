// Temporary, owner-authorized recovery of the cf management origin after
// CF-08's external API rehearsal. No general override input or retry path.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

const expected = Object.freeze({
  deployment: "03fa8c3c-71e0-49cc-9c33-474f590cb9d0",
  active: "e44f8b90-e2a4-4956-9037-6411f78b403b",
  latest: "a0c2efc5-7ce8-4edb-91ba-ebffd3d4df47",
  previous: "53c75f93cfa351562281708a010e9f984db91a92",
  modules: "f1579085bea1f37cdb0167b618f6427159142c024ec90e63e98517bfdd8fc3a4",
  assets: "626c0bfc2d8221aeedd7293185e33903ff2534d42fa10f387588ffdbb9c27dd8"
});
const lock = "PIANTEE_RECOVERY_LOCK";
const names = ["DB","KINDE_CLIENT_ID","KINDE_CLIENT_SECRET","KINDE_ISSUER",
  "KINDE_OWNER_SUB","KINDE_SESSION_KEY","KINDE_SITE_ORIGIN"];
const database = "f85671bc-a83c-4319-aa0f-503d0a81f042";
const same = isDeepStrictEqual;
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function requireValue(ok, what) {
  if (!ok) throw Error("Adozione CF-08 non autorizzata per questo stato: " + what);
}
function bindingNames(bindings, locked) {
  const wanted = locked ? [...names,lock] : names;
  requireValue(Array.isArray(bindings) && same(bindings.map(b=>b.name).sort(),[...wanted].sort()),"binding inattesi");
  for (const binding of bindings) {
    requireValue(binding.name==="DB" ? binding.type==="d1" && binding.id===database :
      binding.name===lock ? binding.type==="plain_text" && binding.text==="locked" :
      binding.type==="secret_text","tipo o identità binding");
  }
}
function deploymentMatches(d,e) {
  return d?.id===e.deployment && d.versions?.length===1 &&
    d.versions[0].version_id===e.active && d.versions[0].percentage===100;
}
export function verifyAdoptionState({deployment,source,versions,active,latest,settings,route}, e=expected) {
  requireValue(deploymentMatches(deployment,e),"deployment attivo cambiato");
  requireValue(source==="api","origine della gestione cambiata");
  requireValue(versions?.items?.[0]?.id===e.latest,"ultima versione cambiata");
  requireValue(active?.id===e.active && latest?.id===e.latest &&
    active.annotations?.["workers/message"]==="Piantee main "+e.previous,"identità versioni");
  requireValue(digest(active.modules)===e.modules && digest(latest.modules)===e.modules,"moduli diversi");
  requireValue(digest(active.assets)===e.assets && digest(latest.assets)===e.assets,"asset diversi");
  for(const version of [active,latest]){
    requireValue(version.main_module==="index.js" && version.compatibility_date==="2026-08-06" &&
      same(version.compatibility_flags??[],[]) && version.usage_model==="standard","runtime diverso");
  }
  bindingNames(active.bindings,false);
  bindingNames(latest.bindings,true);
  const { [lock]: extra, ...remaining }=latest.env??{};
  requireValue(extra?.type==="plain_text" && extra.text==="locked" &&
    same(Object.keys(active.env??{}).sort(),[...names].sort()) && same(active.env,remaining),"env diverso");
  bindingNames(settings.bindings,true);
  requireValue(settings.compatibility_date==="2026-08-06" && same(settings.compatibility_flags,[]) &&
    settings.usage_model==="standard" && settings.logpush===false &&
    same(settings.tail_consumers,[]) && same(settings.placement,{}) &&
    (settings.tags??[]).length===0,"configurazione script diversa");
  requireValue(route.enabled===true && route.previews_enabled===false,"routing diverso");
}
async function run() {
  const account=process.env.CLOUDFLARE_ACCOUNT_ID, token=process.env.CLOUDFLARE_API_TOKEN;
  requireValue(/^[a-f0-9]{32}$/.test(account??"")&&token,"credenziali dedicate mancanti");
  const base="https://api.cloudflare.com/client/v4/accounts/"+account;
  async function get(path) {
    const response=await fetch(base+path,{headers:{Authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(20000)});
    requireValue(response.ok,"read-back provider HTTP "+response.status);
    const envelope=await response.json();
    requireValue(envelope.success===true,"read-back provider");
    return envelope.result;
  }
  const p="/workers/scripts/piantee";
  const v="/workers/workers/67bf919ba2cd4c86b292196ea879544f/versions/";
  const [deployments,service,versions,active,latest,settings,route]=await Promise.all([
    get(p+"/deployments"),get("/workers/services/piantee"),get(p+"/versions"),
    get(v+expected.active+"?include=modules"),get(v+expected.latest+"?include=modules"),
    get(p+"/settings"),get(p+"/subdomain")
  ]);
  verifyAdoptionState({deployment:deployments.deployments[0],
    source:service.default_environment?.script?.last_deployed_from,versions,active,latest,settings,route});
  // Refuse a concurrent deployment or upload observed while reading the snapshot.
  const [again,last]=await Promise.all([get(p+"/deployments"),get(p+"/versions")]);
  requireValue(deploymentMatches(again.deployments[0],expected)&&last.items[0]?.id===expected.latest,"stato cambiato durante il controllo");
  console.log("CF-08: unica adozione autorizzata; versioni, moduli, binding e routing corrispondono.");
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{await run();}
  catch(error){
    // No API payloads, binding contents, URLs or credentials in logs.
    console.error(error instanceof Error && error.message.startsWith("Adozione CF-08")?
      error.message:"Adozione CF-08: verifica non riuscita");
    process.exitCode=1;
  }
}
