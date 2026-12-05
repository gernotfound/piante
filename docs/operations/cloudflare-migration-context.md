# Piantee — contesto operativo del Fresh Start Cloudflare

> **Documento attivo, ricontrollato il 05/12/2026.** Non è un checkpoint valido per sempre: prima di operare rileggere `main`, PR, CI e provider competenti. Lo [storico integrale precedente](https://github.com/gernotfound/piante/blob/d00f83dea953865c44f24c6882b17e556e45cb6f/docs/operations/cloudflare-migration-context.md) e le PR/issue conservano le vecchie decisioni e prove, ma **non** autorizzano a seguire istruzioni Firebase, Vercel o Cloudflare Access.

## Decisioni definitive di prodotto e architettura

- **Fresh Start assoluto:** catalogo commerciale e gestionale privato con un solo owner. Nessuna importazione, replica o conversione di record, utenti, codici, foto o sessioni Firebase; nessuna compatibilità con le vecchie schede. Non è un e-commerce.
- **Un solo stack:** Worker `piantee` con Static Assets su `https://piantee.califano-ger.workers.dev`, database D1 EU `piantee-db`, autenticazione Kinde con tenant/credenziali proprie e self-signup disabilitato. Non Cloudflare Access, Firebase o Vercel. Le risorse TheLogBook condividono l'account Cloudflare e le quote Free, **non** codice, Worker, D1, sessioni o segreti applicativi.
- **Sicurezza:** il Worker controlla Kinde Authorization Code + PKCE, `state`, `nonce`, firma RS256, issuer, audience, `azp`, tempi e subject owner prima di creare una sessione host-only firmata. Tutte le API private rifiutano gli ospiti; i dati pubblici provengono solo dalla vista SQL `public_catalog`. Mai disabilitare verifiche per risolvere errori di login.
- **Infrastruttura esistente:** schema SQL `0001_initial.sql` + `0002_publication_version.sql` applicato secondo la lettura provider del 18/11. D1 inizialmente vuoto; al controllo read-only del 30/11 tutte le dieci tabelle contavano zero record. Non trasformare la protezione dei dati **futuri** in una falsa necessità di restore di dati inesistenti. I test di scrittura sul D1 reale richiedono un mandato distinto.

## Stato osservato e limiti (30/11/2026)

| Ambito | Evidenza verificata | Non dimostrato |
| --- | --- | --- |
| Codice/CI | PR applicative [#54](https://github.com/gernotfound/piante/pull/54), [#55](https://github.com/gernotfound/piante/pull/55), fix auth [#69](https://github.com/gernotfound/piante/pull/69), test/logout [#70](https://github.com/gernotfound/piante/pull/70), frontend [#76](https://github.com/gernotfound/piante/pull/76) e pulizie [#78](https://github.com/gernotfound/piante/pull/78), [#79](https://github.com/gernotfound/piante/pull/79) integrate. Ultimo merge applicativo `f11af7a9b40d4f0757b17111189ec16cc3921e24`, CI post-merge [#46472758149](https://github.com/gernotfound/piante/actions/runs/46472758149) 6/6 | Che il merge stesso aggiorni il Worker |
| Cloudflare | Solo Worker `piantee` v7 `de0b302e-6168-44d5-9eee-cf97640edadc`, deployment `556ed5e9-1e90-4f28-82b5-8decd057b8d5`, 100% secondo l'ultimo read-back; sei binding segreti Kinde e D1 `piantee-db` verificati per nome/tipo | Il comportamento dopo un futuro deploy senza nuovo smoke |
| Browser | Login Kinde owner e `GET /api/v1/admin/session` autenticato; logout reale e successiva richiesta admin anonima negata, in prove distinte; dopo la dismissione Firebase homepage/catalogo vuoto e login anonimo ancora disponibili | CRUD live, nuovo login dopo quel logout, multi-device, recupero dati, revoca server-side di cookie copiati |
| Dati | Dieci tabelle applicative D1 a zero righe nel controllo read-only del 30/11 | Che i dati siano ancora zero a una lettura futura |

L'errore callback Kinde HTTP 403 del Worker v6 aveva una **causa dimostrata**: un `fetch` JWKS con `redirect: "error"` non supportato dalla compatibility date `2026-08-06` senza la relativa flag. La [PR #69](https://github.com/gernotfound/piante/pull/69) ha sostituito tale modalità con `redirect: "manual"` e rifiuto esplicito dei 3xx, mantenendo le verifiche OAuth/JWT. Un login reale nel browser dopo il deployment v7 ha confermato la risoluzione. Il precedente fix dei caratteri `:` nel `kid` era necessario ma, da solo, non sufficiente.

## Verifica successiva (05/12/2026)

- **Codice:** [PR #88](https://github.com/gernotfound/piante/pull/88) integrata su `main` `50d94aa5c64073b6d58e3669d7a986c4e3e793de`; correzioni frontend botanico, contratti privati cultivar e rimozione dell'eccezione di deployment `--force`. La [CI post-merge #47460404734](https://github.com/gernotfound/piante/actions/runs/47460404734) è riuscita: unit/contratti, browser sintetico, workerd/D1 isolato, packaging, CodeQL, Canonical Verification e job Publish.
- **Provider:** lettura Cloudflare del 05/12 conferma Worker `piantee` deployment `3cb41702-c3ed-42bb-ab33-4653052f3fad`, versione `8296d443-8f29-4641-84f4-a145270792ba` al 100%, annotazione dello stesso SHA `main`. D1 `piantee-db` e sei secret Kinde presenti secondo metadata del provider; nessuna lettura dei valori dei secret. Non sono stati applicati schemi né modificati dati reali in questa sessione.
- **Limite:** gli smoke anonimi eseguiti dalla CI non sostituiscono un login Kinde owner reale, una prova CRUD su D1 Production, la verifica visiva su hardware o un ripristino. Una query aggregata `SELECT COUNT(*)` eseguita in sola lettura il **05/12** ha confermato zero righe per tutte le 10 tabelle applicative (`meta.changes=0`); non prova che rimarranno vuote.
- **PR documentale aperta:** [#87](https://github.com/gernotfound/piante/pull/87), da integrare solo dopo gate sul candidato e autorizzazione al merge. Le altre issue restano aperte per i rispettivi criteri di accettazione.

## Servizi non più adottati e dismissione

- **Firebase (`piante-a617e`)**: l'owner ha eliminato il progetto legacy il 30/11/2026. Il successivo controllo nella console autenticata ha mostrato «progetto eliminato di recente» e **ripristino ancora disponibile** dalla Google Cloud Console: non dichiarare la cancellazione definitiva. Prima della cancellazione risultavano il Hosting storico `piantee.web.app`, un account Authentication e almeno un documento di configurazione Firestore. Nessun dato personale/secret è riportato qui. **Non riattivare** quel progetto, i vecchi workflow IAM/WIF, Firestore Rules o Firebase Hosting. Non sono state eseguite modifiche al legacy da parte dell'AI.
- **Vercel**: negli account personale e team collegato al connettore non risultavano progetti riconducibili a `piante`, `piantee` o `gernotfound/piante`; l'esito è limitato agli account esaminati. Nessun progetto Vercel è stato eliminato.
- **Cloudflare Access**: era una proposta iniziale poi scartata a favore di Kinde. Non creare un'app Access né introdurre `ACCESS_*` nei binding Piantee per seguire vecchi checkpoint.
- **TheLogBook**: non è un servizio da dismettere e non appartiene al perimetro di Piantee; non modificarlo.

## Processo attivo e attività residue

1. Prima di intervenire: leggere `AGENTS.md`, `.agents/rules/external-services.md`, i contratti Cloudflare e lo stato remoto. Analisi = sola lettura.
2. Cambi autorizzati su branch con PR draft; gate sullo **SHA candidato** (unità, Chrome E2E isolato, workerd/D1, packaging, CodeQL, Canonical Verification); nessun push diretto a `main`.
3. Chiedere GO specifico prima dello squash merge. Dopo il merge: verificare nuovo SHA `main` e CI post-merge; il deployment applicativo automatico del solo Worker `piantee` è già autorizzato, è subordinato a Canonical Verification e non comporta migrazioni D1. Verificare sempre read-back dei binding/assets e smoke runtime; un login owner richiede prova distinta.
4. Non modificare dati D1 produttivi, IAM, billing, Kinde o servizi legacy senza mandato esplicito. Non copiare credenziali, codici OAuth, `state`, cookie, token o identificativi personali in issue/documenti.

**Issue attive:** [CF-03 #36](https://github.com/gernotfound/piante/issues/36) sessioni, [CF-04 #37](https://github.com/gernotfound/piante/issues/37) catalogo/UX, [CF-05 #38](https://github.com/gernotfound/piante/issues/38) integrità CRUD, [CF-07 #40](https://github.com/gernotfound/piante/issues/40) sicurezza e quote, [CF-08 #41](https://github.com/gernotfound/piante/issues/41) protezione dei dati futuri e [CF-09 #42](https://github.com/gernotfound/piante/issues/42) primo uso live. [EPIC #32](https://github.com/gernotfound/piante/issues/32) è l'indice, non una seconda checklist. Verificare su GitHub lo stato corrente di ciascuna issue prima di riprendere attività.
