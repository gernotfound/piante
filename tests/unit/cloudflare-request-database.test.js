import test from "node:test";
import assert from "node:assert/strict";
import { MAX_D1_REQUEST_AGE_MS, requestEnvironment } from "../../cloudflare/worker/request-database.js";

test("D1: binding lazy, letture senza grant, scritture atomiche con scadenza fissa e ricevute originali",async()=>{
  let touches=0, batches=[],clock=100,wall=1_800_000_000_000;
  function statement(sql,args=[]){
    return {sql,args,
      bind(...values){return statement(sql,values);},
      async first(column){return column==="id"?"x":{id:"x"};},
      async all(){return {success:true,results:[]};},
      async run(){throw Error("write must use batch");}
    };
  }
  const db={
    prepare(sql){assert.equal(this,db);return statement(sql);},
    async batch(values){
      assert.equal(this,db);
      batches.push(values.map(({sql,args})=>[sql,args]));
      return values.map((value,index)=>({success:true,meta:{changes:1},results:[{index}]}));
    }
  };
  const env=requestEnvironment({get DB(){touches++;return db;},KINDE_ISSUER:"synthetic"},()=>clock,()=>wall);
  assert.equal(env.KINDE_ISSUER,"synthetic");assert.equal(touches,0);
  const a=env.DB.prepare("SELECT ?").bind("value"),b=env.DB.prepare("UPDATE fixture");
  assert.equal(await a.first("id"),"x");
  assert.deepEqual(await a.all(),{success:true,results:[]});
  assert.equal(batches.length,0);
  const deadline=Math.floor((wall+MAX_D1_REQUEST_AGE_MS)/1000);
  const read=await env.DB.readBatch([a]);
  assert.deepEqual(read[0].results,[{index:0}]);
  wall+=60_000;
  assert.deepEqual((await b.run()).results,[{index:1}]);
  assert.deepEqual((await env.DB.batch([a,b])).map(r=>r.results),[[{index:1}],[{index:2}]]);
  assert.equal(touches,1);
  const grant=["INSERT INTO recovery_write_grant(id,expires_at) VALUES (1,?)",[deadline]];
  const clear=["DELETE FROM recovery_write_grant WHERE id=1",[]];
  assert.deepEqual(batches,[[["SELECT ?",["value"]]],[grant,["UPDATE fixture",[]],clear],
    [grant,["SELECT ?",["value"]],["UPDATE fixture",[]],clear]]);
  await assert.rejects(env.DB.batch([statement("SELECT 1")]),/unexpected_d1_statement/);
});

test("D1: un risultato di grant mancante o non confermato non produce ricevute di successo",async()=>{
  const statement={bind(){return this;}};
  for(const results of [null,[{success:true}],[{success:true,meta:{changes:0}},{success:true},{success:true,meta:{changes:1}}]]){
    const env=requestEnvironment({DB:{prepare(){return statement;},async batch(){return results;}}});
    await assert.rejects(env.DB.prepare("UPDATE fixture").run(),/d1_write_grant_unconfirmed/);
  }
});

test("D1: una richiesta vecchia non avvia query dopo il limite, neppure con statement già preparati",async()=>{
  let clock=500,executions=0;
  const statement={bind(){return this;},async first(){executions++;return null;},
    async all(){executions++;},async run(){executions++;}};
  const db={prepare(){return statement;},async batch(){executions++;}};
  const env=requestEnvironment({DB:db},()=>clock);
  const prepared=env.DB.prepare("SELECT ?").bind("x");
  await prepared.first();assert.equal(executions,1);
  clock+=MAX_D1_REQUEST_AGE_MS;
  await assert.rejects(prepared.first(),/d1_request_expired/);
  await assert.rejects(prepared.all(),/d1_request_expired/);
  await assert.rejects(prepared.run(),/d1_request_expired/);
  await assert.rejects(env.DB.batch([prepared]),/d1_request_expired/);
  await assert.rejects(env.DB.readBatch([prepared]),/d1_request_expired/);
  assert.throws(()=>env.DB.prepare("DELETE FROM fixture"),/d1_request_expired/);
  assert.equal(executions,1);
  // A new HTTP request gets its own deadline; the old facade stays closed.
  await requestEnvironment({DB:db},()=>clock).DB.prepare("SELECT 1").first();
  assert.equal(executions,2);
});

test("D1: un orologio non valido o che torna indietro non riapre una richiesta",async()=>{
  let clock=100;
  const db={prepare(){return {async first(){return null;}};}};
  const env=requestEnvironment({DB:db},()=>clock);
  const prepared=env.DB.prepare("SELECT 1");
  clock=99;
  await assert.rejects(prepared.first(),/d1_request_expired/);
  clock=NaN;
  await assert.rejects(prepared.first(),/d1_request_expired/);
});
