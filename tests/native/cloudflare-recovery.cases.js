import test from "node:test";
import assert from "node:assert/strict";
import { setup, get, ownerSessionCookie } from "./support.js";

test("workerd + D1: ripristinare il registro può riattivare un cookie revocato; azzerarlo prima della riapertura", async t => {
  const {worker,db}=await setup(t,{owner:true});
  const old=await ownerSessionCookie(db);
  const check=Cookie=>get(worker,"/api/v1/admin/session",{headers:{Cookie}});
  const snapshot=(await db.prepare("SELECT session_hash,expires_at FROM owner_sessions").all()).results;
  assert.equal(snapshot.length,1);
  assert.equal((await check(old)).status,200);
  const logout=await get(worker,"/api/auth/logout",{method:"POST",headers:{Cookie:old,Origin:"https://piantee.example.test"}});
  assert.equal(logout.status,200);
  assert.equal((await check(old)).status,403);
  // Only in this isolated rehearsal: simulate the restored session table.
  await db.prepare("INSERT INTO owner_sessions(session_hash,expires_at) VALUES (?,?)")
    .bind(snapshot[0].session_hash,snapshot[0].expires_at).run();
  assert.equal((await check(old)).status,200,"Il restore senza barriera è pericoloso");
  await db.prepare("DELETE FROM owner_sessions").run();
  assert.equal((await check(old)).status,403);
  const fresh=await ownerSessionCookie(db);
  assert.equal((await check(fresh)).status,200);
  assert.equal((await check(old)).status,403);
});
