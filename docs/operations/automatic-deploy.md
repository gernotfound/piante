# Deployment automatico Piantee — procedura attiva

Il job `Publish Piantee production` parte solo su `main`, dopo Canonical Verification, e pubblica lo stesso Build Output già validato. Non è eseguito nelle PR. Il workflow può essere avviato anche manualmente su main per ritentare un rilascio. Le esecuzioni main sono serializzate; uno SHA ormai superato non viene pubblicato. Le modifiche esclusivamente documentali/test non pubblicano una nuova versione quando il commit della versione live è riconoscibile e i file applicativi coincidono; se la versione non è riconoscibile, o il sito è arretrato, il rilascio non viene saltato. Il comando manuale consente di ripetere un rilascio.

## Recupero o rotazione delle credenziali, solo se autorizzati

La configurazione del token dedicato e dell'environment è già stata verificata nella fotografia del [registro provider](external-services-register.md). **Non creare, revocare o sostituire token in uso** solo perché questa procedura viene consultata. Se la configurazione non è più valida, verificare prima l'effettivo guasto, i permessi minimi e il piano di ripristino; le operazioni seguenti sono condizionali e richiedono autorizzazione.

1. Cloudflare, **solo se manca o deve essere sostituito con autorizzazione**: creare un token **account-owned**, ruolo Workers Editor **limitato al singolo Worker esistente piantee**, non al prodotto Workers completo. Nessun privilegio su TheLogBook, dati D1, billing, IAM o altri servizi. Se l'interfaccia non offre questa granularità, fermarsi e non estendere i permessi.
2. GitHub → Settings → Environments → piantee-production: verificare che le deployment branches siano limitate a `main`; impostare o aggiornare **solo nell'ambito del recupero autorizzato** i secret `PIANTEE_CLOUDFLARE_API_TOKEN` e `PIANTEE_CLOUDFLARE_ACCOUNT_ID` (non incollare il token in chat, issue, file o log).
3. Dopo l'eventuale ripristino/rotazione autorizzata, eseguire il workflow Verifica codice su `main`. Verificare l'esito del job Publish (nuovo deployment oppure skip motivato), la corrispondenza tra versione live e commit applicativo e gli smoke test. Un errore di credenziali non prova una regressione del frontend.

Il rilascio usa `cf deploy --prebuilt --no-provision`, con ID D1 esistente e senza migrazioni o creazione di servizi. Non usa `--force`: un conflitto fra versioni ferma la pubblicazione. Il codice non conserva più un bypass per ripetere l'adozione iniziale della vecchia release API. Prima e dopo il deploy verifica i binding e il routing; dopo il deploy confronta i byte degli asset live e controlla catalogo pubblico e sessione anonima negata. Non legge i secret, non inserisce dati reali, non prova una sessione owner.

Il divieto di `--force` resta operativo; la causa della sua eccezione iniziale ormai conclusa è conservata nelle [decisioni di migrazione](cloudflare-migration-context.md). La versione effettivamente attiva, con SHA e prove, appartiene al [registro provider](external-services-register.md).

Il guard di rilascio blocca le modifiche a `cloudflare/migrations` rispetto alla baseline `1713e028576b7ae9c08dfebb12ccc4659f16a6dc` (schema v1/v2 letto dal provider il 30/11/2026). Aggiornare tale baseline solo dopo aver verificato lo schema effettivo e le migration autorizzate; non applicarle automaticamente. La CI post-merge e un deploy riuscito sono evidenze distinte. Se il rilascio fallisce, conservare l'esito e verificare la versione attiva prima di un nuovo tentativo; nessun rollback automatico dei dati. Non creare un secondo ambiente pubblico.

Riferimenti: [ruoli Workers](https://developers.cloudflare.com/workers/authorization/workers/), [Cloudflare CLI](https://developers.cloudflare.com/cf/projects/).
