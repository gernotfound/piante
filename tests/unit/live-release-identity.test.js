import test from "node:test";
import assert from "node:assert/strict";
import { awaitPublishedVersion } from "../../scripts/live-release-identity.mjs";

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
