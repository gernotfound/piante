# Registro dei servizi esterni — Piantee

> Evidenze datate, non una certificazione dello stato corrente. Riconfermare il provider competente prima di operazioni esterne. PR, CI e issue conservano lo storico; qui restano le prove operative necessarie e i limiti. Non registrare segreti, identità owner o cookie.

## Ultime evidenze disponibili

| Componente | Evidenza e limite |
| --- | --- |
| Repository e CI | 10/12/2026: [PR #118](https://github.com/gernotfound/piante/pull/118), commit applicativo `d2fe257dfcd3e6fbcf528986985060ce9c11bcdc`; [CI post-merge #48514435202](https://github.com/gernotfound/piante/actions/runs/48514435202), 7/7 job riusciti, incluso Publish. Le prove browser isolate non attestano un nuovo collaudo owner reale. |
| Worker e Static Assets | `piantee`, `https://piantee.califano-ger.workers.dev`. [Log Publish #118](https://github.com/gernotfound/piante/actions/runs/48514435202/job/149041872141): 10/12/2026, 09:28 UTC, versione `5b6aa14e-739b-4b84-8c11-54ac435d9dc2` pubblicata e riletta con binding, routing e asset verificati. Smoke previsto da `scripts/verify-live-release.mjs`; nessuna prova di sessione owner o scrittura D1. Preview disabilitate secondo configurazione e verifiche precedenti; ricontrollare dal provider. |
| Database D1 | Solo `piantee-db`, UUID `f85671bc-a83c-4319-aa0f-503d0a81f042`, UE, binding `DB`. Il 10/12/2026, migration 0008 applicata su mandato esplicito, dopo sei gate verdi sul candidato `9c1e5ed662c634d5e8358ab66197101282dc5d09`. Schema verificato: 56 oggetti, 17 tabelle, cinque nuove colonne TEXT nullable con vincoli enum, vista `public_catalog` conforme; tutte le tabelle vuote prima/dopo, `PRAGMA foreign_key_check` senza righe. Baseline verificata 0001–0008: tree `53159e501763fb239db148ce77e6d53e225146f9`. Il successivo audit CF-04 ha riconfermato schema, vista, conteggi delle principali tabelle e FK in sola lettura. Non dedurre lo stato attuale del database né il CRUD owner da queste prove. [Evidenze #37](https://github.com/gernotfound/piante/issues/37). |
| Kinde | Unica identità amministrativa Piantee. Sei binding verificati per nome/tipo, non per valore: `KINDE_ISSUER`, `KINDE_SITE_ORIGIN`, `KINDE_CLIENT_ID`, `KINDE_CLIENT_SECRET`, `KINDE_OWNER_SUB`, `KINDE_SESSION_KEY`. Self-signup disabilitato secondo verifica tenant storica, da riconfermare. [#36](https://github.com/gernotfound/piante/issues/36) documenta login/logout/riaccesso Chrome, persistenza e recupero dopo eliminazione del cookie con bozza preservata, senza scritture D1; non prova scadenza naturale, tenant corrente o CRUD su una release successiva. |
| Deploy GitHub → Cloudflare | Ambiente `piantee-production` vincolato a `main`, credenziali dedicate `PIANTEE_CLOUDFLARE_API_TOKEN` e `PIANTEE_CLOUDFLARE_ACCOUNT_ID`. Configurazione limitata al Worker Piantee verificata storicamente il 30/11/2026; Publish #118 riuscito, non nuova verifica IAM. Per recupero autorizzato seguire la [procedura attiva](automatic-deploy.md). |

## Limiti e responsabilità

- **D1:** la prova SQL diretta e il successivo Time Travel del 09/12/2026 non sono un collaudo CRUD autenticato né dimostrano un piano di recupero per dati futuri. L'API ha rifiutato `PRAGMA integrity_check` con `SQLITE_AUTH`. Collaudi in [#38](https://github.com/gernotfound/piante/issues/38); protezione dati futuri in [#41](https://github.com/gernotfound/piante/issues/41).
- **Autenticazione e dispositivi:** [#42](https://github.com/gernotfound/piante/issues/42) è la checklist di accettazione; [#40](https://github.com/gernotfound/piante/issues/40) valuta sicurezza e rischio residuo delle sessioni HMAC sottratte.
- **Quote:** l'account Cloudflare è condiviso con TheLogBook, non Worker, database o segreti. La lettura billing è stata negata (403), quindi il piano non è verificato; le misure precedenti non provano il carico odierno. Verifiche proporzionate a segnali concreti in [#40](https://github.com/gernotfound/piante/issues/40). TheLogBook resta fuori perimetro.

Per le attività residue consultare l'[EPIC #32](https://github.com/gernotfound/piante/issues/32); non duplicarne le checklist in questo registro.
