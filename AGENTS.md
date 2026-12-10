# Piantee — istruzioni operative

Repository pubblico `gernotfound/piante`; catalogo pubblico e gestionale privato, un solo amministratore. Il proprietario decide prodotto/UX; l'AI verifica e risolve aspetti tecnici.

## Procedura per le AI: verifica e intervento
1. **Stato reale:** leggere SHA remoto di `main`, branch/PR pertinenti, questo file e le regole `.agents/rules/`. Esaminare il codice coinvolto, i chiamanti, contratti, test, workflow e configurazioni prima di progettare una modifica; se `main` avanza, valutarne il delta. Lo storico non sostituisce le prove correnti.
2. **Ambito e rischio:** classificare STANDARD (es. documenti/UI non sensibile), SENSITIVE (es. modifiche contrattuali non critiche) o CRITICAL (autenticazione, dati privati, D1, **pubblicazione**, sicurezza o perdita dati). Nei casi critici verificare failure mode, concorrenza, recupero, effetti collaterali e compatibilità dei dati; distinguere fatti dimostrati e ipotesi.
3. **Autorizzazioni e branch:** analisi = **sola lettura**. Per implementare usare **un solo branch attivo per chat** oltre a `main`: riutilizzare branch/PR pertinenti o partire dal `main` remoto; non crearne altri per fasi o documentazione. Riallineare lo stesso branch se `main` avanza e ripetere i gate. Non intervenire sui branch di altre chat senza mandato. PR draft durante i controlli; mai push diretto a `main`, bypass o azioni distruttive/irreversibili senza mandato specifico. Chiedere soltanto decisioni di prodotto/UX, autorizzazioni mancanti o blocchi esterni.
4. **Candidato:** diff minimo, regressioni proporzionate al rischio e test fedeli ai contratti reali; nessun refactoring accessorio. Verificare lo **SHA esatto** e i gate richiesti. Ogni nuovo commit invalida i test precedenti. Un test locale, la CI, il merge, il deploy e uno smoke live sono evidenze distinte.
5. **Integrazione e chiusura:** squash merge **solo autorizzato** e con gate verdi, base aggiornata e discussioni risolte. Dopo il merge verificare nuovo SHA `main`, CI post-merge, esito di Publish (deploy o skip motivato) e, se pubblicato, read-back/smoke. Non dichiarare completate prove owner/CRUD o runtime mai effettuate. Segnalare blocchi e rischi residui.

**Fonti:** GitHub per repository/CI; Cloudflare e Kinde per stato live. Il [registro servizi](docs/operations/external-services-register.md) conserva prove **datate**; i corpi delle issue aperte sono le checklist correnti, i commenti sono storico, non mandati. Aggiornare soltanto le fonti pertinenti quando cambiano i fatti; non replicare checkpoint.

**Issue:** seguire il [template operativo](.github/ISSUE_TEMPLATE/attivita.md). Una sola issue responsabile per attività; l'EPIC coordina per link. Distinguere implementazione, test, merge, pubblicazione, runtime e accettazione; spuntare solo prove realmente svolte. Riassumere le evidenze determinanti, indicare blocchi/condizioni di sblocco o riattivazione. In caso di contraddizioni verificare i fatti, non rieseguire mandati storici. Non chiudere trasferendo lavoro senza destinazione e criteri. Non eliminare prove utili né produrre report intermedi in Git. Etichette coerenti con priorità, rischio e azioni esterne, non stati presunti.

