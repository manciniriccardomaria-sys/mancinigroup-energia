"use client";

import { useRef, useState } from "react";
import { Check, FileText, PenLine, Undo2, Upload } from "lucide-react";
import { MAX_BILL_BYTES, readQuoteBill } from "@/lib/quote-bill-files";
import { readBillPdf } from "@/lib/quote-bill-pdf";
import { parseQuoteBill, type ParsedBill } from "@/lib/quote-bill-parser";
import type { EnergyQuoteInput, QuoteOfferResult } from "@/lib/quote-calculator";
import type { QuoteBillAttachment } from "@/lib/types";
import { formatEuro } from "@/lib/normalize";
import { quoteOfferDisplayName } from "@/lib/quote-presentation";
import styles from "./quote-bill-mode.module.css";

type Props = {
  automatic: boolean;
  onMode: (automatic: boolean) => void;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  attachments?: QuoteBillAttachment[];
  onImport: (bill: ParsedBill) => void;
  onUndo: () => void;
  bill?: ParsedBill;
  input: EnergyQuoteInput;
  profileConfirmed: boolean;
  onProfile: (value: "RES" | "BUS") => void;
  missing: string[];
  ranking?: { offers: QuoteOfferResult[]; message: string };
  selected?: string;
  onSelect: (offer: QuoteOfferResult) => void;
};

export function QuoteBillMode({ automatic, onMode, busy, onBusy, attachments, onImport, onUndo,
  bill, input, profileConfirmed, onProfile, missing, ranking, selected, onSelect }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const light = input.commodity === "luce";
  const zeroConsumption = automatic && bill?.billed === 0;
  const pdfs = attachments?.filter(file => /\.pdf$/i.test(file.originalName));
  async function load(source: File | QuoteBillAttachment) {
    setError("");
    onBusy(true);
    try {
      const file = source instanceof File ? source : await readQuoteBill(source);
      if (source instanceof File && !/\.pdf$/i.test(source.name)) throw new Error("Seleziona un file PDF.");
      if (!file.size || file.size > MAX_BILL_BYTES) throw new Error("Scegli un PDF non vuoto di massimo 10 MB.");
      const header = await file.slice(0, 1024).text();
      if (!header.includes("%PDF-")) throw new Error("Il file non è un PDF valido.");
      onImport(parseQuoteBill(await readBillPdf(file)));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Lettura non riuscita.");
    } finally {
      onBusy(false);
    }
  }

  return <section className={`${styles.panel} print-hidden`} aria-label="Modalità preventivo">
    <div className={styles.row}>
      <div className={styles.toggle} role="group" aria-label="Modalità di compilazione">
        <button type="button" aria-pressed={automatic} disabled={busy} onClick={() => onMode(true)}><FileText size={16}/> Automatica</button>
        <button type="button" aria-pressed={!automatic} disabled={busy} onClick={() => { setError(""); onMode(false); }}><PenLine size={16}/> Manuale</button>
      </div>
      {automatic && <>
        <input ref={picker} type="file" accept=".pdf,application/pdf" hidden aria-label="Bolletta PDF" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void load(file);
        }}/>
        <button type="button" className={styles.upload} onClick={() => picker.current?.click()} disabled={busy}>
          <Upload size={17}/> {busy ? "Lettura in corso…" : bill ? "Cambia bolletta" : "Carica bolletta"}
        </button>
        {bill && <button className="secondary-button" type="button" disabled={busy} onClick={() => {setError(""); onUndo();}}>
          <Undo2 size={15}/> Annulla importazione
        </button>}
      </>}
    </div>
    {automatic && <>
      {!bill && <p>Carica il PDF originale di una sola fornitura per vedere le offerte consigliate. Testo selezionabile, massimo 10 MB. Lettura sul dispositivo, senza IA.</p>}
      {Boolean(pdfs?.length) && <div className={styles.row}>{pdfs?.map(file =>
        <button key={file.id} className="secondary-button" type="button" disabled={busy} onClick={() => void load(file)}>Leggi allegato · {file.originalName}</button>)}</div>}
      {error && <p role="alert" className={styles.error}>{error} {bill && "Restano i dati della bolletta precedente."}</p>}
      {bill && !busy && <>
        <div className={styles.row} role="status">
          <strong>{light ? "Luce" : "Gas"} · {profileConfirmed ? input.customerType === "RES" ? "Residenziale" : "Business" : "Tipo cliente da confermare"}</strong>
          {bill.months.length > 0 && <span>{bill.months.map(({ key }) => key.split("-").reverse().join("/")).join(" – ")}</span>}
          {bill.billed !== undefined && <span>Totale in bolletta {bill.billed.toLocaleString("it-IT")} {bill.commodity === "luce" ? "kWh" : "Smc"}</span>}
          {bill.lightLossMode && <span>{bill.lightLossMode === "bassa" ? "Bassa tensione" : "Media/alta tensione"}</span>}
          {!zeroConsumption && bill.price !== undefined && <span>Vendita {bill.price.toLocaleString("it-IT", { maximumFractionDigits: 8 })} €/{light ? "kWh" : "Smc"}</span>}
          {bill.pcv !== undefined && <span>Quota fissa {formatEuro(bill.pcv)}/mese</span>}
          {!profileConfirmed && <>
            <button type="button" className="secondary-button" onClick={() => onProfile("RES")}>Residenziale</button>
            <button type="button" className="secondary-button" onClick={() => onProfile("BUS")}>Business</button>
          </>}
        </div>
        {zeroConsumption && <p role="status" className={styles.warning}>
          Con consumi fatturati pari a zero non è possibile stimare il risparmio.
          {" "}Seleziona «Cambia bolletta» e carica una fattura della stessa fornitura con consumi maggiori di zero.
        </p>}
        {!zeroConsumption && profileConfirmed && <p>Prima di salvare, controlla i dati e l’anagrafica.
          {light && !bill.lightLossMode && " Verifica la tensione."}
          {light && " Verifica il tipo di contatore per le offerte che lo richiedono."}
          {!light && !bill.pcs && " PCS non letto. Verifica il valore di riferimento nelle offerte che lo usano."}
        </p>}
      </>}
    </>}
    {bill && !busy && !zeroConsumption && Boolean(missing.length) && <p role="status" className={styles.warning}>Da completare · {missing.join(", ")}</p>}
    {automatic && !busy && ranking && <div className={styles.results}>
      <h3>Offerte consigliate</h3>
      {ranking.message ? <p>{ranking.message}</p> : <>
        <p>Fisso e variabile in ordine di risparmio annuo stimato. Gli indici del periodo restano costanti nella stima.</p>
        <div className={styles.offers}>
          {ranking.offers.map(offer => <button type="button" key={offer.code} aria-pressed={selected === offer.code} onClick={() => onSelect(offer)}>
            <span>{offer.pricingType === "fixed" ? "Fisso" : "Variabile"} · {selected === offer.code ? <><Check size={14}/> Selezionata</> : "Scegli"}</span>
            <strong>{quoteOfferDisplayName(offer)}</strong>
            <b>{formatEuro(offer.annualSaving)} / anno</b>
          </button>)}
        </div>
      </>}
    </div>}
  </section>;
}
