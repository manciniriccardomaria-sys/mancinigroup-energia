"use client";

import { useState, type FormEvent } from "react";
import { ClipboardList, Tags } from "lucide-react";
import { lightLossesForOffer, type LightLossConfiguration, type ManagedOffer } from "@/lib/offers";
import type { Customer, CustomerTicket, SessionUser, StoreData } from "@/lib/types";
import { formatDate, formatEuro, normalizePodPdr } from "@/lib/normalize";
import { isPersonalUser } from "@/lib/view-model";
import { ticketProblems, ticketCustomerDefaults } from "@/lib/customer-tickets";
import { alperiaPriceLabel } from "@/lib/alperia-calculator";
import { offerPriceLabel, metMonthlyPcv } from "@/lib/met-calculator";

type Props = { store: StoreData; user: SessionUser; mutateStore: (change: (draft: StoreData) => void, message: string) => Promise<boolean> };
const statuses: Record<CustomerTicket["status"], string> = { aperta: "Aperta", in_lavorazione: "In lavorazione", risolta: "Risolta", chiusa: "Chiusa" };
const dateToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date());
const lossComponents: { key: keyof LightLossConfiguration; label: string }[] = [
  { key: "punMono", label: "PUN monorario" },
  { key: "punBands", label: "PUN per fasce" },
  { key: "spread", label: "Spread" },
  { key: "fixedPrice", label: "Prezzo fisso" },
  { key: "dispatching", label: "Dispacciamento" },
  { key: "capacity", label: "Corrispettivo capacità" }
];

