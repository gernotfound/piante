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

Usare immagini autentiche del singolo esemplare, soltanto da URL HTTPS confermati dall'owner; in assenza di una foto, mostrare uno stato testuale onesto. Il catalogo usa font di sistema per il testo e Georgia per i titoli; il gestionale usa font di sistema anche nei titoli per privilegiare scansione e densità informativa. Non attribuire automaticamente caratteristiche varietali ai semenzali.

## Comportamento da preservare

- Progettare a partire da **320 CSS px**; nessun overflow orizzontale, input leggibili (16 px), aree di tocco generalmente di almeno 44 px, gestione della safe area e preferenza per il movimento ridotto. Verificare zoom, rotazione, tastiera virtuale e schermi bassi.
- **Layout implementato (riconfermare in CSS/HTML se cambiano):** catalogo a una colonna, due da 600 px e tre da 1000 px; filtri orizzontali da 760 px. Il gestionale ha Panoramica, Inventario e Aggiungi nella barra inferiore mobile e nella sidebar da 1000 px; Esci è separato dalle operazioni principali. Inventario include piante, specie/cultivar, lotti, ubicazioni e contenitori, una lista leggibile, stato di pubblicazione degli esemplari e, su desktop, una scheda dettaglio affiancata alla lista; su mobile il dettaglio aperto precede l'elenco. Le azioni rapide aprono le sezioni esistenti senza duplicare i moduli.
- I moduli di creazione sono separati e restano montati al cambio di tipo; i filtri delle piante si applicano esplicitamente all'intero inventario D1, prima della paginazione. Le altre anagrafiche filtrano ancora le pagine caricate. Le bozze dei filtri restano separate dai filtri applicati; in caso di errore si conservano i risultati precedenti. Gli aggiornamenti dopo le scritture ricaricano i dati senza sostituire i moduli aperti o le bozze dei filtri. La panoramica effettua letture API limitate e indica se i conteggi sono parziali. La modifica delle cultivar riguarda nome, caratteristiche del frutto, impollinazione, temperatura minima, note sul freddo e relativa fonte: l'API privata espone tutti questi campi. Un valore numerico pari a zero non va confuso con un valore assente.
- Il catalogo legge solo `public_catalog`: ricerca testuale, categoria, impollinazione dichiarata e soglia indicativa di freddo si applicano al submit, non mentre l'utente digita. I filtri **applicati** vivono nell'URL e sopravvivono ad avanti/indietro; i campi **non applicati** non devono essere sovrascritti dalle risposte asincrone.
- Schede pubbliche con codice esemplare e dati ammessi dalla vista SQL; note interne, lotti e diario non sono pubblicabili. La lista vuota è un risultato valido; errori D1/API richiedono un messaggio distinto e il comando per riprovare.
- Nell'area admin, Kinde verifica l'unico proprietario lato Worker. La creazione/modifica di taxa, cultivar, piante e lotti usa API D1 con validazioni e versioni/CAS quando previste; il diario è append-only. Su conflitto o errore conservare i dati compilati, senza azzerare i moduli né eseguire cancellazioni distruttive. La creazione di una pianta richiede liste cultivar e lotti valide per la specie selezionata: un errore di lettura non equivale a una lista vuota; riprovare conservando la bozza. Confermare le scritture soltanto con una ricevuta coerente con il contratto API; in caso di esito incerto controllare inventario/diario prima di riprovare. L'UUID POST pendente può sopravvivere al reload della stessa scheda (sessionStorage; nessun contenuto privato salvato); prima di riprovare una creazione dopo reload l'UI chiede conferma che sia la **stessa operazione**, perché dati identici potrebbero ricevere un vecchio 201. Lo scarto dell'UUID richiede una verifica e una conferma esplicite, senza dedurre che il primo tentativo sia fallito. Un refresh del diario non deve cancellare gli eventi già osservati prima di una risposta valida.
- I link dell'intestazione verso il catalogo non devono interrompere salvataggi o logout; prima di lasciare la scheda con bozze di creazione o modifica chiedono conferma. La protezione riguarda la navigazione interna: chiusura o ricarica del browser non garantiscono la conservazione dei campi privati.
- Le misurazioni sono registrazioni private datate, con unità esplicite; lo storico è caricato su richiesta per non rallentare la scheda. Un valore zero non equivale a un campo vuoto. La conferma usa la ricevuta numerica e l'UUID del tentativo, senza sovrascrivere osservazioni precedenti. Una correzione esplicita usa la versione della registrazione e conserva la bozza in caso di conflitto. I grafici rappresentano soltanto misure caricate e non inferiscono un ordine intra-giornaliero.
- Le ubicazioni e i contenitori hanno schede indipendenti. Le associazioni e gli spostamenti si caricano su richiesta; le scelte di ubicazione mostrano il percorso gerarchico e non vengono sostituite da liste parziali o fallite. Non si deduce una collocazione storica dall'ubicazione attuale di un vaso.
- Il ciclo di vita e gli interventi hanno tipi selezionabili e moduli specifici, campi numerici con unità e filtro dello storico. La semina resta nella scheda/lotto e i rinvasi nello storico collocazioni. Le note libere non sostituiscono le quantità o le osservazioni strutturate. Registrare la morte non cancella l'esemplare né modifica automaticamente la pubblicazione.
- Le navigazioni mobile/desktop e l'editor devono restare usabili senza hover, anche con campi lunghi e moduli in corso. Nessun autosalvataggio o eliminazione non implementata; nessuna garanzia sui browser obsoleti.

## Verifiche

I test browser isolati del [workflow](../../.github/workflows/ci.yml) coprono alcune viewport (320–1440 CSS px) e regressioni di zoom/overflow; **non** equivalgono a Safari/iOS fisico, screen reader, sessioni Kinde reali o CRUD Production. Per il collaudo UX seguire la [#42](https://github.com/gernotfound/piante/issues/42), inclusi viewport 320/360/390/430/768/1024/1440, zoom, tastiera, rotazione, safe area, bozze, errori, URL e touch; dichiarare i controlli non eseguiti.
