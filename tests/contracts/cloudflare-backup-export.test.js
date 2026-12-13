import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, readdir, writeFile, symlink, unlink, link, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { DATABASE_ID,requestExport,saveBackup } from "../../scripts/export-d1-backup.mjs";
import { restoreLocal } from "../../scripts/restore-d1-backup.mjs";
import { expectedRecoverySchema } from "../../scripts/verify-d1-recovery.mjs";

const bookmark="00000001-00000000-00000001-0123456789abcdef0123456789abcdef";
const filename=DATABASE_ID+"-"+bookmark+".sql";
const url="https://0123456789abcdef0123456789abcdef.eu.r2.cloudflarestorage.com/test/"+filename+"?X-Amz-Signature=fake";
const opts={accountId:"a".repeat(32),token:"synthetic",pause:async()=>{}};
const json=result=>Response.json({success:true,result});
const result=status=>({success:true,type:"export",at_bookmark:bookmark,status,
  ...(status==="complete"?{result:{filename,signed_url:url}}:{})});

test("export: polling sul medesimo bookmark e download senza token, nessuna sovrascrittura",async t=>{
  const folder=await mkdtemp(join(tmpdir(),"piantee-export-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  // Synthetic SQL export with a committed version and publication. Install
  // triggers after rows so replaying a snapshot cannot increment its version.
  const db=expectedRecoverySchema();
  let dump;
  try{
    const objects=db.prepare("SELECT type,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'trigger' THEN 2 ELSE 3 END,name").all();
    const data=[
      "INSERT INTO specimen_photo_budget(id,bytes_used,photo_count,revision) VALUES (1,0,0,0);",
      "INSERT INTO taxa(id,kind,name,name_key,created_at,updated_at) VALUES ('t','species','Avocado','avocado','2026-12-01','2026-12-01');",
      "INSERT INTO specimen_code_reservations VALUES ('ABC234','p','2026-12-01');",
      "INSERT INTO specimens(id,taxon_id,code,created_at,updated_at,version) VALUES ('p','t','ABC234','2026-12-01','2026-12-01',5);",
      "INSERT INTO public_listings(specimen_id,summary,published_at,updated_at) VALUES ('p','Pubblica','2026-12-01','2026-12-01');"
    ];
    dump=["PRAGMA defer_foreign_keys=TRUE;",...objects.filter(x=>x.type==="table").map(x=>x.sql+";"),
      ...data,...objects.filter(x=>x.type!=="table").map(x=>x.sql+";")].join("\n");
  }finally{db.close();}
  let calls=0;
  const fetcher=async(input,init)=>{
    calls++;
    assert.equal(init.redirect,"error");
    if(calls===1){
      assert.equal(String(input),"https://api.cloudflare.com/client/v4/accounts/"+opts.accountId+"/d1/database/"+DATABASE_ID+"/export");
      assert.deepEqual(JSON.parse(init.body),{output_format:"polling",dump_options:{compatibility:"d1",no_data:false,no_schema:false}});
      assert.equal(init.headers.Authorization,"Bearer synthetic");
      return json(result("active"));
    }
    if(calls===2){
      assert.deepEqual(JSON.parse(init.body),{output_format:"polling",current_bookmark:bookmark});
      return json(result("complete"));
    }
    assert.equal(calls,3);
    assert.equal(String(input),url);
    assert.equal(init.headers,undefined);
    return new Response(dump,{headers:{"Content-Type":"application/octet-stream","Content-Length":String(Buffer.byteLength(dump))}});
  };
  const saved=await saveBackup(folder,{...opts,fetcher});
  assert.equal(calls,3);
  assert.equal(await readFile(join(saved.folder,"backup.sql"),"utf8"),dump);
  assert.equal(saved.manifest.sha256,createHash("sha256").update(dump).digest("hex"));
  assert.ok(!JSON.stringify(saved.manifest).includes("Signature"));
  assert.match(saved.manifest.migrationSetSha256,/^[a-f0-9]{64}$/);
  assert.ok(Date.parse(saved.manifest.capturedAt)>=Date.parse(saved.manifest.startedAt));
  const restored=await restoreLocal(saved.folder);
  const proof=restored.evidence;
  assert.equal(proof.format,"piantee-d1-import-evidence-v1");
  assert.equal(proof.backupSha256,saved.manifest.sha256);
  assert.equal(proof.byteLength,saved.manifest.byteLength);
  assert.match(proof.schemaSha256,/^[a-f0-9]{64}$/);
  assert.equal(proof.schemaObjects,139);
  assert.equal(proof.tables,21);
  assert.deepEqual({...proof.counts},{specimens:1,reserved_codes:1,published:1,sessions:0});
  assert.equal(proof.integrity,"ok");
  assert.equal(proof.foreignKeys,"ok");
  assert.equal(proof.reconciliation,"not_verified");
  assert.equal(proof.liveRestore,"not_performed");
  assert.ok(Number.isInteger(proof.importVerificationMs)&&proof.importVerificationMs>=0);
  assert.doesNotMatch(JSON.stringify(proof),/ABC234|Avocado|Pubblica|piantee-export-|Signature|synthetic/);
  const candidate=new DatabaseSync(restored.path,{readOnly:true});
  try {
    assert.equal(candidate.prepare("SELECT version FROM specimens WHERE id='p'").get().version,5);
    assert.equal(candidate.prepare("SELECT count(*) AS n FROM public_catalog").get().n,1);
  }finally{candidate.close();}
  await assert.rejects(restoreLocal(saved.folder),/EEXIST/);
  await writeFile(join(saved.folder,"manifest.json"),JSON.stringify({...saved.manifest,migrationSetSha256:"0".repeat(64)}));
  await assert.rejects(restoreLocal(saved.folder),/Migration set diverso/);
  await writeFile(join(saved.folder,"manifest.json"),JSON.stringify({...saved.manifest,bookmark:""}));
  await assert.rejects(restoreLocal(saved.folder),/Manifest non valido/);
  await writeFile(join(saved.folder,"manifest.json"),JSON.stringify({...saved.manifest,capturedAt:"2020-01-01T00:00:00.000Z"}));
  await assert.rejects(restoreLocal(saved.folder),/Manifest non valido/);
  await writeFile(join(saved.folder,"manifest.json"),JSON.stringify(saved.manifest));
  await writeFile(join(saved.folder,"backup.sql"),dump+"\n");
  await assert.rejects(restoreLocal(saved.folder),/Dump alterato/);
});

test("export: errore, cambio bookmark e URL non affidabile non vengono accettati",async()=>{
  await assert.rejects(requestExport({...opts,fetcher:async()=>json(result("error"))}),/Export non riuscito/);
  let count=0;
  await assert.rejects(requestExport({...opts,fetcher:async()=>json(++count===1?result("active"):
    {...result("complete"),at_bookmark:"different"})}),/Export non confermato/);
  await assert.rejects(requestExport({...opts,fetcher:async()=>json({...result("complete"),
    result:{filename,signed_url:"https://example.test/"+filename+"?X-Amz-Signature=fake"}})}),/Destinazione download inattesa/);
});

test("export: download incompleto rimuove solo la copia parziale e non conserva URL",async t=>{
  const folder=await mkdtemp(join(tmpdir(),"piantee-export-failed-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await writeFile(join(folder,"existing"),"intatto");
  await assert.rejects(saveBackup(folder,{...opts,fetcher:async(input)=>String(input)===url?
    new Response("short",{headers:{"Content-Length":"100"}}):json(result("complete"))}),/Download incompleto/);
  assert.deepEqual(await readdir(folder),["existing"]);
  assert.equal(await readFile(join(folder,"existing"),"utf8"),"intatto");
});

test("export: rifiuta HTTP 206 anche se il contenuto sembra valido",async t=>{
  const folder=await mkdtemp(join(tmpdir(),"piantee-export-partial-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  await assert.rejects(saveBackup(folder,{...opts,fetcher:async(input)=>String(input)===url?
    new Response("CREATE TABLE fixture(id TEXT);",{status:206,headers:{"Content-Range":"bytes 0-29/100"}}):
    json(result("complete"))}),/Download non riuscito o parziale/);
  assert.deepEqual(await readdir(folder),[]);
});

test("import: rifiuta link e SQL che tenta di accedere a un altro database",async t=>{
  const folder=await mkdtemp(join(tmpdir(),"piantee-import-boundary-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const external=join(folder,"external.sqlite");
  const sql="ATTACH DATABASE '"+external.replaceAll("'","''")+"' AS external;";
  const saved=await saveBackup(folder,{...opts,fetcher:async(input)=>String(input)===url?
    new Response(sql):json(result("complete"))});
  await assert.rejects(restoreLocal(saved.folder),/authoriz|not authorized/i);
  assert.ok(!(await readdir(folder)).includes("external.sqlite"));
  assert.ok(!(await readdir(saved.folder)).includes("restored.sqlite"));
  const dump=join(saved.folder,"backup.sql"), other=join(folder,"other.sql");
  await writeFile(other,sql);
  await unlink(dump);
  await link(other,dump);
  await assert.rejects(restoreLocal(saved.folder),/File backup non regolare/);
  await unlink(dump);
  try { await symlink(other,dump,"file"); }
  catch(error) {
    if(process.platform==="win32" && error.code==="EPERM") return;
    throw error;
  }
  await assert.rejects(restoreLocal(saved.folder),/ELOOP|File backup non regolare/);
});


test("import: rifiuta schema temporaneo e non lascia un risultato incompleto",async t=>{
  const root=await mkdtemp(join(tmpdir(),"piantee-import-temp-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const saved=await saveBackup(root,{...opts,fetcher:async(input)=>String(input)===url?
    new Response("CREATE TEMP TABLE specimens(id TEXT);"):json(result("complete"))});
  await assert.rejects(restoreLocal(saved.folder),/authoriz|not authorized/i);
  assert.deepEqual((await readdir(saved.folder)).sort(),["backup.sql","manifest.json"]);
});

test("export: rifiuta una directory condivisa prima di chiamare Cloudflare",async t=>{
  if(process.platform==="win32")return t.skip("POSIX mode; Windows ACL is an operational prerequisite");
  const root=await mkdtemp(join(tmpdir(),"piantee-export-shared-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await chmod(root,0o755);
  await assert.rejects(saveBackup(root,{...opts,fetcher:async()=>assert.fail("Non contattare Cloudflare")}),/Directory non riservata/);
});
