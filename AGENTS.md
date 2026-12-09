# Piantee — istruzioni operative

Repository pubblico `gernotfound/piante`; catalogo pubblico e gestionale privato, un solo amministratore. Il proprietario decide prodotto/UX; l'AI verifica e risolve aspetti tecnici.

## Procedura per le AI: verifica e intervento
1. **Stato reale:** leggere SHA remoto di `main`, branch/PR pertinenti, questo file e le regole `.agents/rules/`. Esaminare il codice coinvolto, i chiamanti, contratti, test, workflow e configurazioni prima di progettare una modifica; se `main` avanza, valutarne il delta. Lo storico non sostituisce le prove correnti.
2. **Ambito e rischio:** classificare STANDARD (es. documenti/UI non sensibile), SENSITIVE (es. modifiche contrattuali non critiche) o CRITICAL (autenticazione, dati privati, D1/Rules, **pubblicazione**, sicurezza o perdita dati). Nei casi critici verificare failure mode, concorrenza, recupero, effetti collaterali e compatibilità dei dati; distinguere fatti dimostrati e ipotesi.
3. **Autorizzazioni e branch:** una richiesta di analisi comporta **solo letture**. In una singola chat usare **un solo branch di lavoro attivo** oltre a `main`; prima verificare e riutilizzare quello pertinente e non crearne altri per fasi, documentazione o correzioni. Se `main` avanza, riallineare lo stesso branch e ripetere i gate. Non intervenire su branch di altre chat senza mandato.  Per implementare, riusare branch/PR pertinenti o crearne uno da `main`; mantenere la PR draft durante i controlli. Mai push diretto a `main`, bypass delle protezioni o modifiche distruttive/irreversibili senza mandato specifico. L'AI decide questioni tecniche; chiedere soltanto scelte di prodotto, permessi mancanti o blocchi esterni.
4. **Candidato:** diff minimo, regressioni proporzionate al rischio e test fedeli ai contratti reali; nessun refactoring accessorio. Verificare lo **SHA esatto** e i gate richiesti. Ogni nuovo commit invalida i test precedenti. Un test locale, la CI, il merge, il deploy e uno smoke live sono evidenze distinte.
5. **Integrazione e chiusura:** squash merge **solo autorizzato** e con gate verdi, base aggiornata e discussioni risolte. Dopo il merge verificare nuovo SHA `main`, CI post-merge, esito di Publish (deploy o skip motivato) e, se pubblicato, read-back/smoke. Non dichiarare completate prove owner/CRUD o runtime mai effettuate. Segnalare blocchi e rischi residui.

**Fonti:** GitHub è la fonte per repository/CI; Cloudflare e Kinde per il provider effettivo. Il [registro servizi](docs/operations/external-services-register.md) contiene osservazioni **datate**; le issue contengono criteri e attività aperte, non uno stato live implicito. Aggiornare le fonti pertinenti quando cambiano i fatti, senza replicare checkpoint. Non chiudere issue trasferendo lavoro senza indicare destinazione e criteri.

