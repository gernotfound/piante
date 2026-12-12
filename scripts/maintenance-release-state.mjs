import assert from "node:assert/strict";

export const RECOVERY_LOCK = "PIANTEE_RECOVERY_LOCK";
const database = "f85671bc-a83c-4319-aa0f-503d0a81f042";
const secrets = ["KINDE_CLIENT_ID", "KINDE_CLIENT_SECRET", "KINDE_ISSUER",
  "KINDE_OWNER_SUB", "KINDE_SESSION_KEY", "KINDE_SITE_ORIGIN"];
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{40}$/;

export function assertReleaseBindings(version, expectedLocked = false) {
  const bindings = version.resources?.bindings;
  assert.ok(Array.isArray(bindings), "Binding mancanti");
  const locked = bindings.some(b => b.name === RECOVERY_LOCK);
  if (expectedLocked === false) assert.ok(!locked, "Recovery attivo: pubblicazione vietata");
  if (expectedLocked === true) assert.ok(locked, "Recovery non attivo: riapertura vietata");
  const expected = ["DB", ...secrets, ...(locked ? [RECOVERY_LOCK] : [])].sort();
  assert.ok(JSON.stringify(bindings.map(b=>b.name).sort()) === JSON.stringify(expected), "Binding inattesi");
  const db = bindings.find(b=>b.name==="DB");
  assert.ok(db.type==="d1" && db.id===database, "Binding D1 non coerente");
  for (const name of secrets) assert.equal(bindings.find(b=>b.name===name).type, "secret_text");
  if (locked) {
    const binding=bindings.find(b=>b.name===RECOVERY_LOCK);
    assert.ok(binding.type==="plain_text" && binding.text==="locked", "Binding recovery inatteso");
  }
  const runtime=version.resources.script_runtime;
  assert.equal(runtime.compatibility_date,"2026-08-06");
  assert.deepEqual(runtime.compatibility_flags||[],[]);
  assert.equal(runtime.assets.not_found_handling,"none");
  assert.deepEqual(runtime.assets.raw_run_worker_first,["/api","/api/*"]);
  return locked;
}

export function releaseMessage(sha, locked) {
  assert.match(sha,SHA);
  return "Piantee " + (locked ? "maintenance " : "main ") + sha;
}

export function assertTransitionRequest({operation,event,sha,expectedVersion,confirmation}) {
  assert.ok(event==="workflow_dispatch", "La manutenzione richiede avvio manuale");
  assert.match(sha,SHA);
  assert.match(expectedVersion??"",UUID,"Specificare la versione attiva esatta");
  assert.ok(operation==="maintenance-enter" || operation==="maintenance-exit","Operazione inattesa");
  assert.equal(confirmation,operation==="maintenance-enter" ? "ATTIVA" : "RIAPRI_VERIFICATO",
    "Conferma manutenzione non valida");
}

export function assertTransitionStart(version, sha, expectedVersion, targetLocked) {
  assert.equal(version.id,expectedVersion,"Versione attiva cambiata");
  assertReleaseBindings(version,!targetLocked);
  assert.equal(version.annotations?.["workers/message"],releaseMessage(sha,!targetLocked),
    "La manutenzione richiede main esatto già pubblicato; non cambiare codice durante il restore");
}

export function assertManagedVersion(version, latest, source) {
  assert.equal(source,"cf_cli","Origine di gestione non riconosciuta");
  assert.equal(latest?.id,version.id,"Ultima versione caricata diversa dalla versione attiva");
}

export async function awaitTransition(read, previousId, sha, targetLocked,
  sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  assert.match(previousId,UUID);
  for(let attempt=0;attempt<4;attempt++) {
    const version=await read();
    if(version.id!==previousId) {
      assertReleaseBindings(version,targetLocked);
      assert.equal(version.annotations?.["workers/message"],releaseMessage(sha,targetLocked),
        "Versione transizione inattesa");
      return version;
    }
    assertTransitionStart(version,sha,previousId,targetLocked);
    if(attempt<3)await sleep(5000);
  }
  throw Error("Transizione non osservata sul provider");
}

const routes = [
  ["GET","/api"],["GET","/api/unknown"],["GET","/api/v1/catalog"],
  ["GET","/api/v1/catalog/categories"],["GET","/api/v1/catalog/fixture"],
  ["GET","/api/v1/admin/session"],["GET","/api/v1/admin/specimens"],
  ["GET","/api/v1/admin/seed-lots"],["GET","/api/v1/admin/locations"],
  ["GET","/api/v1/admin/specimens/fixture/cultivation-events"],
  ["GET","/api/v1/admin/specimens/fixture/photos"],
  ["GET","/api/v1/catalog/photos/30000000-0000-4000-8000-000000000001/1/thumbnail"],
  ["POST","/api/v1/admin/photo-backup/start"],["POST","/api/v1/admin/backup"],["POST","/api/v1/admin/taxa"],["POST","/api/v1/admin/specimens"],
  ["POST","/api/v1/admin/cultivation-events/batch"],
  ["GET","/api/auth/login"],["GET","/api/auth/callback?code=synthetic&state=synthetic"],
  ["POST","/api/auth/logout"]
];

// Never supply a real session, valid OAuth state or a valid mutation body.
// If a probe reaches an unlocked version, it must not write user data.
export async function verifyMaintenanceHttp(origin, fetcher=fetch) {
  for (const [method,path] of routes) {
    const response=await fetcher(origin+path,{method,redirect:"manual",cache:"no-store",
      signal:AbortSignal.timeout(20000),headers:{Origin:origin}});
    assert.equal(response.status,503,"Maintenance HTTP inatteso: "+method+" "+path);
    assert.equal(response.headers.get("Cache-Control"),"no-store, max-age=0");
    assert.equal(response.headers.get("Retry-After"),"60");
    assert.ok(!response.headers.has("Set-Cookie"),"Cookie emesso durante la manutenzione");
    const body=await response.json();
    assert.ok(body?.error?.code==="maintenance" &&
      Object.keys(body).length===1 && Object.keys(body.error).length===1,"Risposta maintenance inattesa");
  }
}
