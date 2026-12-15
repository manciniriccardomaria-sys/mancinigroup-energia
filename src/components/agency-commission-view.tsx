"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowDownWideNarrow, BadgeEuro, Download, FilePlus2, ListChecks } from "lucide-react";
import { FrontlineCommissionView } from "./frontline-commission-view";
import {
  agencyMovementLabels, defaultAgencyScenario, estimateAgencyCommission, isAlperiaTariff, matchesAgencyPricing,
  resolveAlperiaAgencyOffer, resolveMetAgencyOffer,
  summarizeAgencyMovements, validateAgencyScenario,
  type AgencyCommissionCase, type AgencyCommissionMovement, type AgencyEstimate, type AgencyMovementKind,
  type AgencyOffer, type AgencyPricingType, type AgencyScenario, type AgencySupplier,
} from "@/lib/agency-commissions";
import { italyDate } from "@/lib/energy-calls";
import { formatDate, formatEuro, parseQuoteUnitPrice, slugify } from "@/lib/normalize";
import type { Customer, EnergyQuote, SessionUser, StoreData } from "@/lib/types";

type Props = {
  store: StoreData;
  user: SessionUser;
  initialQuote?: EnergyQuote;
  initialCustomer?: Customer;
  mutateStore: (change: (draft: StoreData) => void, message: string) => Promise<boolean>;
};
type Editor = {
  id?: string;
  customerId: string;
  quoteId?: string;
  offerId: string;
  startDate: string;
  notes: string;
  scenario: AgencyScenario;
};
type NumericField = {
  [K in keyof AgencyScenario]-?: AgencyScenario[K] extends number | undefined ? K : never
}[keyof AgencyScenario];
type LinkedTariff = {
  code: string; name: string; pricingType: AgencyPricingType; mixed: boolean; active: boolean; validThrough?: string;
};

const suppliers: AgencySupplier[] = ["Alperia", "MET", "AGF Energy"];
const commodities = { luce: "Luce", gas: "Gas" };
const pricingLabels = { fixed: "Fisso", variable: "Variabile" };
const outcomes = { regolare: "Ordinario", azzeramento: "Azzeramento art. 9.5", solo_fisso: "Solo fisso art. 9.10" } as const;
const formValue = (form: FormData, name: string) => String(form.get(name) ?? "").trim();

function offerName(offer: AgencyOffer) {
  return `${offer.supplier} / ${offer.segment} / ${offer.name}`;
}

function scenarioForQuote(quote: EnergyQuote) {
  const selected = quote.calculationSnapshot?.selectedOffer;
  return {
    ...defaultAgencyScenario(quote.commodity), annualVolume: quote.annualConsumption,
    pcv: selected?.pcv ?? 0, spread: selected?.pricingType === "fixed" ? 0 : selected?.spread ?? 0,
  };
}

function offerForQuote(quote: EnergyQuote, store: StoreData) {
  const tariff = store.managedOffers.find(offer => offer.code === quote.selectedOfferCode);
  if (tariff && isAlperiaTariff(tariff)) return resolveAlperiaAgencyOffer(tariff, store.agencyCommissionTariffs);
  if (quote.selectedOfferCode.startsWith("045427")) {
    return resolveAlperiaAgencyOffer({
      code: quote.selectedOfferCode, commodity: quote.commodity,
      customerType: quote.customerType, offerEasy: quote.selectedOfferName,
    }, store.agencyCommissionTariffs);
  }
  if (tariff?.met || quote.selectedOfferCode.startsWith("026846")) {
    return resolveMetAgencyOffer(tariff ?? {
      code: quote.selectedOfferCode, commodity: quote.commodity,
      customerType: quote.customerType, offerEasy: quote.selectedOfferName,
    }, store.agencyCommissionTariffs);
  }
  if (quote.selectedOfferCode.startsWith("AGF") || tariff?.supplier === "AGF") {
    return store.agencyCommissionTariffs.find(offer => offer.kind === "agf" && offer.commodity === quote.commodity);
  }
  return undefined;
}

function emptyEditor(customer?: Customer, offer?: AgencyOffer, quote?: EnergyQuote): Editor {
  const supply = quote?.commodity ?? (customer?.commodity === "gas" ? "gas" : offer?.commodity ?? "luce");
  return {
    customerId: customer?.id ?? "", quoteId: quote?.id, offerId: offer?.id ?? "", startDate: "", notes: "",
    scenario: quote ? scenarioForQuote(quote) : defaultAgencyScenario(supply),
  };
}