## Architettura e prodotto
- Unica applicazione Cloudflare Workers + Static Assets + D1 SQL, progetto e risorse `piantee` e `piantee-db` nello stesso account Cloudflare di TheLogBook ma **mai** con dati, Worker, sessioni o secret condivisi.
- Unica autenticazione Kinde con email/password indipendenti da Cloudflare. **Un solo account admin**; self-signup da mantenere disabilitato nel tenant dedicato (verificare il provider per lo stato corrente); il Worker autorizza esclusivamente il `sub` dell'owner verificando token e sessione. Nessuna registrazione, inviti, ruoli o tabella utenti.
- Il frontend in `cloudflare/site/`, backend in `cloudflare/worker/`, migrazioni in `cloudflare/migrations/`. `cloudflare.config.ts`, `vite.config.mjs` e `scripts/assemble-cloudflare-output.mjs` sono i contratti di build; asset client solo da allowlist `scripts/build-cloudflare-site.mjs`, mai includere file server o segreti.
- Lo schema D1 contiene taxa, cultivar, lotti, esemplari, diario, pubblicazioni e prenotazioni permanenti dei codici. Preservare FK, `UNIQUE`/`CHECK`, trigger di pubblicazione, CAS/versioni, diario append-only e riservatezza dei dati privati. Il pubblico legge soltanto `public_catalog`. Le migration SQL versionano lo **schema** e non importano dati legacy; prima di una modifica dello schema confrontare il D1 reale con le migration e chiedere mandato distinto.
- Catalogo commerciale, non e-commerce: nessun checkout, carrello, prezzi, disponibilità o contatti inventati. UX Mobile First 320 CSS px; palette Forest 173B2D, Leaf 4D7951, Paper F7F8F3, Sage E3EADC, Gold C99C52. Foto autentiche.
- Non aggiungere servizi a pagamento, upgrade di piano, R2, Storage, Functions o nuove API senza autorizzazione specifica.
- **Fresh Start:** nessun import/compatibilità Firebase né runtime Firebase, Vercel o Cloudflare Access. La rimozione del codice non dimostra la cancellazione definitiva delle risorse legacy: verificarne lo stato datato nel [registro servizi](docs/operations/external-services-register.md). Non ripristinare né modificare servizi legacy senza mandato specifico.
- **Primo utilizzo:** nessuna migrazione di record dal legacy. La fotografia D1 vuoto è datata, non uno stato permanente; rileggerla dal provider prima dei collaudi. Non rendere backup/restore di dati inesistenti o dismissione Firebase prerequisiti per esplorare il gestionale. Prima di affidargli dati importanti non ricreabili, valutare il recupero dei **dati futuri** con CF-08 (#41). Ogni scrittura di collaudo sul D1 reale richiede un mandato specifico.

## Sicurezza, dati reali e verifiche
- Niente credenziali reali, Kinde secret, token, cookie, password, JSON di service account o dati personali in Git, issue, PR e log. Cloudflare secrets e password si impostano nel provider.
- Chiudere tutte le API admin senza configurazione o sessione valida. Per scritture usare CSRF/origin, validazione stretta, binding SQL, atomicità, versionamento/CAS. Non bypassare fallimenti allargando accessi.
- Comandi di verifica: `npm run check`, `npm run build`, `npm test`, `npm run test:browser`, `npm run build:cloudflare:cf` e `npm run test:cloudflare` (Miniflare/workerd installato in CI). Il workflow corrente è la fonte dei **gate obbligatori**: CodeQL e Canonical Verification inclusi. Test e fixture isolati; non modificare dati reali per simulare prove.
- Il workflow su `main` pubblica soltanto il Worker Piantee dopo i gate, saltando motivatamente il deploy se l'applicazione live è invariata. Le migrazioni D1 e le scritture Production **non sono implicite** nel merge: richiedono mandato distinto. Per condizioni, verifica del pacchetto e recupero seguire [procedura deployment](docs/operations/automatic-deploy.md); dichiarare eventuali blocchi.
- Pubblicazione target `https://piantee.califano-ger.workers.dev` direttamente, senza sito dev pubblico. Non pubblicare un sito Hello World o un Worker incompleto; testare sito e autenticazione live dopo deploy.
- Remote Desktop Commander e Firecrawl **non autorizzati per default**: usarli solo con autorizzazione operativa esplicita in questa chat, e soltanto se necessari. Non inferire il permesso da altri lavori o citazioni.

## Documenti di riferimento
- [Indice e responsabilità delle fonti](docs/README.md)
- [Decisioni e cause tecniche da preservare](docs/operations/cloudflare-migration-context.md)
- [Stato provider datato](docs/operations/external-services-register.md)
- [Regole dei servizi esterni](.agents/rules/external-services.md)
- [Runbook CI e sicurezza GitHub](docs/operations/github-security-runbook.md)
