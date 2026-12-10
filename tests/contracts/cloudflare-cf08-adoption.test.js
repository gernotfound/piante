import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyAdoptionState } from "../../scripts/verify-cf08-adoption.mjs";
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function fixture(){
  const env = { DB:{type:"d1",id:"f85671bc-a83c-4319-aa0f-503d0a81f042"} };
  for(const key of ["CLIENT_ID","CLIENT_SECRET","ISSUER","OWNER_SUB","SESSION_KEY","SITE_ORIGIN"])env["KINDE_"+key]={type:"secret_text"};
  const bindings=Object.entries(env).map(([name,value])=>({name,...value}));
  const active={id:"active",annotations:{"workers/message":"Piantee main previous"},modules:[{name:"index.js",content_base64:"fixture"}],assets:{config:{}},
    main_module:"index.js",compatibility_date:"2026-08-06",compatibility_flags:[],usage_model:"standard",env,bindings};
  const lock={type:"plain_text",text:"locked"};
  const latest={...structuredClone(active),id:"latest",env:{...structuredClone(env),PIANTEE_RECOVERY_LOCK:lock},
    bindings:[...structuredClone(bindings),{name:"PIANTEE_RECOVERY_LOCK",...lock}]};
  const state={deployment:{id:"deployment",versions:[{version_id:"active",percentage:100}]},source:"api",versions:{items:[{id:"latest"}]},
    active,latest,settings:{bindings:structuredClone(latest.bindings),compatibility_date:"2026-08-06",compatibility_flags:[],usage_model:"standard",logpush:false,tail_consumers:[],placement:{},tags:[]},
    route:{enabled:true,previews_enabled:false}};
  return {state,expected:{deployment:"deployment",active:"active",latest:"latest",previous:"previous",modules:hash(active.modules),assets:hash(active.assets)}};
}
test("adozione una tantum: solo lo snapshot esatto è consentito",()=>{
  const {state,expected}=fixture();
  verifyAdoptionState(state,expected);
  for(const change of [
    s=>s.deployment.versions[0].version_id="latest",s=>s.versions.items.unshift({id:"new"}),
    s=>s.source="wrangler",s=>s.latest.modules[0].content_base64="altered",s=>s.latest.assets.config.other=true,
    s=>s.latest.env.KINDE_ISSUER.type="plain_text",s=>s.latest.bindings.pop(),
    s=>s.settings.bindings.push({name:"OTHER",type:"secret_text"}),s=>s.route.previews_enabled=true,
    s=>s.latest.compatibility_date="2026-01-01",s=>s.deployment.versions[0].percentage=50
  ]){
    const changed=structuredClone(state);change(changed);
    assert.throws(()=>verifyAdoptionState(changed,expected),/Adozione CF-08 non autorizzata/);
  }
});
