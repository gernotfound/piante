import { fixtureWrite } from "../support/sqlite-fixture-grant.js";
import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./cloudflare-owner-support.js";

test("la ricevuta di pubblicazione appartiene alla transazione anche se un edit successivo precede la risposta",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Mango"});
  const plant=await f.call("POST",base+"specimens",{display_label:"Pianta sintetica",taxon_id:taxon.body.id});
  assert.equal(plant.status,201);
  const id=plant.body.id,path=base+"specimens/"+id+"/publication";
  let interleave=true,interleavings=0;
  const advance=()=>{
    if(!interleave)return;
    interleave=false;
    interleavings++;
    fixtureWrite(f.sql,()=>f.sql.prepare("UPDATE specimens SET version=version+1,display_label=? WHERE id=?").run("Edit successivo",id));
  };
  // Inject a committed concurrent edit at the boundary of the D1 call. The
  // former run()+first() path reads the later version, while batch() already
  // contains the transaction's snapshot.
  const db=f.d1;
  f.env.DB={
    prepare(sql){
      const statement=db.prepare(sql);
      return {bind(...args){
        const bound=statement.bind(...args);
        if(!/^(INSERT INTO|DELETE FROM) public_listings/.test(sql))return bound;
        const run=bound.run.bind(bound);
        bound.run=async()=>{const result=await run();advance();return result;};
        return bound;
      }};
    },
    async batch(statements){const result=await db.batch(statements);advance();return result;}
  };
  const pub=await f.call("PUT",path,{version:1,summary:"Pubblicata"});
  assert.deepEqual(pub,{status:200,body:{id,published:true,version:2}});
  assert.equal(interleavings,1);
  assert.equal(f.sql.prepare("SELECT version FROM specimens WHERE id=?").get(id).version,3);
  assert.equal((await f.call("PUT",path,{version:2,summary:"Obsoleta"})).status,409);
  interleave=true;
  const withdrawn=await f.call("DELETE",path,{version:3});
  assert.deepEqual(withdrawn,{status:200,body:{id,published:false,version:4}});
  assert.equal(interleavings,2);
  assert.equal(f.sql.prepare("SELECT version FROM specimens WHERE id=?").get(id).version,5);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items.length,0);
  assert.equal((await f.call("DELETE",path,{version:5})).status,409);
  assert.equal((await f.call("PUT",base+"specimens/missing/publication",{version:1})).status,404);
  assert.equal((await f.call("DELETE",base+"specimens/missing/publication",{version:1})).status,404);
});


test("il ritiro conserva la cronologia degli aggiornamenti e il 409 non tocca il record",async t=>{
  const f=await fixture(t),base="/api/v1/admin/";
  const taxon=await f.call("POST",base+"taxa",{name:"Mango"});
  const plant=await f.call("POST",base+"specimens",{display_label:"Pianta sintetica",taxon_id:taxon.body.id});
  const id=plant.body.id,old="2020-01-01T00:00:00.000Z";
  const edited="2024-06-01T00:00:00.000Z";
  fixtureWrite(f.sql,()=>{
    f.sql.prepare("INSERT INTO public_listings(specimen_id,summary,published_at,updated_at) VALUES (?,?,?,?)").run(id,"Pubblicata",old,old);
    f.sql.prepare("UPDATE specimens SET updated_at=?,version=version+1 WHERE id=?").run(edited,id);
  });
  const before=f.sql.prepare("SELECT version,updated_at FROM specimens WHERE id=?").get(id);
  assert.equal(before.version,3);
  assert.equal(before.updated_at,edited);
  const withdrawn=await f.call("DELETE",base+"specimens/"+id+"/publication",{version:3});
  assert.equal(withdrawn.status,200);
  assert.deepEqual(withdrawn.body,{id,published:false,version:4});
  const after=f.sql.prepare("SELECT version,updated_at FROM specimens WHERE id=?").get(id);
  assert.equal(after.version,4);
  assert.ok(after.updated_at>edited,"La data di modifica non deve tornare alla vecchia pubblicazione");
  assert.notEqual(after.updated_at,old);
  assert.equal((await f.call("GET","/api/v1/catalog")).body.items.length,0);
  assert.equal((await f.call("DELETE",base+"specimens/"+id+"/publication",{version:4})).status,409);
  assert.deepEqual(f.sql.prepare("SELECT version,updated_at FROM specimens WHERE id=?").get(id),after);
});