function ScenarioFields({ scenario, onChange, offer, allowMultiple = false, comparePost = false }: {
  scenario: AgencyScenario;
  onChange: (scenario: AgencyScenario) => void;
  offer: AgencyOffer;
  allowMultiple?: boolean;
  comparePost?: boolean;
}) {
  const unit = offer.commodity === "luce" ? "kWh" : "Smc";
  function number(field: NumericField, label: string, optional = false, step: number | "any" = "any") {
    return <label key={field}>{label}<input type="number" min={field === "points" ? 1 : 0} step={step}
      value={scenario[field] ?? ""} placeholder={optional ? "Da stima" : undefined} required={!optional}
      onChange={event => {
        const value = event.currentTarget.value;
        onChange({ ...scenario, [field]: value === "" && optional ? undefined : Number(value) });
      }} /></label>;
  }
  return <>
    <div className="agency-fields">
      {allowMultiple && number("points", "Numero di POD/PDR", false, 1)}
      {number("annualVolume", `Consumo annuo per punto (${unit})`)}
      {offer.kind === "alperia" && <>
        {number("activeMonths", "Mesi attivi nei primi 24", false, 1)}
        <label>Esito dell’ordine<select value={scenario.outcome} onChange={event =>
          onChange({ ...scenario, outcome: event.target.value as AgencyScenario["outcome"] })}>
          {Object.entries(outcomes).map(([key, text]) => <option value={key} key={key}>{text}</option>)}
        </select></label>
      </>}
      {offer.supplier === "MET" && offer.kind !== "met-residential" && <label>Pagamento SEPA
        <select value={scenario.sepa ? "si" : "no"} onChange={event => onChange({ ...scenario, sepa: event.target.value === "si" })}>
          <option value="si">Sì</option><option value="no">No</option>
        </select>
      </label>}
      {offer.kind === "agf" && <>
        {number("pcv", "PCV mensile per punto (€)")}
        {number("spread", `Spread (€/${unit})`)}
      </>}
    </div>
    {offer.kind === "alperia" && <details className="agency-scenario-extra">
      <summary>Consumi saldati, conguaglio e condizioni particolari</summary>
      <p className="muted-text">Se lasci vuoti mesi e volumi saldati, la stima usa i mesi attivi e ripartisce il consumo annuo. Il conguaglio usa il consumo effettivo se indicato.</p>
      <div className="agency-fields">
        {number("firstPaidMonths", "Mesi saldati 1° anno", true, 1)}
        {number("secondPaidMonths", "Mesi saldati 2° anno", true, 1)}
        {number("firstPaidVolume", `Consumo saldato 1° anno (${unit})`, true)}
        {number("secondPaidVolume", `Consumo saldato 2° anno (${unit})`, true)}
        {number("actualFirstVolume", `Consumo effettivo primi 12 mesi (${unit})`, true)}
        {(offer.postMonthly > 0 || comparePost) && <>
          {number("firstPostMonths", "Mesi Opzione Post 1° anno", false, 1)}
          {number("secondPostMonths", "Mesi Opzione Post 2° anno", false, 1)}
        </>}
        {offer.segment === "Personalizzata" && <>
          {number("firstSupplement", "Integrazione scritta 1° anno (€ per punto)")}
          {number("secondSupplement", "Integrazione scritta 2° anno (€ per punto)")}
        </>}
      </div>
    </details>}
  </>;
}

function EstimateDetail({ estimate, offer }: { estimate: AgencyEstimate; offer: AgencyOffer }) {
  return <div className="agency-estimate">
    <dl className="agency-stats">
      <div><dt>Stima 1° anno</dt><dd>{formatEuro(estimate.firstYear)}</dd></div>
      <div><dt>Stima 2° anno</dt><dd>{formatEuro(estimate.secondYear)}</dd></div>
      <div><dt>Stima 24 mesi</dt><dd>{formatEuro(estimate.total)}</dd></div>
      {estimate.post !== 0 && <div><dt>Opzione Post a parte</dt><dd>{formatEuro(estimate.post)}</dd></div>}
    </dl>
    {estimate.warnings.map(warning => <p key={warning} className="agency-warning">{warning}</p>)}
    {!!estimate.components.length && <div className="table-wrap">
      <table className="agency-data"><thead><tr><th>Componente</th><th>1° anno</th><th>2° anno</th></tr></thead>
        <tbody>{estimate.components.map(line => <tr key={line.name}><td>{line.name}</td>
          <td>{formatEuro(line.firstYear)}</td><td>{formatEuro(line.secondYear)}</td></tr>)}</tbody></table>
    </div>}
    <p className="muted-text">{offer.source}{offer.kind === "alperia"
      ? ". Gettone del 2° anno stimato dal mese 13. L’Opzione Post è fuori totale."
      : ". Il prospetto assume due annualità complete con lo stesso consumo annuo."}</p>
  </div>;
}

