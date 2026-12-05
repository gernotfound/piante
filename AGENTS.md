# Piantee — istruzioni operative

Repository pubblico `gernotfound/piante`; catalogo pubblico e gestionale privato, un solo amministratore. Il proprietario decide prodotto/UX; l'AI verifica e risolve aspetti tecnici.

## Fonte di verità
- Prima di modificare, verificare `main`, branch, PR, `AGENTS.md`, le regole pertinenti e gli esiti CI per l'esatto SHA; leggere chiamanti, contratti, test e configurazioni.
- GitHub descrive il codice; Cloudflare e Kinde descrivono il provider live. Non confondere test, build, merge, deploy e smoke.
- Analisi in sola lettura; implementazioni su branch con PR draft, controlli verdi sullo SHA candidato prima dello squash merge autorizzato. Mai push diretto a `main`.
- Registrare stato e limiti in `docs/operations/external-services-register.md`, senza segreti; aggiornare le issue della migrazione.
- Nelle issue il riepilogo datato distingue prove verificate, attività residue e limiti. I commenti/checkpoint storici sono evidenze, non istruzioni attuali: prima di agire ricontrollare `main`, PR e provider. Non chiudere issue trasferendo lavoro senza indicare esplicitamente issue destinazione e relativo criterio di accettazione.

## Architettura e prodotto
- Unica applicazione Cloudflare Workers + Static Assets + D1 SQL, progetto e risorse `piantee` e `piantee-db` nello stesso account Cloudflare di TheLogBook ma **mai** con dati, Worker, sessioni o secret condivisi.
- Unica autenticazione Kinde con email/password indipendenti da Cloudflare. **Un solo account admin**; self-signup da mantenere disabilitato nel tenant dedicato (verificare il provider per lo stato corrente); il Worker autorizza esclusivamente il `sub` dell'owner verificando token e sessione. Nessuna registrazione, inviti, ruoli o tabella utenti.
- Il frontend in `cloudflare/site/`, backend in `cloudflare/worker/`, migrazioni in `cloudflare/migrations/`. `cloudflare.config.ts`, `vite.config.mjs` e `scripts/assemble-cloudflare-output.mjs` sono i contratti di build; asset client solo da allowlist `scripts/build-cloudflare-site.mjs`, mai includere file server o segreti.
- Lo schema D1 contiene taxa, cultivar, lotti, esemplari, diario, pubblicazioni e prenotazioni permanenti dei codici. Preservare FK, `UNIQUE`/`CHECK`, trigger di pubblicazione, CAS/versioni, diario append-only e riservatezza dei dati privati. Il pubblico legge soltanto `public_catalog`. Le migration SQL versionano lo **schema** e non importano dati legacy; prima di una modifica dello schema confrontare il D1 reale con le migration e chiedere mandato distinto.
- Catalogo commerciale, non e-commerce: nessun checkout, carrello, prezzi, disponibilità o contatti inventati. UX Mobile First 320 CSS px; palette Forest 173B2D, Leaf 4D7951, Paper F7F8F3, Sage E3EADC, Gold C99C52. Foto autentiche.
- Non aggiungere servizi a pagamento, upgrade di piano, R2, Storage, Functions o nuove API senza autorizzazione specifica.
- **Fresh Start:** nessun import/compatibilità Firebase né runtime Firebase, Vercel o Cloudflare Access. La rimozione del codice non dimostra la cancellazione definitiva delle risorse legacy: verificarne lo stato datato nel [registro servizi](docs/operations/external-services-register.md). Non ripristinare né modificare servizi legacy senza mandato specifico.
- **Primo utilizzo:** nessuna migrazione di record dal legacy. La fotografia D1 vuoto è datata, non uno stato permanente; rileggerla dal provider prima dei collaudi. Non rendere backup/restore di dati inesistenti o dismissione Firebase prerequisiti per esplorare il gestionale. Prima di affidargli dati importanti non ricreabili, valutare il recupero dei **dati futuri** con CF-08 (#41). Ogni scrittura di collaudo sul D1 reale richiede un mandato specifico.

## Sicurezza e verifiche
- Niente credenziali reali, Kinde secret, token, cookie, password, JSON di service account o dati personali in Git, issue, PR e log. Cloudflare secrets e password si impostano nel provider.
- Chiudere tutte le API admin senza configurazione o sessione valida. Per scritture usare CSRF/origin, validazione stretta, binding SQL, atomicità, versionamento/CAS. Non bypassare fallimenti allargando accessi.
- Test: `npm run check`, `npm run build`, `npm test`, `npm run test:browser`, `npm run build:cloudflare:cf` e `npm run test:cloudflare` con Miniflare installato in CI. La Canonical Verification include CodeQL e gate integrati.
- Dopo uno squash merge **specificamente autorizzato**, il workflow su `main` verifica nuovamente lo SHA e pubblica il solo Worker Piantee se l'applicazione è cambiata; può saltare motivatamente il deploy per modifiche solo documentali. Controllare CI post-merge, esito di Publish, versione/asset e smoke, senza confondere merge e rilascio. Non applicare migrazioni o modifiche ai dati reali senza mandato specifico. Se il rilascio è bloccato, dichiararlo.
- Pubblicazione target `https://piantee.califano-ger.workers.dev` direttamente, senza sito dev pubblico. Non pubblicare un sito Hello World o un Worker incompleto; testare sito e autenticazione live dopo deploy.
- Remote Desktop Commander e Firecrawl disabilitati senza autorizzazione operativa esplicita in questa chat.

## Documenti
- [Contesto migrazione](docs/operations/cloudflare-migration-context.md)
- [Registro provider](docs/operations/external-services-register.md)
- [Schema D1](docs/architecture/cloudflare-data-model.md)
- [API](docs/architecture/cloudflare-api.md)
- [Sicurezza GitHub](docs/operations/github-security-runbook.md)
- [Servizi esterni](.agents/rules/external-services.md)