## Architettura e prodotto
- Unica applicazione Cloudflare Workers + Static Assets + D1 SQL, progetto e risorse `piantee` e `piantee-db` nello stesso account Cloudflare di TheLogBook ma **mai** con dati, Worker, sessioni o secret condivisi.
- Unica autenticazione Kinde con email/password indipendenti da Cloudflare. **Un solo account admin**; self-signup da mantenere disabilitato nel tenant dedicato (verificare il provider per lo stato corrente); il Worker autorizza esclusivamente il `sub` dell'owner verificando token e sessione. Nessuna registrazione, inviti, ruoli o tabella utenti.
- Il frontend in `cloudflare/site/`, backend in `cloudflare/worker/`, migrazioni in `cloudflare/migrations/`. `cloudflare.config.ts`, `vite.config.mjs` e `scripts/assemble-cloudflare-output.mjs` sono i contratti di build; asset client solo da allowlist `scripts/build-cloudflare-site.mjs`, mai includere file server o segreti.
- Preservare FK, vincoli SQL, prenotazione permanente dei codici, CAS/versioni, diario append-only e isolamento dei campi privati: il pubblico legge solo `public_catalog`. La sequenza SQL esistente definisce lo schema senza importare record. Prima di cambiarla verificare il D1 reale, gli effetti sui dati e il mandato distinto per applicarla. Contratti nel [modello dati](docs/architecture/cloudflare-data-model.md).
- Catalogo commerciale, non e-commerce: nessun checkout, carrello, prezzi, disponibilità o contatti inventati. UX Mobile First 320 CSS px, foto autentiche e palette nel [contratto di design](docs/design/mobile-first.md).
- Non attivare nuovi servizi esterni o API dei provider, storage separato, R2, altri runtime, upgrade di piano o funzionalità a pagamento senza autorizzazione specifica. Questo non vieta gli endpoint applicativi necessari al lavoro autorizzato.
- **Fresh Start:** nessuna importazione o compatibilità con utenti, record o codici precedenti. Non riattivare stack o workflow dismessi né creare servizi alternativi senza mandato.
- **Primo utilizzo:** prima dei collaudi ricontrollare lo stato D1 dal provider. La protezione dei dati futuri segue [#41](https://github.com/gernotfound/piante/issues/41): non blocca l'esplorazione con dati ricreabili, ma va completata prima dei dati non ricreabili. Ogni intervento dell'AI che scrive sul D1 reale richiede mandato specifico; il normale uso del gestionale da parte dell'owner resta consentito.

## Sicurezza, dati reali e verifiche
- Niente credenziali reali, Kinde secret, token, cookie, password, chiavi private o dati personali in Git, issue, PR e log. Cloudflare secrets e password si impostano nel provider.
- Chiudere tutte le API admin senza configurazione, sessione firmata valida e registro D1 confermato. Non riattivare sessioni revocate mediante cache, replica obsoleta, rollback o restore. Per scritture usare CSRF/origin, validazione stretta, binding SQL, atomicità, versionamento/CAS. Non bypassare fallimenti allargando accessi.
- Il [workflow CI](.github/workflows/ci.yml) è la fonte dei gate obbligatori (sintassi, build, test unitari, browser, workerd/D1, package, CodeQL e Canonical Verification). Test e fixture isolati: non alterare dati reali per simulare prove. Actions fissate a SHA, permessi minimi, `persist-credentials: false` nei checkout e CodeQL `security-extended`; non indebolire i controlli.
- Il workflow su `main` pubblica soltanto il Worker Piantee dopo i gate, saltando motivatamente il deploy se l'applicazione live è invariata. Le migrazioni D1 e le scritture Production **non sono implicite** nel merge: richiedono mandato distinto. Per condizioni, verifica del pacchetto e recupero seguire [procedura deployment](docs/operations/automatic-deploy.md); dichiarare eventuali blocchi.
- Target `https://piantee.califano-ger.workers.dev`, nessun sito dev pubblico o Worker incompleto. I collaudi owner reali seguono le issue di accettazione.
- Remote Desktop Commander e Firecrawl **non autorizzati per default**: usarli solo con autorizzazione operativa esplicita in questa chat, e soltanto se necessari. Non inferire il permesso da altri lavori o citazioni.

## Documenti di riferimento
- [Indice e responsabilità delle fonti](docs/README.md)
- [Stato provider datato](docs/operations/external-services-register.md)
- [Regole dei servizi esterni](.agents/rules/external-services.md)
- [Procedura di deployment](docs/operations/automatic-deploy.md)
