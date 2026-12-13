import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { browser,url,json,registerTestEnvironment } from "./support.js";
import {inspectPhotoBackup} from "../../cloudflare/site/photo-backup-format.js";
import { BACKUP_TABLES,BACKUP_SCHEMA_SHA256,BACKUP_SCHEMA_VERSION } from "../../cloudflare/worker/backup-contract.js";
registerTestEnvironment();

function file(){
  const time="2026-12-11T10:00:00.000Z";
  const payload=JSON.stringify({schemaVersion:BACKUP_SCHEMA_VERSION,schemaSha256:BACKUP_SCHEMA_SHA256,
    startedAt:time,capturedAt:time,sessionsIncluded:false,
    tables:BACKUP_TABLES.map(t=>({name:t.name,count:0,rows:[]}))});
  return {format:"piantee-logical-backup-v1",payload,sha256:createHash("sha256").update(payload).digest("hex")};
}
function start(mode="good"){
  return {botanical:mode==="bad"?{...file(),sha256:"0".repeat(64)}:file(),
    revision:0,bytesUsed:0,photoCount:0,photoSchemaSha256:"a".repeat(64)};
}
test("backup browser mobile 320px: download verificato, rifiuto hash errato e file troppo grande",async()=>{
  const page=await browser.newPage({viewport:{width:320,height:690},acceptDownloads:true});
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  let mode="good",requests=0,downloads=0;
  page.on("download",()=>downloads++);
  try{
    await page.route("**/api/v1/admin/session",r=>r.fulfill(json({authenticated:true})));
    await page.route("**/api/v1/admin/specimens?*",r=>r.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/photo-backup/start",r=>{
      requests++;
      assert.equal(r.request().method(),"POST");
      assert.equal(r.request().headers().origin,url);
      return r.fulfill(mode==="large"?json({error:{code:"backup_too_large"}},413):
        json(start(mode)));
    });
    await page.route("**/api/v1/admin/photo-backup/page",r=>r.fulfill(json({revision:0,bytesUsed:0,items:[],nextCursor:null})));
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Panoramica",exact:true}).click();
    await page.locator("#dashboard-settings > summary").click();
    const button=page.getByRole("button",{name:"Scarica backup",exact:true});
    await button.waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    const [download]=await Promise.all([page.waitForEvent("download"),button.click()]);
    assert.match(download.suggestedFilename(),/^piantee-backup-.*\.piantee$/);
    const restored=await inspectPhotoBackup(new Blob([await readFile(await download.path())]));
    assert.deepEqual(restored.manifest.start,start());
    assert.deepEqual(restored.manifest.photos,[]);
    await page.getByText(/Backup preparato e impronta verificata/).waitFor();
    assert.equal(await button.isEnabled(),true);
    mode="bad";await button.click();
    await page.getByText(/Impossibile preparare un backup verificato/).waitFor();
    assert.equal(await page.getByRole("link",{name:"Salva il file"}).isVisible(),false);
    mode="large";await button.click();
    await page.getByText(/Il database supera il limite/).waitFor();
    assert.equal(requests,3);
    assert.equal(downloads,1);
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
});
test("backup browser: risposta tardiva dopo logout o revoca non scarica dati",async()=>{
  const page=await browser.newPage({acceptDownloads:true});
  let active=true,release,started;
  const waiting=new Promise(resolve=>started=resolve),hold=new Promise(resolve=>release=resolve);
  let downloads=0;
  page.on("download",()=>downloads++);
  try{
    await page.route("**/api/v1/admin/session",r=>r.fulfill(active?json({authenticated:true}):json({error:{code:"forbidden"}},403)));
    await page.route("**/api/v1/admin/specimens?*",r=>r.fulfill(json({items:[],nextCursor:null})));
    await page.route("**/api/v1/admin/photo-backup/start",async r=>{started();await hold;await r.fulfill(json(start()));});
    // A logout attempt can fail, yet it must invalidate the pending download.
    await page.route("**/api/auth/logout",r=>{active=false;return r.fulfill(json({error:{code:"service_unavailable"}},503));});
    await page.goto(url+"/admin.html");
    await page.getByRole("button",{name:"Panoramica",exact:true}).click();
    await page.locator("#dashboard-settings > summary").click();
    await page.getByRole("button",{name:"Scarica backup",exact:true}).click();
    await waiting;
    page.once("dialog",dialog=>dialog.accept());
    await page.getByRole("button",{name:"Esci",exact:true}).click();
    await page.getByText("Sessione Piantee terminata; uscita dal servizio di accesso non confermata.").waitFor();
    release();
    await page.waitForResponse(r=>r.url().endsWith("/api/v1/admin/photo-backup/start"));
    assert.equal(downloads,0);
    assert.equal(await page.locator("#save-backup").getAttribute("href"),null);
  }finally{release();await page.close();}
});