function exportCsv(cases: AgencyCommissionCase[], movements: AgencyCommissionMovement[], sources: StoreData["sources"]) {
  const escaped = (value: string | number) => {
    const text = typeof value === "number" ? value.toFixed(2).replace(".", ",") : value;
    return `"${(typeof value === "string" && /^[\s]*[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
  };
  const rows: (string | number)[][] = [[
    "Cliente", "POD/PDR", "Fonte", "Fornitore", "Offerta", "Avvio", "Archiviata",
    "Stima 1° anno", "Stima 2° anno", "Stima 24 mesi", "Maturato da estratti", "Incassato", "Saldo",
  ]];
  for (const item of cases) {
    const estimate = estimateAgencyCommission(item.offer, item.scenario);
    const ledger = summarizeAgencyMovements(movements.filter(movement => movement.caseId === item.id));
    rows.push([item.customerName, item.podPdr, sources.find(source => source.id === item.sourceId)?.name ?? "",
      item.offer.supplier, item.offer.name, item.startDate, item.archivedAt ? "Sì" : "No",
      estimate.firstYear, estimate.secondYear, estimate.total, ledger.accrued, ledger.received, ledger.balance]);
  }
  const blob = new Blob(["\uFEFF", rows.map(row => row.map(escaped).join(";")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const download = document.createElement("a");
  download.href = url;
  download.download = `provvigioni-agenzia-${italyDate()}.csv`;
  download.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AgencyCommissionView({ store, user, initialQuote, initialCustomer, mutateStore }: Props) {
  const catalog = store.agencyCommissionTariffs;
  const linkedCase = store.agencyCommissionCases.filter(item => initialQuote
    ? item.quoteId === initialQuote.id
    : item.customerId === initialCustomer?.id && !item.archivedAt
  ).sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  const [tab, setTab] = useState(initialQuote || initialCustomer ? "registro" : "offerte");
  const [supplier, setSupplier] = useState<AgencySupplier>("Alperia");
  const [commodity, setCommodity] = useState<"luce" | "gas">("luce");
  const [segment, setSegment] = useState("");
  const [pricing, setPricing] = useState<AgencyPricingType | "unlinked" | "">("");
  const [activeOnly, setActiveOnly] = useState(false);
  const [scenario, setScenario] = useState(() => defaultAgencyScenario("luce"));
  const [selectedOfferId, setSelectedOfferId] = useState("");
  const [editor, setEditor] = useState<Editor>(() => emptyEditor(initialCustomer, initialQuote && offerForQuote(initialQuote, store), initialQuote));
  const [showEditor, setShowEditor] = useState(Boolean((initialQuote || initialCustomer) && !linkedCase));
  const [selectedCase, setSelectedCase] = useState(linkedCase?.id ?? "");
  const [search, setSearch] = useState(initialCustomer?.podPdr ?? "");
  const [sourceFilter, setSourceFilter] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [caseFilter, setCaseFilter] = useState(linkedCase?.archivedAt ? "archiviate" : "aperte");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const movementId = useRef<string>(undefined);
  const estimatePanel = useRef<HTMLDivElement>(null);
  const casePanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (tab === "simulatore" && selectedOfferId) estimatePanel.current?.scrollIntoView({ block: "start" });
    if (tab === "registro" && (selectedCase || showEditor)) casePanel.current?.scrollIntoView({ block: "start" });
  }, [tab, selectedOfferId, selectedCase, showEditor]);
  const date = italyDate();
  const { activeOfferIds, alperiaTariffs } = useMemo(() => {
    const activeOfferIds = new Set<string>();
    const alperiaTariffs = new Map<string, LinkedTariff[]>();
    for (const tariff of store.managedOffers) {
      if (tariff.met) {
        const level = tariff.active && resolveMetAgencyOffer(tariff, catalog);
        if (level) activeOfferIds.add(level.id);
        continue;
      }
      const level = resolveAlperiaAgencyOffer(tariff, catalog);
      if (!level) continue;
      const active = tariff.active && (!tariff.alperia?.validFrom || tariff.alperia.validFrom <= date) &&
        (!tariff.alperia?.validThrough || tariff.alperia.validThrough >= date);
      const linked = alperiaTariffs.get(level.id) ?? [];
      linked.push({
        code: tariff.code, name: tariff.offerEasy, pricingType: tariff.pricingType ?? "variable",
        mixed: Boolean(tariff.alperia?.monthlyFixedKwh), active, validThrough: tariff.alperia?.validThrough,
      });
      alperiaTariffs.set(level.id, linked);
      if (active) activeOfferIds.add(level.id);
    }
    return { activeOfferIds, alperiaTariffs };
  }, [store.managedOffers, catalog, date]);

  const offers = catalog.filter(offer => offer.commodity === commodity && offer.supplier === supplier);
  const groups = [...new Set(offers.map(offer => offer.segment))];
  const scoped = offers.filter(offer =>
    (!segment || offer.segment === segment) && matchesAgencyPricing(offer, pricing,
      alperiaTariffs.get(offer.id)?.filter(tariff => !activeOnly || tariff.active).map(tariff => tariff.pricingType)) &&
    (supplier !== "Alperia" || !activeOnly || activeOfferIds.has(offer.id))
  );
  const driver = scoped.find(offer => offer.kind === "alperia" && (offer.postMonthly > 0 || offer.segment === "Personalizzata")) ?? scoped[0];
  const simError = scoped.map(offer => validateAgencyScenario(offer, scenario)).find(Boolean);
  const ranked = simError ? [] : scoped.map(offer => ({ offer, estimate: estimateAgencyCommission(offer, scenario) }))
    .sort((a, b) => b.estimate.total - a.estimate.total || a.offer.name.localeCompare(b.offer.name, "it"));
  const details = ranked.find(item => item.offer.id === selectedOfferId);

  const quote = store.energyQuotes.find(item => item.id === editor.quoteId);
  const customer = store.customers.find(item => item.id === editor.customerId);
  const current = store.agencyCommissionCases.find(item => item.id === editor.id);
  const editorOffer = current?.offer ?? catalog.find(offer => offer.id === editor.offerId);
  const customerChoices = store.customers.filter(item =>
    (!quote || item.commodity === quote.commodity) && (!quote?.sourceId || item.sourceId === quote.sourceId)
  ).sort((a, b) => a.name.localeCompare(b.name, "it"));
  const editorChoices = catalog.filter(offer =>
    (!customer || offer.commodity === customer.commodity) && (!quote || offer.commodity === quote.commodity));
  const editorError = editorOffer && validateAgencyScenario(editorOffer, editor.scenario);
  const editorEstimate = editorOffer && !editorError ? estimateAgencyCommission(editorOffer, editor.scenario) : undefined;
  const filtered = store.agencyCommissionCases.filter(item =>
    (caseFilter === "tutte" || (caseFilter === "archiviate") === Boolean(item.archivedAt)) &&
    (!sourceFilter || sourceFilter === item.sourceId) && (!supplierFilter || supplierFilter === item.offer.supplier) &&
    slugify(`${item.customerName} ${item.podPdr} ${item.offer.name}`).includes(slugify(search))
  ).sort((a, b) => b.startDate.localeCompare(a.startDate) || a.customerName.localeCompare(b.customerName, "it"));
  const casesById = new Set(filtered.map(item => item.id));
  const registerTotals = summarizeAgencyMovements(store.agencyCommissionMovements.filter(item => casesById.has(item.caseId)));
  const opened = store.agencyCommissionCases.find(item => item.id === selectedCase);
  const openedMovements = store.agencyCommissionMovements.filter(item => item.caseId === selectedCase)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const ledgerAvailable = store.agencyCommissionLedgerAvailable !== false;

  function newCase(offer?: AgencyOffer) {
    setError("");
    setEditor({ ...emptyEditor(undefined, offer), scenario: offer ? { ...scenario, points: 1 } : defaultAgencyScenario(commodity) });
    setShowEditor(true);
    setTab("registro");
  }

  function editCase(item: AgencyCommissionCase) {
    setError("");
    setShowEditor(true);
    setTab("registro");
    setEditor({
      id: item.id, offerId: item.offer.id, customerId: item.customerId, quoteId: item.quoteId,
      scenario: item.scenario, startDate: item.startDate, notes: item.notes,
    });
  }

  async function saveCase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!ledgerAvailable || busy) return;
    if (!editorOffer || !editor.startDate || (!customer && !current)) {
      setError("Seleziona un cliente associato, un’offerta e la data di avvio.");
      return;
    }
    if (editorError || (!current && customer?.commodity !== editorOffer.commodity)) {
      setError(editorError ?? "L’offerta deve avere la stessa fornitura del POD/PDR.");
      return;
    }
    const stamp = new Date().toISOString();
    const item: AgencyCommissionCase = {
      id: current?.id ?? `agency-${customer!.podPdrNorm}-${editor.startDate}`,
      customerId: current?.customerId ?? customer!.id,
      customerName: current?.customerName ?? customer!.name,
      podPdr: current?.podPdr ?? customer!.podPdr,
      sourceId: current?.sourceId ?? customer!.sourceId,
      quoteId: editor.quoteId,
      offer: editorOffer, scenario: { ...editor.scenario, points: 1 },
      startDate: editor.startDate, notes: editor.notes.trim(),
      createdAt: current?.createdAt ?? stamp, createdBy: current?.createdBy ?? user.id, updatedAt: stamp, updatedBy: user.id,
      archivedAt: current?.archivedAt,
    };
    setBusy(true);
    try {
      const saved = await mutateStore(draft => {
        const existing = draft.agencyCommissionCases.findIndex(record => record.id === item.id);
        if (existing === -1) draft.agencyCommissionCases.push(item);
        else if (current) draft.agencyCommissionCases[existing] = item;
        else throw new Error("Per questo POD/PDR e questa data esiste già una pratica.");
      }, current ? "Pratica aggiornata." : "Pratica provvigionale creata.");
      if (saved) {
        setSelectedCase(item.id);
        setShowEditor(false);
      }
    } finally { setBusy(false); }
  }

  async function saveMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!opened || !ledgerAvailable || busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const amount = parseQuoteUnitPrice(formValue(data, "amount"));
    const kind = formValue(data, "kind") as AgencyMovementKind;
    const date = formValue(data, "date");
    const reference = formValue(data, "reference");
    if (!Object.hasOwn(agencyMovementLabels, kind) || !date || date > italyDate() ||
      !amount || !Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) {
      setError("Inserisci un importo positivo con al massimo due decimali e una data non futura.");
      return;
    }
    movementId.current ??= crypto.randomUUID();
    const movement: AgencyCommissionMovement = {
      id: movementId.current, caseId: opened.id, kind, date, amount, reference,
      createdAt: new Date().toISOString(), createdBy: user.id,
    };
    setBusy(true);
    try {
      const saved = await mutateStore(draft => {
        if (!draft.agencyCommissionMovements.some(item => item.id === movement.id)) draft.agencyCommissionMovements.push(movement);
      }, "Movimento registrato.");
      if (saved) {
        movementId.current = undefined;
        form.reset();
      }
    } finally { setBusy(false); }
  }

  async function toggleArchive(item: AgencyCommissionCase) {
    setBusy(true);
    try {
      await mutateStore(draft => {
        const match = draft.agencyCommissionCases.find(entry => entry.id === item.id);
        if (match) {
          match.archivedAt = match.archivedAt ? undefined : new Date().toISOString();
          match.updatedAt = new Date().toISOString();
          match.updatedBy = user.id;
        }
      }, item.archivedAt ? "Pratica riaperta." : "Pratica archiviata.");
    } finally { setBusy(false); }
  }

  return <div className="agency-commission-view print-hidden">
    <section className="panel">
      <nav className="agency-tabs" aria-label="Provvigioni agenzia">
        <button type="button" className={tab === "offerte" ? "primary-button" : "secondary-button"} aria-pressed={tab === "offerte"} onClick={() => setTab("offerte")}><BadgeEuro size={16}/> Offerte attive</button>
        <button type="button" className={tab === "simulatore" ? "primary-button" : "secondary-button"} aria-pressed={tab === "simulatore"} onClick={() => setTab("simulatore")}><ArrowDownWideNarrow size={16}/> Simulatore</button>
        <button type="button" className={tab === "registro" ? "primary-button" : "secondary-button"} aria-pressed={tab === "registro"} onClick={() => setTab("registro")}><ListChecks size={16}/> Pratiche e incassi</button>
      </nav>
    </section>
    {(!ledgerAvailable || !catalog.length) && <p className="alert error" role="status">{ledgerAvailable
      ? "Il catalogo provvigionale non è ancora caricato." : "Le autorizzazioni per il registro provvigioni agenzia non sono attive su questo ambiente."}</p>}
    {error && <p className="alert error" role="alert">{error}</p>}

    {tab === "offerte" && <FrontlineCommissionView managedOffers={store.managedOffers} agencyCommissionTariffs={catalog} date={date} />}

    {tab === "simulatore" && <section className="panel">
      <h2>Confronto delle offerte</h2>
      <div className="agency-fields agency-filters">
        <label>Fornitore<select value={supplier} onChange={event => {
          setSupplier(event.target.value as AgencySupplier); setSegment(""); setSelectedOfferId("");
          if (pricing === "unlinked") setPricing("");
        }}>
          {suppliers.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Fornitura<select value={commodity} onChange={event => {
          const value = event.target.value as typeof commodity;
          setCommodity(value); setScenario(defaultAgencyScenario(value)); setSegment(""); setSelectedOfferId("");
        }}><option value="luce">Luce</option><option value="gas">Gas</option></select></label>
        <label>Categoria<select value={segment} onChange={event => { setSegment(event.target.value); setSelectedOfferId(""); }}>
          <option value="">Tutte</option>{groups.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Tipo di prezzo<select value={pricing} onChange={event => {
          const value = event.target.value as typeof pricing;
          setPricing(value); setSelectedOfferId("");
          if (value === "unlinked") setActiveOnly(false);
        }}>
          <option value="">Tutti</option><option value="fixed">Fisso</option><option value="variable">Variabile</option>
          {supplier === "Alperia" && <option value="unlinked">Senza offerta collegata</option>}
        </select></label>
        {supplier === "Alperia" && <label>Catalogo preventivatore<select value={activeOnly ? "attive" : "tutte"} onChange={event => {
          const onlyActive = event.target.value === "attive";
          setActiveOnly(onlyActive); setSelectedOfferId("");
          if (onlyActive && pricing === "unlinked") setPricing("");
        }}>
          <option value="tutte">Tutti i livelli del mandato</option><option value="attive">Solo offerte attive</option></select></label>}
      </div>
      {supplier === "Alperia" && <p className="muted-text">Per stimare i livelli del mandato senza una tariffa nel preventivatore, scegli «Senza offerta collegata».</p>}
      {driver && <ScenarioFields offer={driver} scenario={scenario} onChange={setScenario} allowMultiple comparePost={scoped.some(offer => offer.kind === "alperia" && offer.postMonthly > 0)} />}
      {simError && <p role="status" className="alert error">{simError}</p>}
      <div className="table-wrap"><table className="agency-data">
        <thead><tr><th>{supplier === "Alperia" ? "Livello del mandato" : "Offerta"}</th><th>1° anno</th><th>2° anno</th><th>Totale 24 mesi</th><th>Stato</th><th>Azioni</th></tr></thead>
        <tbody>{groups.filter(group => !segment || group === segment).map(group => ranked.some(item => item.offer.segment === group) && <AgencyGroup
          key={group} group={group} ranked={ranked.filter(item => item.offer.segment === group)} activeOfferIds={activeOfferIds}
          alperiaTariffs={alperiaTariffs}
          selectedOfferId={selectedOfferId} setSelectedOfferId={setSelectedOfferId} newCase={newCase} canCreate={ledgerAvailable} />)}
        {!ranked.length && <tr><td className="empty-state" colSpan={6}>Nessun risultato per le impostazioni selezionate.</td></tr>}</tbody>
      </table></div>
      {details && <div ref={estimatePanel}><h3>{offerName(details.offer)}</h3><EstimateDetail {...details} /></div>}
    </section>}

    {tab === "registro" && <>
      <section className="panel">
        <div className="panel-heading"><h2>Registro pratiche</h2>
          <button type="button" className="primary-button" disabled={!ledgerAvailable || !catalog.length} onClick={() => newCase()}><FilePlus2 size={16}/> Nuova pratica</button>
        </div>
        <div className="agency-fields agency-filters">
          <label>Cerca cliente, POD/PDR o offerta<input value={search} onChange={event => setSearch(event.target.value)} /></label>
          <label>Fornitore<select value={supplierFilter} onChange={event => setSupplierFilter(event.target.value)}>
            <option value="">Tutti</option>{suppliers.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Fonte<select value={sourceFilter} onChange={event => setSourceFilter(event.target.value)}>
            <option value="">Tutte</option>{store.sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>
          <label>Pratiche<select value={caseFilter} onChange={event => setCaseFilter(event.target.value)}>
            <option value="aperte">Aperte</option><option value="archiviate">Archiviate</option><option value="tutte">Tutte</option></select></label>
        </div>
        <dl className="agency-stats">
          <div><dt>Maturato da estratti</dt><dd>{formatEuro(registerTotals.accrued)}</dd></div>
          <div><dt>Incassato</dt><dd>{formatEuro(registerTotals.received)}</dd></div>
          <div><dt>Saldo da riconciliare</dt><dd>{formatEuro(registerTotals.balance)}</dd></div>
        </dl>
        <div className="table-wrap"><table className="agency-data">
          <thead><tr><th>Cliente e punto</th><th>Fonte</th><th>Offerta</th><th>Avvio</th><th>Stima 24 mesi</th><th>Saldo</th><th>Azioni</th></tr></thead>
          <tbody>{filtered.map(item => {
            const estimate = estimateAgencyCommission(item.offer, item.scenario);
            const figures = summarizeAgencyMovements(store.agencyCommissionMovements.filter(move => move.caseId === item.id));
            return <tr key={item.id}>
              <td><strong>{item.customerName}</strong><small>{item.podPdr}{item.archivedAt ? " · Archiviata" : ""}</small></td>
              <td>{store.sources.find(source => source.id === item.sourceId)?.name ?? "Fonte storica"}</td>
              <td>{item.offer.name}<small>{item.offer.supplier} / {item.offer.segment}</small></td><td>{formatDate(item.startDate)}</td>
              <td>{formatEuro(estimate.total)}</td><td>{formatEuro(figures.balance)}</td>
              <td><button className="secondary-button" type="button" aria-pressed={selectedCase === item.id}
                onClick={() => { setSelectedCase(item.id); setShowEditor(false); setError(""); movementId.current = undefined; }}>Apri</button></td>
            </tr>;
          })}
          {!filtered.length && <tr><td className="empty-state" colSpan={7}>Nessuna pratica per i filtri selezionati.</td></tr>}</tbody>
        </table></div>
        <button type="button" className="secondary-button agency-export" disabled={!filtered.length} onClick={() => exportCsv(filtered, store.agencyCommissionMovements, store.sources)}>
          <Download size={16}/> Esporta registro CSV
        </button>
      </section>
      {showEditor && <section className="panel" ref={casePanel} aria-label="Modifica pratica provvigionale">
        <div className="panel-heading"><h2>{current ? "Modifica pratica" : "Nuova pratica provvigionale"}</h2>
          <button className="secondary-button" type="button" onClick={() => { setShowEditor(false); setError(""); }}>Chiudi</button></div>
        {quote && <p className="muted-text">Preventivo collegato: {quote.name ?? quote.selectedOfferName} del {formatDate(quote.quoteDate)}.
          {editorOffer?.supplier === "MET" && " La pratica usa il prospetto AGF60. Il preventivo conserva la propria stima."}</p>}
        <form onSubmit={saveCase}>
          <div className="agency-fields">
            {current ? <p><strong>{current.customerName}</strong><br/>{current.podPdr}</p> : <label>Cliente e POD/PDR
              <select required value={editor.customerId} onChange={event => {
                const next = store.customers.find(item => item.id === event.target.value);
                setEditor({ ...editor, customerId: event.target.value,
                  offerId: editorOffer?.commodity === next?.commodity ? editor.offerId : "",
                  scenario: quote || !next || next.commodity === "non_definito" ||
                    next.commodity === customer?.commodity || next.commodity === editorOffer?.commodity
                    ? editor.scenario : defaultAgencyScenario(next.commodity),
                });
              }}><option value="">Seleziona un punto già associato</option>
                {customerChoices.filter(item => item.commodity !== "non_definito").map(item =>
                  <option value={item.id} key={item.id}>{item.name} — {item.podPdr}</option>)}</select></label>}
            {current ? <p><strong>{offerName(current.offer)}</strong><br/>{current.offer.source}</p> : <label>Offerta
              <select required value={editor.offerId} onChange={event => setEditor({ ...editor, offerId: event.target.value })}>
                <option value="">Seleziona il livello del mandato</option>{editorChoices.map(offer =>
                  <option value={offer.id} key={offer.id}>{offerName(offer)} / {commodities[offer.commodity]}</option>)}
              </select></label>}
            <label>Avvio fornitura<input required type="date" disabled={Boolean(current)} value={editor.startDate}
              onChange={event => setEditor({ ...editor, startDate: event.target.value })}/></label>
          </div>
          {editorOffer && <ScenarioFields offer={editorOffer} scenario={editor.scenario} onChange={next => setEditor({ ...editor, scenario: next })} />}
          <label>Note<textarea value={editor.notes} onChange={event => setEditor({ ...editor, notes: event.target.value })} /></label>
          {editorError && <p className="alert error" role="status">{editorError}</p>}
          {editorEstimate && editorOffer && <EstimateDetail offer={editorOffer} estimate={editorEstimate} />}
          {!customerChoices.length && !current && <p className="muted-text">Pre-associa il POD/PDR alla fonte per collegarlo alla pratica.</p>}
          <button type="submit" className="primary-button" disabled={busy || Boolean(editorError) || !ledgerAvailable}>Salva pratica</button>
        </form>
      </section>}
      {opened && !showEditor && <section className="panel" ref={casePanel} aria-label="Dettaglio pratica provvigionale">
        <div className="panel-heading"><div><h2>{opened.customerName}</h2>
          <p className="muted-text">{opened.podPdr} · {offerName(opened.offer)} · Avvio {formatDate(opened.startDate)}</p></div>
          <div className="agency-tabs">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => editCase(opened)}>Modifica ipotesi e note</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void toggleArchive(opened)}>{opened.archivedAt ? "Riapri pratica" : "Archivia pratica"}</button>
          </div>
        </div>
        {opened.notes && <p>{opened.notes}</p>}
        <EstimateDetail offer={opened.offer} estimate={estimateAgencyCommission(opened.offer, opened.scenario)} />
        <h3>Movimenti da estratti e incassi</h3>
        <form key={opened.id} className="agency-fields" onSubmit={saveMovement}>
          <label>Tipo<select name="kind">{Object.entries(agencyMovementLabels).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
          <label>Importo in euro<input name="amount" inputMode="decimal" required /></label>
          <label>Data<input name="date" type="date" defaultValue={italyDate()} max={italyDate()} required /></label>
          <label>Riferimento estratto o pagamento<input name="reference" /></label>
          <button type="submit" className="primary-button" disabled={busy || !ledgerAvailable}>Registra movimento</button>
        </form>
        <div className="table-wrap"><table className="agency-data"><thead><tr><th>Data</th><th>Tipo</th><th>Riferimento</th><th>Importo</th></tr></thead>
          <tbody>{openedMovements.map(item => <tr key={item.id}>
            <td>{formatDate(item.date)}</td><td>{agencyMovementLabels[item.kind]}</td><td>{item.reference}</td>
            <td>{formatEuro(item.kind === "storno" || item.kind === "rimborso" ? -item.amount : item.amount)}</td>
          </tr>)}
          {!openedMovements.length && <tr><td className="empty-state" colSpan={4}>Nessun movimento registrato.</td></tr>}</tbody>
        </table></div>
      </section>}
    </>}
  </div>;
}

function AgencyGroup({ group, ranked, activeOfferIds, alperiaTariffs, selectedOfferId, setSelectedOfferId, newCase, canCreate }: {
  group: string;
  ranked: { offer: AgencyOffer; estimate: AgencyEstimate }[];
  activeOfferIds: Set<string>;
  alperiaTariffs: ReadonlyMap<string, LinkedTariff[]>;
  selectedOfferId: string;
  setSelectedOfferId: (value: string) => void;
  newCase: (offer: AgencyOffer) => void;
  canCreate: boolean;
}) {
  return <>
    <tr className="agency-category"><th colSpan={6} scope="rowgroup">{group}</th></tr>
    {ranked.map(({ offer, estimate }) => <tr key={offer.id} className={activeOfferIds.has(offer.id) ? "agency-active-offer" : undefined}>
      <td><strong>{offer.name}</strong>{offer.kind === "alperia"
        ? (alperiaTariffs.get(offer.id)?.map(tariff => <small key={tariff.code}>
            {tariff.name} · {tariff.mixed ? "Misto" : pricingLabels[tariff.pricingType]}
            {tariff.active ? "" : ` · Non attiva${tariff.validThrough ? ` (CTE fino al ${formatDate(tariff.validThrough)})` : ""}`}
          </small>) ?? <small className="muted-text">Solo livello provvigionale</small>)
        : activeOfferIds.has(offer.id) && <small>Nel preventivatore</small>}</td>
      <td>{formatEuro(estimate.firstYear)}</td><td>{formatEuro(estimate.secondYear)}</td>
      <td><strong>{formatEuro(estimate.total)}</strong>{estimate.post > 0 && <small>Post a parte {formatEuro(estimate.post)}</small>}</td>
      <td>{estimate.warnings[0] || "—"}</td>
      <td><div className="agency-tabs">
        <button type="button" className="secondary-button" aria-pressed={selectedOfferId === offer.id}
          onClick={() => setSelectedOfferId(selectedOfferId === offer.id ? "" : offer.id)}>Dettaglio</button>
        <button type="button" className="secondary-button" disabled={!canCreate} onClick={() => newCase(offer)}>Usa in pratica</button>
      </div></td>
    </tr>)}
  </>;
}
