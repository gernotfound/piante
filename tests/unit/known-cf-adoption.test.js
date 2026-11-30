import test from "node:test";
import assert from "node:assert/strict";
import { isKnownApiUploadedPianteeVersion } from "../../scripts/known-cf-adoption.mjs";

const legacy = Object.freeze({
  id: "de0b302e-6168-44d5-9eee-cf97640edadc",
  annotations: {
    "workers/commit_sha": "f9eddd1a5d9b9c6b5ed6b02c3d3ea6a6232c5837",
    "workers/message": "Piantee Kinde JWKS redirect compatibility fix (#69)",
    "workers/triggered_by": "version_upload"
  }
});

test("la versione API storica esatta consente solo l'adozione iniziale", () => {
  assert.equal(isKnownApiUploadedPianteeVersion(legacy), true);
  assert.equal(isKnownApiUploadedPianteeVersion({ ...legacy, annotations: { ...legacy.annotations, other: "metadata" } }), true);
});

test("qualsiasi versione o provenienza differente blocca --force", () => {
  assert.equal(isKnownApiUploadedPianteeVersion(undefined), false);
  assert.equal(isKnownApiUploadedPianteeVersion({}), false);
  assert.equal(isKnownApiUploadedPianteeVersion({ ...legacy, id: "another-version" }), false);
  for (const key of Object.keys(legacy.annotations)) {
    assert.equal(isKnownApiUploadedPianteeVersion({
      ...legacy,
      annotations: { ...legacy.annotations, [key]: "different" }
    }), false, key);
  }
});