export function TicketsView({ store, user, mutateStore, initialCustomer, onClearInitialCustomer }: Props & { initialCustomer?: Customer; onClearInitialCustomer: () => void }) {
  const [editing, setEditing] = useState<CustomerTicket>();
  const defaults = initialCustomer && !editing ? ticketCustomerDefaults(initialCustomer) : undefined;
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("tutti");
  const [error, setError] = useState("");
  const tickets = store.customerTickets.filter((ticket) => (!isPersonalUser(user) || ticket.sourceId === user.sourceId)
    && (status === "tutti" || ticket.status === status)
    && `${ticket.firstName} ${ticket.lastName} ${ticket.podPdr} ${ticket.problem} ${ticket.notes ?? ""}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    if (!["firstName", "lastName", "podPdr", "openedAt", "problem"].every((key) => value(key))) {
      setError("Compila tutti i campi obbligatori."); return;
    }
    if (!ticketProblems.some((problem) => problem === value("problem")) && value("problem") !== editing?.problem) {
      setError("Seleziona una problematica / richiesta valida."); return;
    }
    const timestamp = new Date().toISOString();
    const ticket: CustomerTicket = { id: editing?.id ?? crypto.randomUUID(), customerId: editing ? editing.customerId : initialCustomer?.id, notes: value("notes") || undefined, firstName: value("firstName"), lastName: value("lastName"),
      podPdr: normalizePodPdr(value("podPdr")), openedAt: value("openedAt"), problem: value("problem"), status: value("status") as CustomerTicket["status"],
      sourceId: isPersonalUser(user) ? user.sourceId : value("sourceId") || undefined,
      createdBy: editing?.createdBy ?? user.id, createdAt: editing?.createdAt ?? timestamp, updatedAt: timestamp };
    const success = await mutateStore((draft) => {
      const index = draft.customerTickets.findIndex((item) => item.id === ticket.id);
      if (index >= 0) draft.customerTickets[index] = ticket; else draft.customerTickets.unshift(ticket);
    }, editing ? "Ticket aggiornato." : "Ticket aperto.");
    if (success) { setEditing(undefined); form.reset(); setError(""); onClearInitialCustomer(); }
  }
  return <>
    <section className="panel"><div className="panel-heading"><h2>{editing ? "Modifica ticket" : "Apri una problematica cliente"}</h2><ClipboardList /></div>
      {initialCustomer && !editing && <p className="muted-text">Dati precompilati da Clienti: {initialCustomer.name}. Puoi correggere nome e cognome prima di aprire il ticket.</p>}
      <form key={editing?.id ?? initialCustomer?.id ?? "new"} className="form-grid compact" onSubmit={(event) => void submit(event)}>
        <label>Nome<input name="firstName" required defaultValue={editing?.firstName ?? defaults?.firstName} /></label>
        <label>Cognome<input name="lastName" required defaultValue={editing?.lastName ?? defaults?.lastName} /></label>
        <label>POD / PDR<input name="podPdr" required defaultValue={editing?.podPdr ?? defaults?.podPdr} /></label>
        <label>Data apertura<input name="openedAt" type="date" required defaultValue={editing?.openedAt ?? dateToday()} /></label>
        {!isPersonalUser(user) && <label>Fonte<select name="sourceId" defaultValue={editing?.sourceId ?? defaults?.sourceId ?? ""}><option value="">Senza fonte</option>{store.sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>}
        <label>Stato<select name="status" defaultValue={editing?.status ?? "aperta"}>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="wide-field">Problematica / richiesta<select name="problem" required defaultValue={editing?.problem ?? ""}>
          <option value="" disabled>Seleziona una problematica / richiesta</option>
          {editing?.problem && !ticketProblems.some((problem) => problem === editing.problem) && <option value={editing.problem}>{editing.problem} (ticket precedente)</option>}
          {ticketProblems.map((problem) => <option key={problem} value={problem}>{problem}</option>)}
        </select></label>
        <label className="wide-field">Dettagli / note (facoltativi)<textarea name="notes" rows={3} defaultValue={editing?.notes} /></label>
        {error && <p role="alert">{error}</p>}
        <button className="primary-button" type="submit">{editing ? "Salva modifiche" : "Apri ticket"}</button>
        {(editing || initialCustomer) && <button className="secondary-button" type="button" onClick={() => { setEditing(undefined); setError(""); onClearInitialCustomer(); }}>Annulla</button>}
      </form>
    </section>
    <section className="table-section operations-table"><h2>Ticket clienti ({tickets.length})</h2>
      <div className="operations-filters"><label>Cerca cliente, POD/PDR o problema<input value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <label>Stato<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="tutti">Tutti</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div>
      <div className="table-wrap"><table><thead><tr><th>Cliente</th><th>POD/PDR</th><th>Apertura</th><th>Problematica / richiesta</th><th>Stato</th><th>Azioni</th></tr></thead><tbody>
        {tickets.map((ticket) => <tr key={ticket.id}><td>{ticket.firstName} {ticket.lastName}</td><td>{ticket.podPdr}</td><td>{formatDate(ticket.openedAt)}</td><td className="ticket-problem">{ticket.problem}{ticket.notes && <small>{ticket.notes}</small>}</td><td><span className="status-badge">{statuses[ticket.status]}</span></td><td><button className="secondary-button" onClick={() => { setEditing(ticket); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Gestisci</button></td></tr>)}
        {!tickets.length && <tr><td colSpan={6} className="empty-state">Nessun ticket trovato.</td></tr>}
      </tbody></table></div>
    </section>
  </>;
}

function metPriceDuration(offer: ManagedOffer) {
  const terms = offer.met;
  if (terms?.fixedUntil) {
    const [year, month, day] = terms.fixedUntil.split("-");
    return `Fino al ${day}/${month}/${year}, poi indicizzato`;
  }
  return terms?.fixedMonths ? `${terms.fixedMonths} mesi` : "Tempo indeterminato";
}

export function ManagedOffersView({ store, user, mutateStore }: Props) {
  const canManage = user.role === "admin" || user.role === "operativo";
  const [editing, setEditing] = useState<ManagedOffer>();
  const [pricing, setPricing] = useState("variable");
  const [commodity, setCommodity] = useState("luce");
  const [priceLayout, setPriceLayout] = useState("single");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const isDynamic = editing?.met?.energyModel === "dynamic";
  const isGasMix = editing?.met?.energyModel === "gas_mix";
  const alperia = editing?.alperia;
  const isAlperiaMix = Boolean(alperia?.monthlyFixedKwh);
  const usesBasePrice = isDynamic || isAlperiaMix || pricing === "fixed";
  const priceField = usesBasePrice ? "fixedPrice" : "spread";
  const priceLabel = isDynamic ? "Prezzo base" : editing?.met?.energyModel === "cer"
    ? "Prezzo fisso F1" : usesBasePrice ? "Prezzo fisso" : "Spread";

  function reset() { setEditing(undefined); setPricing("variable"); setCommodity("luce"); setPriceLayout("single"); setError(""); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    const numeric = (key: string) => Number(value(key).replace(",", "."));
    const code = value("code");
    if (store.managedOffers.some((offer) => offer.code.toLowerCase() === code.toLowerCase() && offer.id !== editing?.id)) { setError("Codice offerta già presente."); return; }
    const prices = usesBasePrice && priceLayout === "bands"
      ? [numeric("priceF1"), numeric("priceF2"), numeric("priceF3")] : [numeric(priceField)];
    if (isGasMix || isAlperiaMix) prices.push(numeric("spread"));
    if (alperia && priceLayout === "bands") prices.push(numeric("fixedPrice"));
    const numbers = [numeric("pcv"), ...prices, ...(editing?.met ? [numeric("metService"), numeric("metCommercial")] : [numeric("commissionRate"), numeric("commissionBaseSpread")])];
    if (!code || !value("offerEasy") || numbers.some((number) => !Number.isFinite(number) || number < 0) || numeric("commissionRate") > 100 || (value("fixedAgencyCommission") && (!Number.isFinite(numeric("fixedAgencyCommission")) || numeric("fixedAgencyCommission") < 0))) { setError("Inserisci nome, codice e importi validi. La percentuale deve essere tra 0 e 100."); return; }
    if (editing?.met && ["metCommissionFixed", "metCommissionPerUnit"].some(key => value(key) && (!Number.isFinite(numeric(key)) || numeric(key) < 0))) { setError("Inserisci provvigioni MET valide e non negative."); return; }
    const offer: ManagedOffer = { ...editing, id: editing?.id ?? crypto.randomUUID(), code, offerEasy: value("offerEasy"), commodity: commodity as ManagedOffer["commodity"], customerType: value("customerType") as ManagedOffer["customerType"], pricingType: pricing as ManagedOffer["pricingType"],
      pcv: numeric("pcv"), spread: !usesBasePrice || isGasMix || isAlperiaMix ? numeric("spread") : 0, fixedPrice: usesBasePrice ? numeric("fixedPrice") : undefined,
      commissionRate: alperia ? undefined : numeric("commissionRate") / 100, commissionBaseSpread: alperia ? undefined : numeric("commissionBaseSpread"), fixedAgencyCommission: value("fixedAgencyCommission") ? numeric("fixedAgencyCommission") : undefined, active: value("active") === "true",
      ...(commodity === "luce" ? { lightLosses: Object.fromEntries(lossComponents.map(({ key }) => [key, value(`loss-${key}`) === "true"])) as LightLossConfiguration } : {}) };
    if (usesBasePrice && priceLayout === "bands") {
      offer.fixedPrices = { f1: numeric("priceF1"), f2: numeric("priceF2"), f3: numeric("priceF3") };
      offer.fixedPrice = alperia ? numeric("fixedPrice") : undefined;
      offer.requiresBands = !alperia;
    } else {
      offer.fixedPrices = undefined;
      offer.requiresBands = Boolean(editing?.met?.energyModel === "cer");
    }
    if (editing?.met) offer.met = {
      ...editing.met, monthlyServiceFee: numeric("metService"), commercialPerUnit: numeric("metCommercial"),
      commissionFixed: value("metCommissionFixed") ? numeric("metCommissionFixed") : undefined,
      commissionPerUnit: value("metCommissionPerUnit") ? numeric("metCommissionPerUnit") : undefined
    };
    const success = await mutateStore((draft) => {
      const index = draft.managedOffers.findIndex((item) => item.id === offer.id);
      if (index >= 0) draft.managedOffers[index] = offer; else draft.managedOffers.push(offer);
    }, "Offerta salvata.");
    if (success) { reset(); form.reset(); }
  }
  const offers = store.managedOffers.filter((offer) => `${offer.offerEasy} ${offer.code}`.toLowerCase().includes(search.toLowerCase()));
  const offerGroups = [
    { id: "active-offers", title: "Offerte attive", active: true, offers: offers.filter((offer) => offer.active) },
    { id: "inactive-offers", title: "Offerte disattive", active: false, offers: offers.filter((offer) => !offer.active) }
  ];
  return <>
    {canManage && <section className="panel"><div className="panel-heading"><h2>{editing ? "Modifica offerta" : "Aggiungi offerta"}</h2><Tags /></div>
      <p className="muted-text">Luce: prezzo fisso in €/kWh oppure PUN + spread. Gas: prezzo fisso in €/Smc oppure PSV + spread. PCV mensile; per la luce le perdite si configurano per componente.</p>
      <form key={editing?.id ?? "new"} className="form-grid compact" onSubmit={(event) => void submit(event)}>
        <label>Nome offerta<input name="offerEasy" required defaultValue={editing?.offerEasy} /></label><label>Codice offerta<input name="code" required readOnly={Boolean(editing?.met || alperia)} defaultValue={editing?.code} /></label>
        <label>Fornitura<select value={commodity} disabled={Boolean(editing?.met || alperia)} onChange={(event) => { setCommodity(event.target.value); if (event.target.value === "gas") setPriceLayout("single"); }}><option value="luce">Luce</option><option value="gas">Gas</option></select></label>
        <label>Cliente<select name="customerType" defaultValue={editing?.customerType ?? "RES"}><option value="RES">Residenziale</option><option value="BUS">Business</option></select></label>
        <label>Tipo prezzo<select value={pricing} disabled={Boolean(editing?.met || alperia)} onChange={(event) => setPricing(event.target.value)}><option value="variable">{isDynamic ? "Indicizzato da prezzo base" : isAlperiaMix ? "Misto fisso e indicizzato" : `Variabile (${commodity === "luce" ? "PUN" : "PSV"} + spread)`}</option><option value="fixed">{isGasMix ? "Misto fisso e indicizzato" : "Fisso"}</option></select></label>
        {usesBasePrice && commodity === "luce" && <label>Prezzi energia<select value={priceLayout} onChange={event => setPriceLayout(event.target.value)} disabled={Boolean(alperia) || isDynamic || editing?.met?.energyModel === "cer"}><option value="single">{editing?.met?.energyModel === "cer" ? "F1 fissa; F2/F3 indicizzate" : "Prezzo unico per tutte le fasce"}</option><option value="bands">Prezzi F1 / F2 / F3 distinti</option></select></label>}
        {usesBasePrice && priceLayout === "bands" ? (["f1", "f2", "f3"] as const).map(band => <label key={band}>Prezzo {band.toUpperCase()} (€/kWh)<input name={`price${band.toUpperCase()}`} type="number" min="0" step="0.000001" required defaultValue={editing?.fixedPrices?.[band]} /></label>) : <label>{priceLabel} ({commodity === "luce" ? "€/kWh" : "€/Smc"})<input name={priceField} type="number" min="0" step="0.000001" required defaultValue={usesBasePrice ? editing?.fixedPrice : editing?.spread} key={`${editing?.id}-${pricing}`} /></label>}
        {alperia && priceLayout === "bands" && <label>Prezzo fisso monorario (€/kWh)<input name="fixedPrice" type="number" min="0" step="0.000001" required defaultValue={editing?.fixedPrice} /></label>}
        {alperia && <p className="muted-text wide-field">Fonte CTE: {alperia.sourceFile}. {alperiaPriceLabel(editing!)}</p>}
        {(isGasMix || isAlperiaMix) && <label>Spread quota indicizzata ({isAlperiaMix ? "€/kWh" : "€/Smc"})<input name="spread" type="number" min="0" step="0.000001" required defaultValue={editing?.spread} /></label>}
        <label>PCV (€/mese)<input name="pcv" type="number" min="0" step={alperia ? "any" : "0.01"} required defaultValue={editing?.pcv} /></label>
        {editing?.met && <>
          <p className="muted-text wide-field">Fonte: {editing.met.sourceFile}. Prezzi {commodity === "gas" ? "al netto di IVA e imposte" : editing.met.priceBasis === "gross" ? "già comprensivi delle perdite; il preventivatore li converte al netto" : "al netto delle perdite"}. {metPriceDuration(editing)}. {editing.met.financialRate ? `Costo finanziario MET: ${editing.met.financialRate * 100}% dell’indice mensile${editing.met.financialFrom ? ` dal ${editing.met.financialFrom}` : ""}.` : ""}</p>
          <label>Servizio app (€/mese)<input name="metService" type="number" min="0" step="0.01" defaultValue={editing.met.monthlyServiceFee} /></label>
          <label>Commercializzazione variabile (€/unità)<input name="metCommercial" type="number" min="0" step="0.000001" defaultValue={editing.met.commercialPerUnit} /></label>
          <label>Provvigione fissa annua (€)<input name="metCommissionFixed" type="number" min="0" step="0.01" defaultValue={editing.met.commissionFixed} /></label>
          <label>Provvigione per kWh/Smc (€)<input name="metCommissionPerUnit" type="number" min="0" step="0.000001" defaultValue={editing.met.commissionPerUnit} /></label>
          <p className="muted-text wide-field">Provvigioni già spettanti all’agenzia: quota fissa + consumo annuo × quota per unità. Lascia vuota la quota fissa se la provvigione è da confermare.</p>
          {editing.met.notes?.map(note => <p className="muted-text wide-field" key={note}>{note}</p>)}
        </>}
        {commodity === "luce" && <>
          <p className="muted-text wide-field">Perdite di rete: 10% in bassa tensione, 3,8% in media/alta. Se il prezzo include già le perdite, scegli “Non aggiungere perdite”.</p>
          {lossComponents.map(({ key, label }) => <label key={key}>{label}: perdite<select name={`loss-${key}`} defaultValue={String(lightLossesForOffer(editing ?? {})[key])}><option value="true">Aggiungere perdite</option><option value="false">Non aggiungere perdite</option></select></label>)}
        </>}
        <label>Stato<select name="active" defaultValue={String(editing?.active ?? true)}><option value="true">Attiva</option><option value="false">Disattiva</option></select></label>
        {alperia && <label>Provvigione annua fissa agenzia (€; facoltativa)<input name="fixedAgencyCommission" type="number" min="0" step="0.01" defaultValue={editing?.fixedAgencyCommission} /></label>}
        {!editing?.met && !alperia && <><label>Quota agenzia (%)<input name="commissionRate" type="number" min="0" max="100" step="0.01" required defaultValue={(editing?.commissionRate ?? 0.6) * 100} /></label>
        <label>Soglia spread provvigionale ({commodity === "luce" ? "€/kWh" : "€/Smc"})<input key={commodity} name="commissionBaseSpread" type="number" min="0" step="0.000001" required defaultValue={editing?.commissionBaseSpread ?? (commodity === "luce" ? 0.006 : 0.06)} /></label>
        <label>Provvigione annua fissa agenzia (€; facoltativa)<input name="fixedAgencyCommission" type="number" min="0" step="0.01" defaultValue={editing?.fixedAgencyCommission} /></label>
        <p className="muted-text wide-field">La provvigione fissa, se inserita, sostituisce la formula su PCV e spread. Per le offerte fisse, senza questo importo, la quota agenzia si applica alla PCV.</p></>}
        {error && <p role="alert">{error}</p>}<button className="primary-button" type="submit">Salva offerta</button>{editing && <button className="secondary-button" type="button" onClick={reset}>Annulla</button>}
      </form></section>}
    <section className="table-section operations-table"><h2>Catalogo offerte ({offers.length})</h2><label>Cerca offerta<input value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      {offerGroups.map((group) => <section key={group.id} className="offer-status-group" aria-labelledby={group.id}>
        <h3 id={group.id}>{group.title} ({group.offers.length})</h3>
      <div className="table-wrap"><table><thead><tr><th>Offerta / codice</th><th>Fornitura</th><th>Cliente</th><th>Tipo</th><th>Prezzo / spread</th><th>PCV mensile</th><th>Stato</th>{canManage && <th>Azioni</th>}</tr></thead><tbody>
        {group.offers.map((offer) => <tr key={offer.id}><td>{offer.offerEasy}<small className="offer-code">{offer.code}</small></td><td>{offer.commodity}</td><td>{offer.customerType}</td><td>{offer.alperia?.monthlyFixedKwh ? "Misto" : offer.met?.energyModel === "cer" ? "Misto per fascia" : offer.met?.energyModel === "gas_mix" ? "Misto" : offer.met?.energyModel === "dynamic" ? "Indicizzato da prezzo base" : offer.pricingType === "fixed" ? "Fisso" : `${offer.commodity === "luce" ? "PUN" : "PSV"} + spread`}</td><td>{offer.alperia ? alperiaPriceLabel(offer) : offerPriceLabel(offer)}{offer.alperia && <small>{offer.alperia.fixedMonths ? `Fisso ${offer.alperia.fixedMonths} mesi · ` : ""}Scade il {offer.alperia.validThrough.split("-").reverse().join("/")}{offer.fixedAgencyCommission === undefined ? " · Provvigione da confermare" : ""}</small>}{offer.met && <small>{metPriceDuration(offer)} · {offer.requiresBands ? "Consumi per fasce obbligatori" : "Prezzo unico"}{offer.met.commissionFixed === undefined ? " · Provvigione da confermare" : ""}</small>}</td><td>{formatEuro(metMonthlyPcv(offer))}{offer.met?.monthlyServiceFee ? <small>Incluso servizio app</small> : null}{offer.met?.lowConsumptionFee && <small>Possibile maggiorazione sotto {offer.met.lowConsumptionFee.below.toLocaleString("it-IT")} annui</small>}</td><td><span className={`status-badge${offer.active ? " attivo" : ""}`}>{offer.active ? "Attiva" : "Disattiva"}</span></td>{canManage && <td><div className="operations-actions"><button className="secondary-button" onClick={() => { setEditing(offer); setPricing(offer.pricingType ?? "variable"); setCommodity(offer.commodity); setPriceLayout(offer.fixedPrices ? "bands" : "single"); setError(""); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Modifica</button><button className="secondary-button" onClick={() => void mutateStore((draft) => { const item = draft.managedOffers.find((item) => item.id === offer.id); if (item) item.active = !item.active; }, offer.active ? "Offerta disattivata." : "Offerta attivata.")}>{offer.active ? "Disattiva" : "Attiva"}</button></div></td>}</tr>)}
        {!group.offers.length && <tr><td colSpan={canManage ? 8 : 7} className="empty-state">{search.trim() ? "Nessuna offerta trovata." : group.active ? "Nessuna offerta attiva." : "Nessuna offerta disattiva."}</td></tr>}
      </tbody></table></div>
      </section>)}
    </section>
  </>;
}
