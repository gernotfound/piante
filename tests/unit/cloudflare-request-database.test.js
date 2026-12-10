import test from "node:test";
import assert from "node:assert/strict";
import { MAX_D1_REQUEST_AGE_MS, requestEnvironment } from "../../cloudflare/worker/request-database.js";

test("D1: il binding è lazy; prepare, bind, all, first, run e batch conservano il contratto",async()=>{
  let touches=0, calls=[],clock=100;
  const statement={
    bind(...args){calls.push(["bind",args]);return this;},
    async first(...args){calls.push(["first",args]);return {id:"x"};},
    async all(){calls.push(["all"]);return {success:true,results:[]};},
    async run(){calls.push(["run"]);return {success:true,meta:{changes:1}};}
  };
  const db={
    prepare(sql){assert.equal(this,db);calls.push(["prepare",sql]);return statement;},
    async batch(values){assert.equal(this,db);assert.deepEqual(values,[statement,statement]);calls.push(["batch"]);return [{success:true},{success:true}];}
  };
  const env=requestEnvironment({get DB(){touches++;return db;},KINDE_ISSUER:"synthetic"},()=>clock);
  assert.equal(env.KINDE_ISSUER,"synthetic");assert.equal(touches,0);
  const a=env.DB.prepare("SELECT ?").bind("value"),b=env.DB.prepare("UPDATE fixture");
  assert.deepEqual(await a.first("id"),{id:"x"});
  assert.deepEqual(await a.all(),{success:true,results:[]});
  assert.equal((await b.run()).meta.changes,1);
  assert.equal((await env.DB.batch([a,b])).length,2);
  assert.equal(touches,1);
  assert.deepEqual(calls.map(x=>x[0]),["prepare","bind","prepare","first","all","run","batch"]);
  await assert.rejects(env.DB.batch([statement]),/unexpected_d1_statement/);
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
