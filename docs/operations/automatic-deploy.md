# Deployment automatico Piantee — procedura attiva

Il job `Publish Piantee production` parte solo su `main`, dopo Canonical Verification, e pubblica lo stesso Build Output già validato. Non è eseguito nelle PR. Il workflow può essere avviato anche manualmente su main per ritentare un rilascio. Le esecuzioni main sono serializzate; uno SHA ormai superato non viene pubblicato. Le modifiche esclusivamente documentali/test non pubblicano una nuova versione quando il commit della versione live è riconoscibile e i file applicativi coincidono; se la versione non è riconoscibile, o il sito è arretrato, il rilascio non viene saltato. Il comando manuale consente di ripetere un rilascio.

## Configurazione iniziale e recupero credenziali

1. Cloudflare: creare un token **account-owned**, ruolo Workers Editor **limitato al singolo Worker esistente piantee**, non al prodotto Workers completo. Nessun privilegio su TheLogBook, dati D1, billing, IAM o altri servizi. Se l'interfaccia non offre questa granularità, fermarsi e non estendere i permessi.
2. GitHub → Settings → Environments → piantee-production: limitare le deployment branches a `main`. Impostare i secret `PIANTEE_CLOUDFLARE_API_TOKEN` e `PIANTEE_CLOUDFLARE_ACCOUNT_ID` (non incollare il token in chat, issue, file o log).
3. Eseguire il workflow Verifica codice su main. Verificare che il job di pubblicazione riesca, che la versione Cloudflare sia quella del commit e che gli smoke test siano verdi. Un errore di credenziali non prova una regressione del frontend.

Il rilascio usa `cf deploy --prebuilt --no-provision`, con ID D1 esistente e senza migrazioni o creazione di servizi. Non usa `--force`: un conflitto fra versioni ferma la pubblicazione. Il codice non conserva più un bypass per ripetere l'adozione iniziale della vecchia release API. Prima e dopo il deploy verifica i binding e il routing; dopo il deploy confronta i byte degli asset live e controlla catalogo pubblico e sessione anonima negata. Non legge i secret, non inserisce dati reali, non prova una sessione owner.

**Adozione completata il 04/12/2026:** [PR #81](https://github.com/gernotfound/piante/pull/81), squash SHA `b55a5783a3f75f5b05384029a46ddddc5a9838a1`, [CI post-merge #47431055151](https://github.com/gernotfound/piante/actions/runs/47431055151) verde. L'uso condizionato di `--force` ha consentito soltanto il passaggio da Script API alla CLI, con v7 storica riconosciuta. Read-back Cloudflare: versione `c12b8d5b-2faa-42fb-b7d4-45b121c8f28b` attiva al 100%, binding D1/Kinde e dominio invariati; smoke positivo. Il login Kinde autenticato non è stato verificato nuovamente in quel rilascio.

Il guard di rilascio blocca le modifiche a `cloudflare/migrations` rispetto alla baseline `1713e028576b7ae9c08dfebb12ccc4659f16a6dc` (schema v1/v2 letto dal provider il 30/11/2026). Aggiornare tale baseline solo dopo aver verificato lo schema effettivo e le migration autorizzate; non applicarle automaticamente. La CI post-merge e un deploy riuscito sono evidenze distinte. Se il rilascio fallisce, conservare l'esito e verificare la versione attiva prima di un nuovo tentativo; nessun rollback automatico dei dati. Non creare un secondo ambiente pubblico.

Riferimenti: [ruoli Workers](https://developers.cloudflare.com/workers/authorization/workers/), [Cloudflare CLI](https://developers.cloudflare.com/cf/projects/).
