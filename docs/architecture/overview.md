# Architettura Piantee — Cloudflare Fresh Start

**Sistema adottato:** Cloudflare Worker `piantee` + Static Assets + database D1 `piantee-db` (UE), con Kinde come unico provider d'identità. Nessuna dipendenza runtime da Firebase, Vercel o Cloudflare Access. `main`, CI e deployment live devono essere verificati separatamente; vedere il [registro provider](../operations/external-services-register.md).

- `cloudflare/site/`: catalogo pubblico (API `GET /api/v1/catalog`, categorie e dettaglio) e gestionale Mobile First per l'amministratore (`admin.html`, `admin.js`).
- `cloudflare/worker/index.js`: router delle API; la vista D1 `public_catalog` è l'unica fonte di dati pubblici. Tutte le route amministrative richiedono una sessione valida dell'unico proprietario Kinde.
- `cloudflare/worker/kinde-auth.js`: Authorization Code con PKCE, `state` e `nonce`, verifica ID token RS256 e subject owner, sessione HTTP-only firmata; Kinde gestisce le password, che non sono conservate nel Worker o in D1.
- `cloudflare/worker/admin-inventory.js`, `admin-writes.js`, `admin-cultivation.js`: letture private, creazione/modifica di taxa, cultivar, esemplari, pubblicazione/ritiro, lotti con CAS e diario append-only. Non esporre note private nelle API pubbliche.
- `cloudflare/migrations/0001_initial.sql` e `0002_publication_version.sql`: schema relazionale, vincoli, prenotazioni dei codici e versione della pubblicazione. Le migrazioni configurano lo **schema**, non importano record.
- `cloudflare.config.ts`, `vite.config.mjs`, `scripts/build-cloudflare-site.mjs`, `scripts/assemble-cloudflare-output.mjs`: build verificata con allowlist degli asset, senza includere codice server o secret nella distribuzione statica.
- `.github/workflows/ci.yml`: unità/contratti, Chrome E2E isolato, workerd+D1 locale, packaging, CodeQL e Canonical Verification. Le PR non pubblicano il Worker; su `main` il job Publish autorizzato distribuisce automaticamente il Build Output verificato, senza migrazioni D1.

**Prove disponibili al 30/11/2026:** schema v1+v2 applicato a `piantee-db`; Worker `piantee` v7 pubblicato; login Kinde owner e logout browser verificati separatamente. Una lettura D1 delle dieci tabelle ha trovato zero record. Non sono dimostrati CRUD sul D1 reale, restore, multi-dispositivo o revoca server-side di una sessione copiata. Lo stato di ieri non è prova dello stato di domani.

**Aggiornamento verificato il 05/12/2026:** [PR #88](https://github.com/gernotfound/piante/pull/88) integrata su `main` `50d94aa5c64073b6d58e3669d7a986c4e3e793de`, [CI post-merge #47460404734](https://github.com/gernotfound/piante/actions/runs/47460404734) verde con pubblicazione del Worker `piantee` versione `8296d443-8f29-4641-84f4-a145270792ba` al 100%, verificata su Cloudflare. Query di sola lettura D1: tutte le dieci tabelle con 0 record, `meta.changes=0`. Il login Kinde owner e il CRUD reali non sono stati riprovati dopo questo deploy.

**Legacy:** l'owner ha eliminato il progetto Firebase precedente il 30/11/2026; il provider lo indicava ancora recuperabile. Vercel non risultava collegato a Piantee nelle aree verificate. Le risorse TheLogBook sono distinte e non devono essere modificate. Nessun ripristino di sistemi precedenti, import Firebase o nuovo servizio senza una decisione separata.

Per i contratti effettivi consultare [API](cloudflare-api.md), [schema](cloudflare-data-model.md), codice e test; per le prove remote e le attività ancora aperte [CF-09 #42](https://github.com/gernotfound/piante/issues/42), [CF-05 #38](https://github.com/gernotfound/piante/issues/38) e [CF-08 #41](https://github.com/gernotfound/piante/issues/41).
