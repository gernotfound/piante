import { fixtureWrite } from "../support/sqlite-fixture-grant.js";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../../cloudflare/worker/index.js";

const v1=readFileSync(new URL("../../cloudflare/migrations/0001_initial.sql",import.meta.url),"utf8");
const v2=readFileSync(new URL("../../cloudflare/migrations/0002_publication_version.sql",import.meta.url),"utf8");
export const ORIGIN="https://piantee.example.test";
export const OWNER="kp_owner_test_12345678";
export function database(){
  const sql=new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys=ON;");
  sql.exec([v1,v2,readFileSync(new URL("../../cloudflare/migrations/0003_specimen_measurements.sql",import.meta.url),"utf8"),readFileSync(new URL("../../cloudflare/migrations/0004_cultivation_places.sql",import.meta.url),"utf8"),readFileSync(new URL("../../cloudflare/migrations/0005_cultivation_events.sql",import.meta.url),"utf8"),readFileSync(new URL("../../cloudflare/migrations/0006_specimen_inventory_state.sql",import.meta.url),"utf8"),readFileSync(new URL("../../cloudflare/migrations/0007_cultivation_batches.sql",import.meta.url),"utf8"),readFileSync(new URL("../../cloudflare/migrations/0008_public_botanical_profiles.sql",import.meta.url),"utf8"),readFileSync(new URL("../../cloudflare/migrations/0009_owner_sessions.sql",import.meta.url),"utf8"),readFileSync(new URL("../../cloudflare/migrations/0010_recovery_write_fence.sql",import.meta.url),"utf8")].join("\n"));
  const executors=new WeakMap();
  const d1={
    prepare(text){
      const stm=sql.prepare(text);
      return {
        bind(...args){
          const execute=()=>{
            if(stm.columns().length)return {success:true,results:stm.all(...args),meta:{changes:0}};
            const info=stm.run(...args);
            return {success:true,results:[],meta:{changes:info.changes}};
          };
          const bound={
            async first(){return stm.get(...args)??null;},
            async all(){return {success:true,results:stm.all(...args)};},
            async run(){return execute();}
          };
          executors.set(bound,execute);
          return bound;
        }
      };
    },
    async batch(statements){
      sql.exec("BEGIN");
      try{
        // D1 executes all prepared statements without an intervening JS await.
        const result=statements.map(stm=>executors.get(stm)());
        sql.exec("COMMIT");
        return result;
      }catch(e){sql.exec("ROLLBACK");throw e;}
    }
  };
  return {sql,d1,close(){sql.close();}};
}
export async function fixture(t){
  const db=database();
  t.after(()=>db.close());
  const env={DB:db.d1,KINDE_ISSUER:"https://piantee-unique.kinde.com",
    KINDE_SITE_ORIGIN:ORIGIN,KINDE_CLIENT_ID:"piantee-unique-app",
    KINDE_CLIENT_SECRET:"synthetic-only-secret",KINDE_OWNER_SUB:OWNER,
    KINDE_SESSION_KEY:Buffer.alloc(32,7).toString("base64url")};
  const now=Math.floor(Date.now()/1000);
  const id=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const expires=now+600;
  const hash=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(id))).toString("hex");
  fixtureWrite(db.sql,()=>db.sql.prepare("INSERT INTO owner_sessions(session_hash,expires_at) VALUES (?,?)").run(hash,expires));
  const payload=Buffer.from(JSON.stringify({purpose:"session",sub:OWNER,iat:now-2,exp:expires,id})).toString("base64url");
  const key=await crypto.subtle.importKey("raw",Buffer.alloc(32,7),
    {name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const mac=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(payload));
  const cookie="__Host-piantee_session="+payload+"."+Buffer.from(mac).toString("base64url");
  async function call(method,path,data,extra={},validSession=true){
    const headers={Origin:ORIGIN,"Content-Type":"application/json",
      ...(validSession?{Cookie:cookie}:{}),...extra};
    const res=await worker.fetch(new Request(ORIGIN+path,{method,headers,
      ...(data===undefined?{}:{body:JSON.stringify(data)})}),env);
    return {status:res.status,body:await res.json()};
  }
  return {...db,call,cookie,env};
}
