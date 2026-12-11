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
      const file = await api("/api/v1/admin/backup",{method:"POST",redirect:"error"});
      if(!available(ticket,stamp)) return;
      if(file?.format !== "piantee-logical-backup-v1" ||
          typeof file.payload !== "string" || file.payload.length > 1_000_000 ||
          !/^[a-f0-9]{64}$/.test(file.sha256??"")) throw Error("invalid_backup");
      const bytes = new TextEncoder().encode(file.payload);
      if(bytes.length > 1_000_000) throw Error("invalid_backup");
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
        b => b.toString(16).padStart(2,"0")).join("");
      if(hash !== file.sha256) throw Error("invalid_backup");
      const snapshot = JSON.parse(file.payload);
      const time = snapshot?.capturedAt;
      if(typeof time !== "string" || !Number.isFinite(Date.parse(time)) ||
          new Date(time).toISOString() !== time || snapshot.sessionsIncluded !== false ||
          !Array.isArray(snapshot.tables) || snapshot.tables.length !== 17 ||
          new Set(snapshot.tables.map(t=>t.name)).size !== 17 ||
          snapshot.tables.some(t => ["owner_sessions", "recovery_write_grant"].includes(t.name) || !Array.isArray(t.rows) ||
            !Number.isSafeInteger(t.count) || t.count !== t.rows.length))
        throw Error("invalid_backup");
      if(!available(ticket,stamp)) return;
      activeUrl = URL.createObjectURL(new Blob([JSON.stringify(file)],{type:"application/json"}));
      link.href = activeUrl;
      link.download = "piantee-backup-"+time.replace(/[:.]/g,"-")+".json";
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
