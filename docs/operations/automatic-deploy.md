# Deployment automatico Piantee — configurazione iniziale

Il job `Publish Piantee production` parte solo su `main`, dopo Canonical Verification, e pubblica lo stesso Build Output già validato. Non è eseguito nelle PR. Il workflow può essere avviato anche manualmente su main per ritentare un rilascio. Le esecuzioni main sono serializzate; uno SHA ormai superato non viene pubblicato. Le modifiche esclusivamente documentali/test non pubblicano una nuova versione quando il commit della versione live è riconoscibile e i file applicativi coincidono; se la versione non è riconoscibile, o il sito è arretrato, il rilascio non viene saltato. Il comando manuale consente di ripetere un rilascio.

## Abilitazione una tantum, a cura dell'owner

1. Cloudflare: creare un token **account-owned**, ruolo Workers Editor **limitato al singolo Worker esistente piantee**, non al prodotto Workers completo. Nessun privilegio su TheLogBook, dati D1, billing, IAM o altri servizi. Se l'interfaccia non offre questa granularità, fermarsi e non estendere i permessi.
2. GitHub → Settings → Environments → piantee-production: limitare le deployment branches a `main`. Impostare i secret `PIANTEE_CLOUDFLARE_API_TOKEN` e `PIANTEE_CLOUDFLARE_ACCOUNT_ID` (non incollare il token in chat, issue, file o log).
3. Eseguire il workflow Verifica codice su main. Verificare che il job di pubblicazione riesca, che la versione Cloudflare sia quella del commit e che gli smoke test siano verdi. Un errore di credenziali non prova una regressione del frontend.

Il rilascio usa `cf deploy --prebuilt --no-provision`, con identificativo D1 esistente esplicito, non applica migration, non crea Worker o database e non forza deployment in conflitto. Prima e dopo verifica solo metadati dei binding e configurazione del Worker; dopo il deploy confronta i byte degli asset live con il pacchetto e verifica catalogo pubblico e sessione anonima negata. Non legge valori secret, non inserisce dati reali, non prova una sessione owner. Il primo deploy richiede collaudo osservato della CI e conferma che il login Kinde resti funzionante.

Il guard di rilascio blocca le modifiche a `cloudflare/migrations` rispetto alla baseline `1713e028576b7ae9c08dfebb12ccc4659f16a6dc` (schema v1/v2 letto dal provider il 30/11/2026). Aggiornare tale baseline solo dopo aver verificato lo schema effettivo e le migration autorizzate; non applicarle automaticamente. La CI post-merge e un deploy riuscito sono evidenze distinte. Se il rilascio fallisce, conservare l'esito e verificare la versione attiva prima di un nuovo tentativo; nessun rollback automatico dei dati. Non creare un secondo ambiente pubblico.

Riferimenti: [ruoli Workers](https://developers.cloudflare.com/workers/authorization/workers/), [Cloudflare CLI](https://developers.cloudflare.com/cf/projects/).
