import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, realpath, rm, stat, writeFile, open } from "node:fs/promises";
import { join, relative, isAbsolute, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { migrationSetSha256 } from "./d1-backup-schema.mjs";

export const DATABASE_ID = "f85671bc-a83c-4319-aa0f-503d0a81f042";
const REPOSITORY = fileURLToPath(new URL("../", import.meta.url));
const MAX_POLLS = 120;

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

function downloadLocation(raw, filename) {
  requireValue(typeof filename === "string" &&
    new RegExp("^" + DATABASE_ID + "-[a-f0-9-]+\\.sql$").test(filename), "Nome export non valido");
  const url = new URL(raw);
  requireValue(url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
    /^[a-f0-9]{32}(?:\.eu)?\.r2\.cloudflarestorage\.com$/.test(url.hostname) &&
    url.pathname.endsWith("/" + filename) && url.searchParams.has("X-Amz-Signature"),
    "Destinazione download inattesa");
  return url;
}

export async function requestExport({accountId, token, fetcher=fetch, pause=sleep}) {
  requireValue(/^[a-f0-9]{32}$/.test(accountId ?? "") && typeof token === "string" && token.length > 0,
    "Credenziali D1 mancanti o non valide");
  const endpoint = "https://api.cloudflare.com/client/v4/accounts/" + accountId +
    "/d1/database/" + DATABASE_ID + "/export";
  const start = Date.now();
  let bookmark;
  for (let poll=0; poll<=MAX_POLLS && Date.now()-start < 300000; poll++) {
    const body = bookmark ? {output_format:"polling",current_bookmark:bookmark} :
      {output_format:"polling",dump_options:{compatibility:"d1",no_data:false,no_schema:false}};
    const response = await fetcher(endpoint, {method:"POST",redirect:"error",
      signal:AbortSignal.timeout(20000),headers:{Authorization:"Bearer "+token,
        "Content-Type":"application/json"},body:JSON.stringify(body)});
    requireValue(response.ok,"Cloudflare export HTTP "+response.status);
    const envelope = await response.json();
    const result = envelope?.result;
    requireValue(envelope?.success === true && result?.success === true && result.type === "export" &&
      typeof result.at_bookmark === "string" && /^[a-f0-9-]{1,256}$/.test(result.at_bookmark) &&
      (!bookmark || bookmark === result.at_bookmark), "Export non confermato");
    bookmark = result.at_bookmark;
    if (result.status === "complete") {
      const url = downloadLocation(result.result?.signed_url,result.result?.filename);
      requireValue(result.result.filename === DATABASE_ID + "-" + bookmark + ".sql",
        "Identità export non coerente");
      return {bookmark,url,filename:result.result.filename};
    }
    requireValue(result.status === "active","Export non riuscito");
    if (poll < MAX_POLLS) await pause(1000);
  }
  // Do not restart an ambiguous export: D1 cancels exports that are no longer polled.
  throw new Error("Export non concluso entro il limite");
}

export async function privateRoot(directory) {
  requireValue(isAbsolute(directory), "Usare un percorso assoluto fuori dal repository");
  const root = await realpath(directory), repo = await realpath(REPOSITORY);
  const rel = relative(repo,root);
  requireValue(rel === ".." || rel.startsWith(".."+sep) || isAbsolute(rel),
    "Il backup non deve essere nel repository");
  const info=await stat(root);
  requireValue(info.isDirectory(),"Directory non valida");
  requireValue(process.platform==="win32" || (info.mode & 0o077)===0,"Directory non riservata al proprietario");
  return root;
}

export async function saveBackup(directory, options) {
  const root = await privateRoot(directory);
  const migrationHash = await migrationSetSha256();
  const startedAt = new Date().toISOString();
  const exported = await requestExport(options);
  const capturedAt = new Date().toISOString();
  requireValue(Date.parse(capturedAt)>=Date.parse(startedAt),"Orologio di acquisizione non coerente");
  const download = await (options.fetcher ?? fetch)(exported.url,{redirect:"error",
    signal:AbortSignal.timeout(900000)});
  requireValue(download.status===200 && download.body && !download.headers.has("Content-Range"),"Download non riuscito o parziale");
  const type = download.headers.get("Content-Type") ?? "";
  const encoding = download.headers.get("Content-Encoding");
  requireValue(encoding===null || encoding.toLowerCase()==="identity","Codifica download inattesa");
  requireValue(!/html|json|xml/i.test(type),"Risposta download non SQL");
  const folder = await mkdtemp(join(root,"piantee-d1-"));
  const file = join(folder,"backup.sql");
  const hash = createHash("sha256");
  let bytes = 0;
  try {
    await pipeline(Readable.fromWeb(download.body),new Transform({
      transform(chunk,encoding,callback) {
        bytes += chunk.length; hash.update(chunk); callback(null,chunk);
      }
    }),createWriteStream(file,{flags:"wx",mode:0o600}));
    const length = download.headers.get("Content-Length");
    requireValue(bytes>0 && (length===null || Number(length)===bytes),"Download incompleto");
    const downloadedFile=await open(file,"r+");
    try { await downloadedFile.sync(); } finally { await downloadedFile.close(); }
    const manifest={format:"piantee-d1-export-v1",databaseId:DATABASE_ID,
      bookmark:exported.bookmark,startedAt,capturedAt,compatibility:"d1",migrationSetSha256:migrationHash,
      byteLength:bytes,sha256:hash.digest("hex"),file:"backup.sql"};
    await writeFile(join(folder,"manifest.json"),JSON.stringify(manifest,null,2)+"\n",
      {flag:"wx",mode:0o600,flush:true});
    return {folder,manifest};
  } catch (error) {
    // Only the newly allocated directory is ours. Never replace older copies.
    await rm(folder,{recursive:true,force:true});
    throw error;
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    const [directory,...extra]=process.argv.slice(2);
    requireValue(directory && !extra.length,"Uso: node scripts/export-d1-backup.mjs DIRECTORY_PRIVATA_CIFRATA");
    const started=performance.now();
    const result=await saveBackup(directory,{accountId:process.env.CLOUDFLARE_ACCOUNT_ID,
      token:process.env.CLOUDFLARE_API_TOKEN});
    console.log("Export scaricato, non ancora collaudato. Cartella:",result.folder);
    console.log(JSON.stringify({format:"piantee-d1-export-evidence-v1",backupSha256:result.manifest.sha256,
      byteLength:result.manifest.byteLength,exportDownloadMs:Math.round(performance.now()-started)},null,2));
  } catch {
    // Provider errors may contain signed URLs or other private details.
    console.error("Backup non completato. Verificare directory, credenziali D1 e stato provider senza ristampare URL o token.");
    process.exitCode=1;
  }
}
