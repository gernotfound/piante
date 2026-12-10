import test from "node:test";
import assert from "node:assert/strict";
import { assertReleaseBindings, assertTransitionRequest, assertTransitionStart,
  assertManagedVersion, awaitTransition, verifyMaintenanceHttp, releaseMessage } from "../../scripts/maintenance-release-state.mjs";
import { verifyPublishedSmoke } from "../../scripts/live-release-identity.mjs";
import { assertPackageMode, verifyPackagePair } from "../../scripts/verify-maintenance-packages.mjs";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const SHA="a".repeat(40), normalId="10000000-0000-4000-8000-000000000001",
  lockedId="10000000-0000-4000-8000-000000000002", newId="10000000-0000-4000-8000-000000000003";
function version(locked,id=locked?lockedId:normalId){
  const bindings=[{name:"DB",type:"d1",id:"f85671bc-a83c-4319-aa0f-503d0a81f042"},
    ...["CLIENT_ID","CLIENT_SECRET","ISSUER","OWNER_SUB","SESSION_KEY","SITE_ORIGIN"].map(k=>({name:"KINDE_"+k,type:"secret_text"}))];
  if(locked)bindings.push({name:"PIANTEE_RECOVERY_LOCK",type:"plain_text",text:"locked"});
  return {id,annotations:{"workers/message":releaseMessage(SHA,locked)},resources:{bindings,
    script_runtime:{compatibility_date:"2026-08-06",compatibility_flags:[],
      assets:{not_found_handling:"none",raw_run_worker_first:["/api","/api/*"]}}}};
}
test("maintenance: ordinary publish cannot accept any configured recovery lock",()=>{
  assertReleaseBindings(version(false));
  assert.throws(()=>assertReleaseBindings(version(true)),/Recovery attivo/);
  assert.throws(()=>assertReleaseBindings(version(false),true),/Recovery non attivo/);
  for(const value of ["","open",false,null]){
    const v=version(true);v.resources.bindings.at(-1).text=value;
    assert.throws(()=>assertReleaseBindings(v,null),/Binding recovery inatteso/);
    assert.throws(()=>assertReleaseBindings(v,false),/Recovery attivo/);
  }
  const bad=version(true);bad.resources.bindings.push({name:"OTHER",type:"secret_text"});
  assert.throws(()=>assertReleaseBindings(bad,true),/Binding inattesi/);
});
test("maintenance: explicit dispatch, identity, lock state and management origin",()=>{
  const req={operation:"maintenance-enter",event:"workflow_dispatch",sha:SHA,expectedVersion:normalId,confirmation:"ATTIVA"};
  assertTransitionRequest(req);
  for(const change of [{event:"push"},{sha:"a"},{expectedVersion:""},{confirmation:"RIAPRI_VERIFICATO"},{operation:"publish"}])
    assert.throws(()=>assertTransitionRequest({...req,...change}));
  assertTransitionRequest({...req,operation:"maintenance-exit",expectedVersion:lockedId,confirmation:"RIAPRI_VERIFICATO"});
  assertTransitionStart(version(false),SHA,normalId,true);
  assertTransitionStart(version(true),SHA,lockedId,false);
  assert.throws(()=>assertTransitionStart(version(false),"b".repeat(40),normalId,true),/main esatto/);
  assert.throws(()=>assertTransitionStart(version(true),SHA,normalId,false),/Versione attiva cambiata/);
  assert.throws(()=>assertTransitionStart(version(false),SHA,normalId,false),/Recovery non attivo/);
  assertManagedVersion(version(false),{id:normalId},"cf_cli");
  assert.throws(()=>assertManagedVersion(version(false),{id:lockedId},"cf_cli"),/Ultima versione/);
  assert.throws(()=>assertManagedVersion(version(false),{id:normalId},"api"),/Origine/);
});
test("maintenance: transition waits only for exact preceding version and rejects ambiguous new versions",async()=>{
  let n=0;
  assert.equal((await awaitTransition(async()=>++n===1?version(false):version(true),normalId,SHA,true,async()=>{})).id,lockedId);
  assert.equal((await awaitTransition(async()=>version(false,newId),lockedId,SHA,false,async()=>{})).id,newId);
  await assert.rejects(awaitTransition(async()=>version(false,newId),normalId,SHA,true,async()=>{}),/Recovery non attivo/);
  await assert.rejects(awaitTransition(async()=>version(false),normalId,SHA,true,async()=>{}),/Transizione non osservata/);
  const bad=version(true);bad.annotations["workers/message"]=releaseMessage("b".repeat(40),true);
  await assert.rejects(awaitTransition(async()=>bad,normalId,SHA,true,async()=>{}),/Versione transizione inattesa/);
  await verifyPublishedSmoke(async()=>version(true),lockedId,SHA,async()=>{},async()=>{},
    v=>v.annotations["workers/message"]===releaseMessage(SHA,true));
  await assert.rejects(verifyPublishedSmoke(async()=>version(true),lockedId,SHA,async()=>{},async()=>{}),/Versione live cambiata/);
});
test("maintenance: live HTTP probes are unauthenticated, non-mutating and fail closed",async()=>{
  let calls=0;
  const response=(headers={})=>Response.json({error:{code:"maintenance"}},{status:503,headers:{
    "Cache-Control":"no-store, max-age=0","Retry-After":"60",...headers}});
  await verifyMaintenanceHttp("https://fixture.test",async(url,init)=>{
    assert.ok(url.startsWith("https://fixture.test/api"));
    assert.equal(init.redirect,"manual");
    assert.equal(init.body,undefined);
    assert.equal(init.headers.Cookie,undefined);
    assert.equal(init.headers.Authorization,undefined);
    calls++;return response();
  });
  assert.ok(calls>=16);
  await assert.rejects(verifyMaintenanceHttp("https://fixture.test",async()=>new Response(null,{status:200})),/Maintenance HTTP inatteso/);
  await assert.rejects(verifyMaintenanceHttp("https://fixture.test",async()=>response({"Set-Cookie":"synthetic"})),/Cookie emesso/);
  await assert.rejects(verifyMaintenanceHttp("https://fixture.test",async()=>response({"Cache-Control":"public"})));
});
test("maintenance package: only build mode and exact text binding may differ",async t=>{
  const root=await mkdtemp(join(tmpdir(),"piantee-maintenance-pair-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const normal=join(root,"normal"),locked=join(root,"maintenance");
  const normalRoot={buildContext:{mode:"production",isPreview:false}};
  const lockedRoot={buildContext:{mode:"maintenance",isPreview:false}};
  const normalWorker={name:"piantee",env:{DB:{type:"d1",id:"synthetic"}}};
  const lockedWorker={name:"piantee",env:{...normalWorker.env,PIANTEE_RECOVERY_LOCK:{type:"text",value:"locked"}}};
  for(const [dir,rc,wc] of [[normal,normalRoot,normalWorker],[locked,lockedRoot,lockedWorker]]){
    await mkdir(join(dir,"workers/default/bundle"),{recursive:true});
    await writeFile(join(dir,"config.json"),JSON.stringify(rc));
    await writeFile(join(dir,"workers/default/worker.config.json"),JSON.stringify(wc));
    await writeFile(join(dir,"workers/default/bundle/index.js"),"fixture");
  }
  await verifyPackagePair(normal,locked);
  assert.throws(()=>assertPackageMode(normalRoot,lockedWorker,"production"),/Binding manutenzione presente/);
  assert.throws(()=>assertPackageMode(lockedRoot,normalWorker,"maintenance"),/Binding manutenzione non conforme/);
  await writeFile(join(locked,"workers/default/bundle/index.js"),"different");
  await assert.rejects(verifyPackagePair(normal,locked),/Moduli o asset diversi/);
  await writeFile(join(locked,"workers/default/bundle/index.js"),"fixture");
  lockedWorker.env.DB={type:"d1",id:"wrong"};
  await writeFile(join(locked,"workers/default/worker.config.json"),JSON.stringify(lockedWorker));
  await assert.rejects(verifyPackagePair(normal,locked),/Configurazione dei due pacchetti diversa/);
});
