# Piantee — linee guida Mobile First

**Prodotto:** catalogo botanico commerciale e gestionale privato, senza checkout, pagamenti, prezzi o disponibilità inventati. I valori non confermati e i recapiti non verificati non si mostrano. La fonte di verità del layout effettivamente implementato è `cloudflare/site/`.

## Identità visiva

| Ruolo | Colore |
| --- | --- |
| Forest, primario | `#173B2D` |
| Leaf, secondario | `#4D7951` |
| Paper, sfondo | `#F7F8F3` |
| Sage, tenue | `#E3EADC` |
| Gold, accento | `#C99C52` |

Usare immagini autentiche del singolo esemplare, soltanto da URL HTTPS confermati dall'owner; in assenza di una foto, mostrare uno stato testuale onesto. Il CSS attuale usa font di sistema per il testo e Georgia come serif per i titoli, con fallback. Non attribuire automaticamente caratteristiche varietali ai semenzali.

## Comportamento da preservare

- Progettare a partire da **320 CSS px**; nessun overflow orizzontale, input leggibili (16 px), aree di tocco generalmente di almeno 44 px, gestione della safe area e preferenza per il movimento ridotto. Verificare zoom, rotazione, tastiera virtuale e schermi bassi.
- **Layout implementato (riconfermare in CSS/HTML se cambiano):** catalogo a una colonna, due da 600 px e tre da 1000 px; filtri orizzontali da 760 px. Il gestionale ha Panoramica, Inventario, Aggiungi e logout nella navigazione inferiore mobile e laterale da 1000 px. Inventario include piante, specie/cultivar e lotti.
- I moduli di creazione sono separati e restano montati al cambio di tipo; filtri e ordinamento dell'inventario operano **solo sulle pagine già caricate**. La panoramica effettua letture API limitate e indica se i conteggi sono parziali. La modifica delle cultivar riguarda nome, caratteristiche del frutto, impollinazione, temperatura minima, note sul freddo e relativa fonte: l'API privata espone tutti questi campi. Un valore numerico pari a zero non va confuso con un valore assente.
- Il catalogo legge solo `public_catalog`: ricerca testuale, categoria e filtro di impollinazione dichiarata si applicano al submit, non mentre l'utente digita. I filtri **applicati** vivono nell'URL e sopravvivono ad avanti/indietro; i campi **non applicati** non devono essere sovrascritti dalle risposte asincrone.
- Schede pubbliche con codice esemplare e dati ammessi dalla vista SQL; note interne, lotti e diario non sono pubblicabili. La lista vuota è un risultato valido; errori D1/API richiedono un messaggio distinto e il comando per riprovare.
- Nell'area admin, Kinde verifica l'unico proprietario lato Worker. La creazione/modifica di taxa, cultivar, piante e lotti usa API D1 con validazioni e versioni/CAS quando previste; il diario è append-only. Su conflitto o errore conservare i dati compilati, senza azzerare i moduli né eseguire cancellazioni distruttive. La creazione di una pianta richiede liste cultivar e lotti valide per la specie selezionata: un errore di lettura non equivale a una lista vuota; riprovare conservando la bozza. Confermare le scritture soltanto con una ricevuta coerente con il contratto API; in caso di esito incerto controllare inventario/diario prima di riprovare. Un refresh del diario non deve cancellare gli eventi già osservati prima di una risposta valida.
- Le navigazioni mobile/desktop e l'editor devono restare usabili senza hover, anche con campi lunghi e moduli in corso. Nessun autosalvataggio; non promettere percorsi di eliminazione non implementati. Verificare zoom 200%, tastiera virtuale, rotazione, safe area e tecnologie assistive su dispositivi fisici; nessuna garanzia sui browser obsoleti.

## Verifiche

I test browser isolati in CI verificano viewport da 320 a 1440 CSS px e alcune regressioni del catalogo e dell'area privata; la [PR #100](https://github.com/gernotfound/piante/pull/100) ha corretto un overflow della testata pubblica su Chrome emulato a 320 CSS px con testo 200%, anche in rotazione simulata. I gate obbligatori sono nel [workflow](../../.github/workflows/ci.yml). Queste prove non equivalgono a Safari/iOS fisico, screen reader, login Kinde reale o scritture D1 live.

Prima di dichiarare conclusa una release UX: controllare visivamente almeno 320/360/390/430/768/1024/1440 px, zoom e tastiera, menu, moduli con dati non salvati, pagina vuota/errore, filtro URL, login/logout e interazioni touch. Dichiarare esplicitamente qualsiasi controllo non svolto.
