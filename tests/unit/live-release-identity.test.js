import test from "node:test";
import assert from "node:assert/strict";
import { awaitPublishedVersion,verifyPublishedSmoke } from "../../scripts/live-release-identity.mjs";

const SHA = "6698108fce4896dd621749f58dfce2abac51c541";

test("postdeploy: il read-back Cloudflare precedente viene ritentato senza falsi allarmi", async () => {
  const old = { id: "precedente", annotations: { "workers/message": "Piantee main " + "f".repeat(40) } };
  const expected = { id: "corrente", annotations: { "workers/message": "Piantee main " + SHA } };
  const versions = [old, old, expected];
  let calls = 0;
  const delays = [];
  const observed = await awaitPublishedVersion(async () => versions[calls++], SHA,
    async ms => { delays.push(ms); });
  assert.equal(observed, expected);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [5000, 5000]);
});

test("postdeploy: la versione errata dopo il limite rimane un errore", async () => {
  let calls = 0;
  const delays = [];
  await assert.rejects(awaitPublishedVersion(async () => {
    calls++;
    return { annotations: { "workers/message": "Piantee main " + "f".repeat(40) } };
  }, SHA, async ms => { delays.push(ms); }), /Versione live non riconducibile allo SHA verificato/);
  assert.equal(calls, 4);
  assert.deepEqual(delays, [5000, 5000, 5000]);
});

test("postdeploy: accetta lo SHA esatto nell'annotazione e non prefissi ambigui", async () => {
  const current = { annotations: { "workers/commit_sha": SHA } };
  const observed = await awaitPublishedVersion(async () => current, SHA, async () => {
    assert.fail("Non deve ritentare una versione corretta");
  });
  assert.equal(observed, current);
  await assert.rejects(awaitPublishedVersion(async () => ({
    annotations: { "workers/commit_sha": SHA.slice(0, 39),
      "workers/message": "Piantee main " + SHA.slice(0, 39) + "f" }
  }), SHA, async () => {}), /Versione live non riconducibile/);
});

test("postdeploy: un errore di validazione del provider non viene mascherato da retry", async () => {
  let calls = 0;
  await assert.rejects(awaitPublishedVersion(async () => {
    calls++;
    throw new Error("Binding D1 non coerente");
  }, SHA, async () => assert.fail("Non ritentare binding errati")), /Binding D1 non coerente/);
  assert.equal(calls, 1);
});

test("smoke: retry limitato su propagazione, stessa versione verificata prima e dopo",async()=>{
  const current={id:"current",annotations:{"workers/message":"Piantee main "+SHA}};
  let reads=0,probes=0;const delays=[];
  await verifyPublishedSmoke(async()=>{reads++;return current;},current.id,SHA,async()=>{
    if(++probes<3)throw Error("Asset live diverso");
  },async ms=>delays.push(ms));
  assert.equal(probes,3);assert.equal(reads,4);assert.deepEqual(delays,[5000,10000]);
});
test("smoke: digest persistentemente diverso resta un fallimento",async()=>{
  const current={id:"current",annotations:{"workers/commit_sha":SHA}};
  let probes=0;const delays=[];
  await assert.rejects(verifyPublishedSmoke(async()=>current,current.id,SHA,async()=>{
    probes++;throw Error("Asset live diverso");
  },async ms=>delays.push(ms)),/Asset live diverso/);
  assert.equal(probes,5);assert.deepEqual(delays,[5000,10000,15000,30000]);
});
test("smoke: cambio versione o binding durante la verifica non è un retry di propagazione",async()=>{
  const current={id:"current",annotations:{"workers/commit_sha":SHA}};
  let reads=0;
  await assert.rejects(verifyPublishedSmoke(async()=>++reads===1?current:{...current,id:"other"},
    current.id,SHA,async()=>{},async()=>assert.fail("Non ritentare un cambio versione")),/Versione live cambiata/);
  await assert.rejects(verifyPublishedSmoke(async()=>{throw Error("Binding D1 non coerente");},
    current.id,SHA,async()=>assert.fail("Non effettuare smoke senza binding"),async()=>assert.fail("Non ritentare binding")),/Binding D1 non coerente/);
});


test("postdeploy: manual publish of the same SHA must observe a new version, not the preceding one",async()=>{
  const prior={id:"old",annotations:{"workers/message":"Piantee main "+SHA}};
  const next={id:"new",annotations:prior.annotations};
  let n=0;
  assert.equal(await awaitPublishedVersion(async()=>++n===1?prior:next,SHA,async()=>{},"old"),next);
  assert.equal(n,2);
  await assert.rejects(awaitPublishedVersion(async()=>prior,SHA,async()=>{},"old"),/Versione live non riconducibile/);
  assert.equal(await awaitPublishedVersion(async()=>prior,SHA,async()=>{}),prior);
});
