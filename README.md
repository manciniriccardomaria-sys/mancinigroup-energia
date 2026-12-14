# Gestionale Energia Mancini Service

Gestionale web per la parte energia di Mancini Service, pubblicabile su GitHub Pages.

## Primo MVP

- Login con ruoli `admin`, `frontline`, `collaboratore` e `operativo`.
- Home operativa con upload file e pulsante preventivatore.
- Inserimento diretto di cliente e numero `POD/PDR` in pagina dedicata.
- Pagine dedicate per clienti, fonti, provvigioni e regole provvigionali.
- Pagina admin `Utenti` per creare accessi reali e collegarli alle fonti.
- Assegnazione obbligatoria alla `Fonte`.
- Fonti modificabili per tipo: `Collaboratore`, `Frontline`, `Sede MG`.
- Sedi gia presenti: `MG Corso`, `MG Berlinguer`, `MG Terlizzi`.
- Provvigioni modellate come maturato, pagato manuale e da pagare.
- Nell’area amministratore, avviso in cima a Provvigioni con fonti ancora da pagare, saldo residuo, primo mese non saldato, ultimo pagamento e scadenza trimestrale. Include fonti disattivate e mai pagate; i pagamenti coprono prima i mesi più vecchi e le previsioni restano escluse.
- Regole provvigionali versionate con data di validita.
- Andamento mese per mese di luce/gas, in validazione, bloccati e usciti.
- Nessuna dipendenza dal foglio `Preventivi`.
- Nessuna logica legata a `Distribuzione Provvigioni 2025`.

## Credenziali locali

In sviluppo (`pnpm dev`) e attivo un fallback locale con `.env.local`.

| Ruolo | Email | Password |
| --- | --- | --- |
| Admin | `manciniriccardomaria@gmail.com` | qualsiasi password non vuota in sviluppo |

## Avvio

```bash
pnpm install
pnpm dev
```

In produzione configurare:

```bash
NEXT_PUBLIC_FIREBASE_API_KEY=...
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=mancinigroup-energia.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=mancinigroup-energia
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=mancinigroup-energia.firebasestorage.app
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=235122307355
NEXT_PUBLIC_FIREBASE_APP_ID=...
```

La copia locale `.env.production.local` e ignorata da git e contiene la service account solo per gli script di seed/backup.
Non usare la service account nel deploy GitHub Pages.

Comandi utili:

```bash
pnpm firebase:login
pnpm firebase:deploy-rules
pnpm firebase:push-store -- --yes
pnpm firebase:backup
pnpm firebase:sync-access
pnpm build:pages
```

Per creare un accesso collaboratore completo (Firebase Auth, profilo gestionale e permessi sulla propria fonte):

```bash
pnpm firebase:create-user -- --email=nome@example.com --password='PasswordSicura' --name='Nome Cognome' --role=agent --sourceId=src_nome
```

Il valore interno `agent` resta invariato per compatibilita con i dati storici, ma nell'interfaccia e mostrato come `Collaboratore`.

## Dati

In sviluppo i dati vengono salvati in `localStorage`.
In produzione dati operativi e import finiscono in Firestore sotto `appData/{sezione}/items/{id}`.
I profili autorizzativi sono salvati in `appAccess/{firebaseUid}`; collaboratori e frontline possono leggere soltanto clienti, caricamenti, provvigioni personali e forecast collegati alla propria fonte. Le vecchie righe annuali senza mese/POD e i margini dell'agenzia non vengono esposti nei portali personali.

Gli upload vengono letti dal browser, importati subito e poi non conservati come file originale: restano metadati, righe importate, match, totali e storico upload.

La spiegazione funzionale e in `docs/COME_FUNZIONA.md`.
La checklist di go-live e in `docs/GO_LIVE.md`.

## Preventivi, ticket, offerte e pagamenti trimestrali

