// The deployment API can temporarily report the preceding 100% version after cf deploy.
// Keep the full binding/routing validation inside readVersion on every attempt.
export async function awaitPublishedVersion(readVersion, sha, sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms)), previousId) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const version = await readVersion();
    const annotations = version?.annotations || {};
    if ((!previousId || version?.id !== previousId) &&
        (annotations["workers/commit_sha"] === sha ||
         annotations["workers/message"] === "Piantee main " + sha)) return version;
    if (attempt < 3) await sleep(5000);
  }
  throw new Error("Versione live non riconducibile allo SHA verificato");
}

// Provider deployment metadata and the asset edge can become consistent at different times.
// Retry the public smoke for a bounded period, never accept a different active version or
// weaken the digest check. Revalidate provider bindings and routing before/after the smoke.
export async function verifyPublishedSmoke(readVersion,id,sha,smoke,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),matches=version=>{
  const annotations=version?.annotations||{};
  return annotations["workers/commit_sha"]===sha||annotations["workers/message"]==="Piantee main "+sha;
}){
  const delays=[5000,10000,15000,30000];
  async function check(){
    const version=await readVersion();
    if(version?.id!==id||!matches(version))
      throw Error("Versione live cambiata durante la verifica degli asset");
  }
  for(let attempt=0;;attempt++){
    await check();
    try{await smoke();}
    catch(error){
      if(attempt===delays.length)throw error;
      await sleep(delays[attempt]);continue;
    }
    await check();return;
  }
}
