import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const rootConfig = "config.json";
const workerConfig = "workers/default/worker.config.json";
const lock = "PIANTEE_RECOVERY_LOCK";

async function files(root, prefix = "") {
  const result = {};
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) Object.assign(result, await files(root, path + "/"));
    else {
      assert.ok(entry.isFile(), "Build Output contiene un elemento non regolare");
      if (path !== rootConfig && path !== workerConfig) {
        result[path] = createHash("sha256").update(await readFile(join(root, path))).digest("hex");
      }
    }
  }
  return result;
}

export function assertPackageMode(root, worker, mode) {
  assert.ok(root?.buildContext?.mode === mode && root.buildContext.isPreview === false,
    "Modalità Build Output inattesa");
  assert.ok(worker?.name === "piantee" && worker.env && typeof worker.env === "object",
    "Worker Build Output inatteso");
  if (mode === "maintenance") {
    assert.ok(isDeepStrictEqual(worker.env[lock], {type:"text", value:"locked"}),
      "Binding manutenzione non conforme");
  } else {
    assert.ok(!Object.hasOwn(worker.env, lock), "Binding manutenzione presente nel pacchetto ordinario");
  }
}

async function configurations(directory, mode) {
  const root = JSON.parse(await readFile(join(directory, rootConfig), "utf8"));
  const worker = JSON.parse(await readFile(join(directory, workerConfig), "utf8"));
  assertPackageMode(root, worker, mode);
  return {root,worker};
}

export async function verifyPackagePair(normal, maintenance) {
  const a = await configurations(normal, "production");
  const b = await configurations(maintenance, "maintenance");
  // The recorded mode and a single text binding are the only permitted differences.
  delete a.root.buildContext.mode;
  delete b.root.buildContext.mode;
  delete b.worker.env[lock];
  assert.ok(isDeepStrictEqual(a,b), "Configurazione dei due pacchetti diversa oltre al lock");
  assert.ok(isDeepStrictEqual(await files(normal), await files(maintenance)),
    "Moduli o asset diversi tra pacchetti");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [normal, maintenance, ...extra] = process.argv.slice(2);
  assert.ok(normal && maintenance && !extra.length, "Specificare i due Build Output");
  await verifyPackagePair(normal, maintenance);
  console.log("Pacchetti normale e manutenzione: identici salvo modalità e binding di blocco.");
}
