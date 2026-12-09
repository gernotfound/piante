// The deployment API can temporarily report the preceding 100% version after cf deploy.
// Keep the full binding/routing validation inside readVersion on every attempt.
export async function awaitPublishedVersion(readVersion, sha, sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms))) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const version = await readVersion();
    const annotations = version?.annotations || {};
    if (annotations["workers/commit_sha"] === sha ||
        annotations["workers/message"] === "Piantee main " + sha) return version;
    if (attempt < 3) await sleep(5000);
  }
  throw new Error("Versione live non riconducibile allo SHA verificato");
}
