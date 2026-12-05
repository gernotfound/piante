# Piantee — decisioni permanenti del Fresh Start Cloudflare

> **Documento di decisioni e invarianti, riesaminato il 05/12/2026.** Non è un registro cronologico dei rilasci: prima di operare rileggere `main`, PR, CI e provider competenti. Lo stato datato e la versione attiva sono nel [registro servizi](external-services-register.md). Lo [storico integrale precedente](https://github.com/gernotfound/piante/blob/d00f83dea953865c44f24c6882b17e556e45cb6f/docs/operations/cloudflare-migration-context.md) e le PR/issue conservano le vecchie decisioni e prove, ma **non** autorizzano a seguire istruzioni Firebase, Vercel o Cloudflare Access.

## Decisioni definitive di prodotto e architettura

- **Fresh Start assoluto:** catalogo commerciale e gestionale privato con un solo owner. Nessuna importazione, replica o conversione di record, utenti, codici, foto o sessioni Firebase; nessuna compatibilità con le vecchie schede. Non è un e-commerce.
- **Un solo stack:** Worker `piantee` con Static Assets su `https://piantee.califano-ger.workers.dev`, database D1 EU `piantee-db`, autenticazione Kinde con tenant/credenziali proprie e self-signup da mantenere disabilitato (ultima verifica del tenant storica, non attuale). Non Cloudflare Access, Firebase o Vercel. Le risorse TheLogBook condividono l'account Cloudflare e potenzialmente le quote a livello account (piano Free **non verificato**), **non** codice, Worker, D1, sessioni o segreti applicativi.
- **Sicurezza:** il Worker controlla Kinde Authorization Code + PKCE, `state`, `nonce`, firma RS256, issuer, audience, `azp`, tempi e subject owner prima di creare una sessione host-only firmata. Tutte le API private rifiutano gli ospiti; i dati pubblici provengono solo dalla vista SQL `public_catalog`. Mai disabilitare verifiche per risolvere errori di login.
- **Infrastruttura esistente:** schema SQL `0001_initial.sql` + `0002_publication_version.sql` con trigger di versionamento, verificato sul D1 reale. Le migrazioni SQL sono modifiche dello **schema**, non import di dati legacy. Lo stato D1 vuoto è una fotografia datata, non una garanzia futura. La protezione dei dati **futuri** resta importante ma non impone un restore di dati inesistenti. Ogni scrittura sul D1 reale richiede un mandato distinto.

## Cause tecniche storiche da conservare

- **Callback Kinde HTTP 403 (Worker v6):** il fix dei caratteri `:` nel `kid` era necessario ma insufficiente. La causa dimostrata era `fetch` JWKS con `redirect: "error"`, non supportato alla compatibility date `2026-08-06` senza la flag. [PR #69](https://github.com/gernotfound/piante/pull/69) ha usato `redirect: "manual"` con rifiuto esplicito dei 3xx, mantenendo JWT/HMAC, PKCE, `state`, `nonce` e controllo owner. Login reale sul Worker v7 verificato nel browser; non estendere automaticamente quella prova alle release successive.
- **Adozione della CLI Cloudflare:** la [PR #81](https://github.com/gernotfound/piante/pull/81) usò eccezionalmente `--force` per adottare un Worker storico pubblicato tramite Script API; la [PR #88](https://github.com/gernotfound/piante/pull/88) ha eliminato il bypass. I conflitti di versione richiedono indagine, non riuso di `--force`.
- **Integrità della pubblicazione:** la [PR #92](https://github.com/gernotfound/piante/pull/92) ha riunito mutazione CAS e read-back in un `DB.batch()` transazionale. Nel trigger D1 di ritiro, `OLD.updated_at` poteva retrodatare l'ordinamento dell'inventario: [PR #95](https://github.com/gernotfound/piante/pull/95) corregge `specimens.updated_at` **nello stesso batch**, dopo un DELETE riuscito, senza cambiare schema o versioni oltre il contratto. La ricevuta descrive l'operazione senza presumere che altri editor non intervengano successivamente. Rimane distinto il rischio di risposta persa dopo commit, soprattutto nelle creazioni senza protocollo idempotente completo (CF-05).

**Evidenze datate da non estendere:** login/logout Chrome 30/11, API sessione owner positiva, smoke anonimi e read-back delle release successive, D1 con dieci tabelle vuote al controllo 05/12. Nessuna di queste prove dimostra un nuovo login owner dopo la release #95, CRUD Production, restore o UX su dispositivi fisici. Per SHA, deployment, binding, date e metriche utilizzare il [registro servizi](external-services-register.md).

## Legacy e separazione dei progetti

- Il vecchio Firebase `piante-a617e` è stato eliminato dall'owner il 30/11/2026; il provider lo indicava **ancora recuperabile** al controllo. Non chiamarlo cancellato definitivamente, non ripristinarlo e non riattivare Hosting, Firestore Rules, Auth o WIF senza mandato specifico.
- Vercel non risultava avere un progetto Piantee negli account collegati osservati, senza prova dell'assenza universale. Cloudflare Access è stato scartato a favore di Kinde.
- TheLogBook non è legacy Piantee e non va modificato. La separazione di risorse e segreti è obbligatoria. Per stato e limiti provider vedere il [registro servizi](external-services-register.md).

## Lavoro ancora aperto

Le regole di sviluppo, autorizzazione, CI e sicurezza sono in `AGENTS.md` e nel [runbook GitHub](github-security-runbook.md), non in checkpoint di migrazione. I dati Production, IAM, billing, Kinde e legacy non possono essere modificati senza mandato specifico.

- **CF-03 #36:** riconferma login owner sulla release corrente, recovery/scadenza e rischio di revoca sessione.
- **CF-04 #37:** filtri e SEO/UX; impollinazione, raccolta e vaso sono requisiti approvati ma non filtri pubblici implementati.
- **CF-05 #38:** idempotenza delle creazioni/ACK perso e concorrenza, con collaudo reale solo autorizzato.
- **CF-07 #40:** sicurezza, limiti condivisi, misure quote e abuso. Fotografia Analytics ≠ prova sotto carico o prova del piano Free.
- **CF-08 #41:** recupero dei **dati futuri** prima che siano non ricreabili, senza bloccare l'esplorazione di un D1 vuoto.
- **CF-09 #42:** primo uso live e conferma separata della cancellazione definitiva Firebase, senza nuove operazioni distruttive.

**Issue attive e checklist:** [#36](https://github.com/gernotfound/piante/issues/36), [#37](https://github.com/gernotfound/piante/issues/37), [#38](https://github.com/gernotfound/piante/issues/38), [#40](https://github.com/gernotfound/piante/issues/40), [#41](https://github.com/gernotfound/piante/issues/41), [#42](https://github.com/gernotfound/piante/issues/42). La [EPIC #32](https://github.com/gernotfound/piante/issues/32) è un indice, non una seconda checklist. Ricontrollare ogni issue prima di agire.
