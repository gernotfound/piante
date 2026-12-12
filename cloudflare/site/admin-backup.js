import {createPhotoBackup,validatePhotoBackupStart} from "./photo-backup-format.js";
// Keep the private file in memory only, with a short-lived URL for browsers
// that require a second, explicit click to save an asynchronous download.
export function bindBackup({button,link,status,api,sessionStamp,isCurrent,isBusy}) {
  let sequence = 0, activeUrl = null, timer = null, pending = false;
  function clearLink() {
    if(timer !== null) clearTimeout(timer);
    timer = null;
    link.hidden = true;
    link.removeAttribute("href");
    link.removeAttribute("download");
    if(activeUrl !== null) URL.revokeObjectURL(activeUrl);
    activeUrl = null;
  }
  function cancel() {
    ++sequence;
    pending = false;
    button.disabled = false;
    clearLink();
    status.textContent = "";
  }
  function available(ticket,stamp) {
    return ticket === sequence && isCurrent(stamp);
  }
  link.addEventListener("click", event => {
    if(!activeUrl || !isCurrent(Number(link.dataset.session))) {
      event.preventDefault();
      clearLink();
    }
  });
  button.addEventListener("click", async () => {
    if(pending || isBusy() || !isCurrent(sessionStamp())) return;
    clearLink();
    pending = true;
    button.disabled = true;
    const ticket = ++sequence, stamp = sessionStamp();
    status.textContent = "Preparazione del backup…";
    try {
      const base="/api/v1/admin/photo-backup/";
      const start=await api(base+"start",{method:"POST",redirect:"error"});
      if(!available(ticket,stamp))return;
      const snapshot=await validatePhotoBackupStart(start);
      const post=(action,body)=>api(base+action,{method:"POST",redirect:"error",
        headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const file=await createPhotoBackup(start,{
        readPage:data=>post("page",data),readPart:data=>post("part",data),
        isCurrent:()=>available(ticket,stamp),
        onProgress:(done,total)=>{
          if(available(ticket,stamp)&&total>0)status.textContent="Verifica foto: "+Math.floor(done*100/total)+"%";
        }
      });
      if(!available(ticket,stamp))return;
      activeUrl=URL.createObjectURL(file);
      link.href=activeUrl;
      link.download="piantee-backup-"+snapshot.capturedAt.replace(/[:.]/g,"-")+".piantee";
      link.dataset.session = String(stamp);
      link.hidden = false;
      status.textContent = "Backup preparato e impronta verificata. Controlla che il download sia completato; se necessario premi Salva il file.";
      timer = setTimeout(()=>{
        clearLink();
        if(available(ticket,stamp)) status.textContent = "Backup preparato e impronta verificata. Se il download non è completato, premi Scarica backup per riprovare.";
      },60_000);
      link.click();
    } catch (error) {
      if(!available(ticket,stamp)) return;
      status.textContent = error.message === "backup_too_large"
        ? "Il database supera il limite del backup da browser. Non è stato scaricato un file parziale: usa la procedura di esportazione completa."
         : error.message==="photo_backup_snapshot_changed"
          ? "Le fotografie sono cambiate durante il backup. Nessun file incompleto è stato scaricato. Riprova."
          : "Impossibile preparare un backup verificato. Nessun file incompleto è stato scaricato. Riprova.";
    } finally {
      if(ticket === sequence) {
        pending = false;
        button.disabled = false;
      }
    }
  });
  window.addEventListener("pagehide",cancel);
  return cancel;
}