- **Preventivi salvati**: ricerca, filtro luce/gas, dettaglio, stampa e creazione di un nuovo preventivo dai dati archiviati. I nuovi preventivi conservano il calcolo originale; quelli storici mostrano i valori già salvati.
- **Preventivi da gestire**: richieste con nome e cognome manuali, bollette PDF/immagini, fonte, scadenza e note. Stati: Da preventivare, Preventivato, Inviato alla fonte e Convertito. Il salvataggio del calcolo passa a Preventivato senza nascondere la richiesta. La conversione (admin/operativo) richiede POD/PDR e fonte attiva, crea o collega il contratto e consente l’abbinamento dei caricamenti futuri. Nessuna riassegnazione automatica di contratti appartenenti ad altre fonti. Bollette fino a cinque per richiesta e 10 MB per file, conservate privatamente in `quoteBillFiles` con contenuto suddiviso in parti; in modalità locale in IndexedDB. Il backup include anche gli allegati. Le richieste restano in `pendingEnergyQuotes`; i profili personali vedono le proprie e la sede gestisce le conversioni.
- **Fisso**: confronta la bolletta attuale, anche variabile, con le offerte fisse attive e gli indici del catalogo corrente. Passando da Variabile a Fisso si mantengono i dati della bolletta. I preventivi Excel storici conservano il modello originale. Dettagli e differenze in `docs/PREVENTIVATORE_FISSO_EXCEL.md`; verifica con `pnpm test:fixed-excel` e `pnpm test:fixed-catalog`.
- **Navigazione**: box Home, Associa, Preventivi e Preventivatore (più grande e blu). Offerte, Fonti, Provvigioni, Regole e Utenti sono nel menu hamburger, secondo i permessi del ruolo. I collegamenti a pre-associa, clienti e ticket restano nelle pagine di gestione clienti.
- **Ticket clienti**: nome, cognome, POD/PDR, data apertura, problematica e stato (Aperta inizialmente, In lavorazione, Risolta, Chiusa). È possibile modificare i ticket e filtrarli per stato. I profili personali vedono soltanto i ticket della propria fonte.
- **Offerte**: admin e operativo possono aggiungere/modificare/attivare/disattivare tariffe. Il preventivatore usa solo offerte attive della fornitura e tipologia cliente selezionate. Prezzi fissi in €/kWh (luce) o €/Smc (gas); variabili PUN/PSV + spread, con PCV mensile e parametri provvigionali. Le condizioni iniziali del preventivatore sono mantenute come catalogo predefinito, con modifiche persistenti in `managedOffers`.
- **Provvigioni**: nella tabella mensile i mesi interamente saldati sono verdi e quelli ancora da saldare, anche parzialmente, sono arancioni. I pagamenti effettivi coprono prima i mesi più vecchi; le rettifiche negative valgono come crediti. Le previsioni future rimangono blu e non sono considerate da pagare. Il simbolo accanto alla fonte è stato rimosso.

Verifica funzionale: `pnpm test:operations`, `pnpm test:pending-quotes` e `pnpm test:quote-bills`. Prima di distribuire questa versione pubblicare anche le regole Firestore aggiornate, che autorizzano le raccolte `customerTickets`, `managedOffers`, `pendingEnergyQuotes` e `quoteBillFiles` (incluse le parti degli allegati).

## Provvigioni agenzia

La voce **Provvigioni agenzia** è riservata agli admin. Il simulatore confronta i livelli Alperia con le categorie MET e AGF Energy del prospetto Agenzie AGF 60. L’archivio collega i POD/PDR alle fonti esistenti e consente di partire da un preventivo salvato. Le pratiche conservano la tariffa usata e distinguono le stime dagli estratti, dagli incassi e dalle rettifiche registrate.

Il catalogo sta nella raccolta Firestore riservata agli admin. Il file di origine `data/agency-commission-catalog.json` è locale e ignorato da Git. Dopo aver pubblicato le regole Firestore aggiornate, carica il catalogo tramite `node scripts/seed-agency-commission-tariffs.mjs --apply`. Senza `--apply` lo script mostra il numero di tariffe.

## Calendario chiamate Energia

Disponibile in `/call-calendar/` per admin e operativo. Importa il report clienti con `Contraente` in A e `Iniz. Rapp.` in I: una chiamata per codice fiscale/P. IVA e data di inizio rapporto, programmata dopo due mesi di calendario (fine mese adattato), con sabato anticipato al venerdì e domenica spostata al lunedì. Tutte le fonti sono gestite nell'area operativa, senza la funzione “Aiuta altre fonti”.

La campagna **Benvenuto Mancini Energia** include le chiamate con data di calendario dal **10 dicembre 2026**, dopo lo spostamento delle scadenze del fine settimana. Le chiamate della campagna restano visibili nel giorno corrente se ancora aperte dopo la loro scadenza.

Il calendario include telefono cliccabile, ricerca, filtri per esito e fonte, arretrati visibili oggi, note, richiami con data e storico delle azioni. Le chiamate restano consultabili nella data originale, nelle date dei richiami e delle azioni. La reimportazione aggiorna i dati senza cancellare esiti, note o storico; le righe non più presenti nel report restano conservate. Righe senza identità fiscale o data valida vengono segnalate ed escluse; i clienti senza telefono rimangono visibili.

I dati risiedono nella raccolta privata `appData/energyCalls/items`, accessibile solo ad admin e operativo; nessun dato del report viene incluso nel bundle pubblico. Per importare da terminale, `node scripts/import-energy-calls.cjs '/percorso/report.xlsx'` mostra l'anteprima e `--apply` aggiorna con backup e verifica. `--replace --apply` sostituisce tutte le chiamate del calendario con quelle del report, azzerando esiti, note e richiami. Test: `pnpm test:energy-calls`.
