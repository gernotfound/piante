import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../../cloudflare/worker/index.js";

test("recovery lock rifiuta tutte le API prima di qualunque binding o chiamata Kinde",async()=>{
  for (const lock of ["locked","","open",null,false]) {
    const env={PIANTEE_RECOVERY_LOCK:lock,
      get DB(){assert.fail("D1 non deve essere consultato");},
      get KINDE_ISSUER(){assert.fail("Kinde non deve essere consultato");},
      ASSETS:{fetch:async()=>new Response("static")}};
    for(const path of ["/api","/api/auth/login","/api/auth/callback","/api/auth/logout",
      "/api/v1/admin/session","/api/v1/admin/specimens","/api/v1/catalog","/api/unknown"]){
      const response=await worker.fetch(new Request("https://piantee.example.test"+path),env);
      assert.equal(response.status,503);
      assert.deepEqual(await response.json(),{error:{code:"maintenance"}});
      assert.equal(response.headers.get("Cache-Control"),"no-store, max-age=0");
    }
    assert.equal(await (await worker.fetch(new Request("https://piantee.example.test/"),env)).text(),"static");
  }
});

test("recovery lock non è una configurazione ordinaria e Publish lo rifiuta",()=>{
  const config=readFileSync(new URL("../../cloudflare.config.ts",import.meta.url),"utf8");
  const release=readFileSync(new URL("../../scripts/verify-live-release.mjs",import.meta.url),"utf8");
  const state=readFileSync(new URL("../../scripts/maintenance-release-state.mjs",import.meta.url),"utf8");
  assert.match(config,/mode === "maintenance" \? \{ PIANTEE_RECOVERY_LOCK: bindings\.text\("locked"\) \} : \{\}/);
  assert.match(release,/async function liveVersion\(expectedLocked = false\)/);
  assert.match(state,/if \(expectedLocked === false\) assert\.ok\(!locked, "Recovery attivo: pubblicazione vietata"\)/);
});
