import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./cloudflare-kinde-support.js";

test("Kinde: callback distingue le fasi del rifiuto senza registrare dati OAuth", async t => {
  const f = await fixture(t);
  const messages = [];
  t.mock.method(console, "warn", message => messages.push(message));

  assert.equal((await f.finish(await f.start(), "wrong-state")).status, 403);
  f.setBadToken(true);
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setBadToken(false);
  f.setClaims({ sub: "kp_unexpected_owner" });
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setClaims({ nonce: "unexpected" });
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setClaims({ aud: "unrelated" });
  assert.equal((await f.finish(await f.start())).status, 403);
  f.setClaims({});
  f.setBadJwks(true);
  assert.equal((await f.finish(await f.start())).status, 403);

  assert.deepEqual(messages.map(message => JSON.parse(message)), [
    "state_mismatch", "token_exchange_http", "owner_subject", "nonce", "audience", "jwks_http"
  ].map(reason => ({ event: "piantee_kinde_callback_rejected", reason })));
  // The fixed-schema logs contain no state, code, nonce, subject, token or cookies.
  for (const message of messages) {
    assert.deepEqual(Object.keys(JSON.parse(message)).sort(), ["event", "reason"]);
  }
});

test("Kinde: JWKS non segue redirect; errori di rete, parsing e import falliscono chiusi", async t => {
  const f = await fixture(t);
  const messages = [];
  t.mock.method(console, "warn", message => messages.push(JSON.parse(message)));
  const realImport = crypto.subtle.importKey;
  t.mock.method(crypto.subtle, "importKey", (format, material, ...args) => {
    if (format === "jwk" && material.n === "!!!") throw Error("synthetic key import failure");
    return realImport.call(crypto.subtle, format, material, ...args);
  });
  for (const [fault, reason] of [
    ["fetch", "jwks_fetch_exception"], ["response", "jwks_response_invalid"],
    ["redirect", "jwks_redirect"], ["body", "jwks_body_exception"],
    ["json", "jwks_json_invalid"], ["format", "jwks_format"],
    ["null_key", "jwks_key"], ["import", "jwks_key_import_exception"]
  ]) {
    f.setJwksFault(fault);
    const response = await f.finish(await f.start());
    assert.equal(response.status, 403, fault);
    assert.deepEqual(await response.json(), { error: { code: "authentication_failed" } });
    assert.equal(response.headers.getSetCookie().some(c =>
      c.startsWith("__Host-piantee_session=")), false);
    assert.ok(response.headers.getSetCookie().some(c =>
      c.startsWith("__Host-piantee_flow=;")));
    assert.equal(messages.at(-1)?.reason, reason);
  }
  f.setJwksFault(null);
  assert.equal((await f.finish(await f.start())).status, 303);
  assert.deepEqual(messages.map(({ event, reason }) => ({ event, reason })), [
    "jwks_fetch_exception", "jwks_response_invalid", "jwks_redirect", "jwks_body_exception",
    "jwks_json_invalid", "jwks_format", "jwks_key", "jwks_key_import_exception"
  ].map(reason => ({ event: "piantee_kinde_callback_rejected", reason })));
  for (const message of messages) assert.deepEqual(Object.keys(message).sort(), ["event", "reason"]);
});

test("Kinde: eccezioni di rete, lettura, JSON e sessione hanno diagnostica distinta e falliscono chiuse", async t => {
  const f = await fixture(t);
  const messages = [];
  t.mock.method(console, "warn", message => messages.push(JSON.parse(message)));
  for (const [fault, reason] of [
    ["fetch", "token_fetch_exception"], ["response", "token_response_invalid"],
    ["body", "token_body_exception"], ["json", "token_json_invalid"],
    ["redirect", "token_exchange_redirect"], ["signature", "id_token_signature"]
  ]) {
    f.setTokenFault(fault);
    const response = await f.finish(await f.start());
    assert.equal(response.status, 403);
    assert.ok(response.headers.getSetCookie().some(v => v.startsWith("__Host-piantee_flow=;")));
    assert.equal(response.headers.getSetCookie().some(v => v.startsWith("__Host-piantee_session=")), false);
  }

  f.setTokenFault(null);
  const pending = await f.start();
  const realSign = crypto.subtle.sign;
  t.mock.method(crypto.subtle, "sign", (algorithm, ...args) => {
    if (algorithm === "HMAC" || algorithm?.name === "HMAC") {
      throw Error("synthetic session signing failure");
    }
    return realSign.call(crypto.subtle, algorithm, ...args);
  });
  assert.equal((await f.finish(pending)).status, 403);
  assert.deepEqual(messages, [
    "token_fetch_exception", "token_response_invalid", "token_body_exception",
    "token_json_invalid", "token_exchange_redirect", "id_token_signature", "session_create_exception"
  ].map(reason => ({ event: "piantee_kinde_callback_rejected", reason })));
});

test("Kinde: risposte eccessive annullano lo stream senza creare sessione; nuovo login recuperabile", async t => {
  const f = await fixture(t);
  const logs = [];
  t.mock.method(console, "warn", message => logs.push(JSON.parse(message)));
  f.setTokenFault("oversized");
  const token = await f.finish(await f.start());
  assert.equal(token.status, 403);
  assert.ok(!token.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  assert.equal(f.cancelled(), 1);
  assert.deepEqual(f.count(), { tokenRequests: 1, jwksRequests: 0 });
  f.setTokenFault(null);
  f.setJwksFault("oversized");
  const jwks = await f.finish(await f.start());
  assert.equal(jwks.status, 403);
  assert.ok(!jwks.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  assert.equal(f.cancelled(), 2);
  assert.deepEqual(logs.map(x => x.reason), ["token_response_format", "jwks_format"]);
  f.setJwksFault(null);
  assert.equal((await f.finish(await f.start())).status, 303);
});

test("Kinde: il timeout del provider non viene ritentato e non crea una sessione", async t => {
  const f = await fixture(t);
  const logs = [];
  t.mock.method(console, "warn", message => logs.push(JSON.parse(message)));
  let call = 0, abortAt = 1;
  t.mock.method(AbortSignal, "timeout", ms => {
    assert.equal(ms, 10000);
    call++;
    return call === abortAt ? AbortSignal.abort(new DOMException("Timeout", "TimeoutError")) :
      new AbortController().signal;
  });
  const token = await f.finish(await f.start());
  assert.equal(token.status, 403);
  assert.ok(!token.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  assert.deepEqual(f.count(), { tokenRequests: 1, jwksRequests: 0 });
  abortAt = 3;
  const jwks = await f.finish(await f.start());
  assert.equal(jwks.status, 403);
  assert.ok(!jwks.headers.getSetCookie().some(c => c.startsWith("__Host-piantee_session=")));
  assert.deepEqual(f.count(), { tokenRequests: 2, jwksRequests: 1 });
  assert.deepEqual(logs.map(x => x.reason), ["token_fetch_exception", "jwks_fetch_exception"]);
  abortAt = -1;
  assert.equal((await f.finish(await f.start())).status, 303);
});


