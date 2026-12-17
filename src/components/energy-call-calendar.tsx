"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Clock3, Phone, Upload } from "lucide-react";
import { addCalendarMonths } from "@/lib/payment-gate";
import { energyCallSourceLabel } from "@/lib/energy-call-sources";
import { formatDate, formatDateTime } from "@/lib/normalize";
import { ENERGY_CALL_CAMPAIGN, ENERGY_CALL_TRACKING_START, effectiveCallDate, energyCallCalendarDates, energyCallStatuses, isOpenEnergyCall, isTrackedEnergyCall, italyDate, mergeEnergyCalls, parseEnergyCallReport, shiftCallDay, updateEnergyCall, type EnergyCallReport } from "@/lib/energy-calls";
import type { EnergyCall, EnergyCallStatus, SessionUser, StoreData } from "@/lib/types";

type Props = { store: StoreData; user: SessionUser; mutateStore: (change: (draft: StoreData) => void, message: string) => Promise<boolean> };
const displayDay = (value: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("it-IT", { ...options, timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));

export function EnergyCallCalendar({ store, user, mutateStore }: Props) {
  const today = italyDate();
  const initialDate = today < ENERGY_CALL_TRACKING_START ? ENERGY_CALL_TRACKING_START : today;
  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [month, setMonth] = useState(`${initialDate.slice(0, 7)}-01`);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("tutti");
  const [source, setSource] = useState("");
  const [showConverted, setShowConverted] = useState(false);
  const [report, setReport] = useState<EnergyCallReport>();
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trackedCalls = store.energyCalls.filter(isTrackedEnergyCall);
  const sources = [...new Set(trackedCalls.map((call) => call.source))].filter(Boolean).sort();
  const calls = useMemo(() => store.energyCalls.filter((call) =>
    isTrackedEnergyCall(call) && (!source || call.source === source) && (status === "tutti" || call.status === status) &&
    `${call.customerName} ${call.fiscalCode} ${call.phone} ${call.alternatePhone}`.toLocaleLowerCase("it").includes(search.trim().toLocaleLowerCase("it"))
  ), [store.energyCalls, source, status, search]);
  const counts = new Map<string, number>();
  for (const call of calls) for (const date of energyCallCalendarDates(call, today)) counts.set(date, (counts.get(date) ?? 0) + 1);
  const overdue = calls.filter((call) => isOpenEnergyCall(call) && effectiveCallDate(call) < today).length;
  const converted = calls.filter((call) => call.status === "contratto_attivato");
  const selectedCalls = (showConverted ? converted : calls.filter((call) => energyCallCalendarDates(call, today).includes(selectedDate)))
    .slice().sort((a, b) => effectiveCallDate(a).localeCompare(effectiveCallDate(b)) || a.customerName.localeCompare(b.customerName, "it"));
  const firstWeekday = (new Date(`${month}T12:00:00Z`).getUTCDay() + 6) % 7;
  const firstDay = shiftCallDay(month, -firstWeekday);
  const lastDay = shiftCallDay(addCalendarMonths(month, 1), -1);
  const dayCount = Math.ceil((firstWeekday + Number(lastDay.slice(8))) / 7) * 7;
  const days = Array.from({ length: dayCount }, (_, index) => shiftCallDay(firstDay, index));

  if (user.role !== "admin" && user.role !== "operativo") return null;

  function goToday() { setSelectedDate(today); setMonth(`${today.slice(0, 7)}-01`); setShowConverted(false); }

  async function readReport(file?: File) {
    setError(""); setReport(undefined); setFileName("");
    if (!file) return;
    setBusy(true);
    try {
      const parsed = parseEnergyCallReport(await file.arrayBuffer(), file.name);
      if (!parsed.calls.length) throw new Error(parsed.excludedBeforeStart
        ? `Il report contiene solo scadenze anteriori al ${formatDate(ENERGY_CALL_TRACKING_START)}.`
        : "Nessun cliente con codice fiscale e data inizio rapporto validi.");
      setReport(parsed); setFileName(file.name);
    } catch (error) { setError(error instanceof Error ? error.message : "Lettura del file non riuscita."); }
    finally { setBusy(false); }
  }

  async function importReport() {
    if (!report) return;
    setBusy(true);
    try {
      const success = await mutateStore((draft) => { draft.energyCalls = mergeEnergyCalls(draft.energyCalls, report.calls); },
        `Report importato: ${report.calls.filter(isTrackedEnergyCall).length} chiamate dal ${formatDate(ENERGY_CALL_TRACKING_START)}. Esiti, richiami e storico precedenti conservati.`);
      if (success) { setReport(undefined); setFileName(""); }
    } finally { setBusy(false); }
  }

  return <section className="panel energy-call-calendar">
    <div className="panel-heading"><div><h2>{ENERGY_CALL_CAMPAIGN}</h2>
      <details className="energy-call-guide">
        <summary>Come funziona il calendario</summary>
        <p>Chiamate a due mesi dall’inizio del rapporto. Quelle di sabato passano al venerdì, quelle di domenica al lunedì. Sono incluse le scadenze dal {formatDate(ENERGY_CALL_TRACKING_START)}.</p>
        <p>Le chiamate compaiono nella data prevista e nelle date delle azioni registrate. I richiami sono visibili anche nella nuova data. Le chiamate arretrate ancora aperte compaiono anche oggi.</p>
      </details></div>
      <span className="status-badge">{trackedCalls.length} {trackedCalls.length === 1 ? "cliente" : "clienti"}</span></div>
    <details className="energy-call-import"><summary><Upload size={17} /> Importa / aggiorna report clienti</summary>
      <p className="muted-text">Usa il report con “Iniz. Rapp.” in colonna I. Ogni cliente genera una chiamata; gli aggiornamenti conservano esiti, note e richiami. I clienti assenti dal nuovo report restano nello storico.</p>
      <label>Report Excel<input type="file" accept=".xlsx,.xls" disabled={busy} onChange={(event) => void readReport(event.target.files?.[0])} /></label>
      {report && <div className="energy-call-preview"><strong>{fileName}</strong>
        <p>{report.totalRows} righe · {report.calls.length} chiamate · {report.excludedBeforeStart} scadenze prima dell’avvio · {report.skippedRows} righe non valide · {report.duplicateRows} duplicati · {report.missingPhones} senza telefono</p>
        <button className="primary-button" disabled={busy} onClick={() => void importReport()}>{busy ? "Importazione…" : "Importa chiamate"}</button></div>}
    </details>
    {error && <p className="alert error" role="alert">{error}</p>}
    <div className="energy-call-layout">
      <aside className="energy-call-sidebar">
        <div className="energy-call-month"><button type="button" className="icon-button" aria-label="Mese precedente" onClick={() => setMonth(addCalendarMonths(month, -1))}><ChevronLeft size={17} aria-hidden="true" /></button>
          <h3>{displayDay(month, { month: "long", year: "numeric" })}</h3>
          <button type="button" className="icon-button" aria-label="Mese successivo" onClick={() => setMonth(addCalendarMonths(month, 1))}><ChevronRight size={17} aria-hidden="true" /></button>
          <button type="button" className="secondary-button energy-call-today" onClick={goToday}>Oggi</button>
        </div>
        <div className="energy-call-days" aria-label="Calendario mensile">
          {["L", "M", "M", "G", "V", "S", "D"].map((day, index) => <span className="energy-call-weekday" key={index}>{day}</span>)}
          {days.map((date) => <button key={date} type="button" className={`energy-call-day${date.slice(0, 7) !== month.slice(0, 7) ? " outside-month" : ""}${date === selectedDate && !showConverted ? " selected" : ""}${date === today ? " today" : ""}`}
            aria-label={`${displayDay(date, { day: "numeric", month: "long", year: "numeric" })}, ${counts.get(date) ?? 0} chiamate`}
            aria-pressed={date === selectedDate && !showConverted} onClick={() => { setSelectedDate(date); setShowConverted(false); }}>
            <span>{Number(date.slice(8))}</span>{counts.has(date) && <small>{counts.get(date)}</small>}</button>)}
        </div>
        <div className="energy-call-summary-grid">
          <button type="button" className="energy-call-summary overdue" onClick={goToday}><Clock3 size={16} aria-hidden="true" /><strong>{overdue} {overdue === 1 ? "arretrata" : "arretrate"}</strong></button>
          <button type="button" className="energy-call-summary converted" onClick={() => setShowConverted((value) => !value)} aria-pressed={showConverted}><strong>{converted.length} {converted.length === 1 ? "contratto attivato" : "contratti attivati"}</strong><ChevronRight size={15} aria-hidden="true" /></button>
        </div>
      </aside>
      <div className="energy-call-detail">
        <div className="energy-call-filters"><div><h3>{showConverted ? "Contratti attivati" : displayDay(selectedDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</h3><p className="muted-text">{selectedCalls.length} {selectedCalls.length === 1 ? "chiamata mostrata" : "chiamate mostrate"}</p></div>
          <label>Cerca cliente<input type="search" placeholder="Nome, telefono o codice fiscale" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label>Esito<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="tutti">Tutti gli esiti</option>{Object.entries(energyCallStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Fonte<select value={source} onChange={(event) => setSource(event.target.value)}><option value="">Tutte le fonti</option>{sources.map((value) => <option key={value} value={value}>{energyCallSourceLabel(value)}</option>)}</select></label>
        </div>
        {!selectedCalls.length && <div className="empty-state">{store.energyCalls.length ? "Nessuna chiamata per questa selezione." : "Importa il report clienti per popolare il calendario."}</div>}
        <div className="energy-call-list">{selectedCalls.map((call) => <EnergyCallCard key={call.id} call={call} today={today} user={user} mutateStore={mutateStore} />)}</div>
      </div>
    </div>
  </section>;
}

function EnergyCallCard({ call, today, user, mutateStore }: { call: EnergyCall; today: string } & Pick<Props, "user" | "mutateStore">) {
  const [pendingStatus, setPendingStatus] = useState<EnergyCallStatus>();
  const [editedCallbackDate, setEditedCallbackDate] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const status = pendingStatus ?? call.status;
  const callbackDate = editedCallbackDate ?? call.callbackDate ?? "";
  const overdue = isOpenEnergyCall(call) && effectiveCallDate(call) < today;

  async function saveStatus(nextStatus: EnergyCallStatus, nextCallbackDate?: string) {
    setSaving(true);
    setError("");
    try {
      const saved = await mutateStore((draft) => updateEnergyCall(draft, user, call.id, nextStatus, call.notes, nextCallbackDate), "Esito chiamata salvato.");
      if (saved) {
        setPendingStatus(undefined);
        setEditedCallbackDate(undefined);
      }
    } catch (error) { setError(error instanceof Error ? error.message : "Salvataggio non riuscito."); }
    finally {
      if (nextStatus !== "da_richiamare") setPendingStatus(undefined);
      setSaving(false);
    }
  }

  function changeStatus(nextStatus: EnergyCallStatus) {
    setError("");
    setEditedCallbackDate(undefined);
    setPendingStatus(nextStatus === call.status ? undefined : nextStatus);
    if (nextStatus !== call.status && nextStatus !== "da_richiamare") void saveStatus(nextStatus);
  }

  return <article className={`energy-call-card${overdue ? " overdue" : ""}`}>
    <div className="energy-call-card-heading"><h3>{call.customerName}</h3>
      <select className="status-badge energy-call-status" aria-label={`Esito chiamata per ${call.customerName}`} value={status} disabled={saving} onChange={(event) => changeStatus(event.target.value as EnergyCallStatus)}>
        {Object.entries(energyCallStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {overdue && <span className="energy-call-overdue-label">Arretrata · {formatDate(effectiveCallDate(call))}</span>}
      <div className="energy-call-phones">
        {[call.phone, call.alternatePhone].filter(Boolean).map((phone, index) => <a className="primary-button" href={`tel:${phone.replace(/[^+\d]/g, "")}`} key={index}><Phone size={15} aria-hidden="true" /> {phone}</a>)}
        {!call.phone && <span className="muted-text">Telefono non presente nel report</span>}
      </div>
    </div>
    <div className="energy-call-metadata"><span><strong>Data prevista:</strong> {formatDate(call.dueDate)}</span><span><strong>Inizio rapporto:</strong> {formatDate(call.relationshipStartDate)}</span><span><strong>Fonte:</strong> {energyCallSourceLabel(call.source)}</span>
      <span><strong>CF / P. IVA:</strong> {call.fiscalCode}</span>{call.relationshipEndDate && <span><strong>Fine rapporto:</strong> {formatDate(call.relationshipEndDate)}</span>}</div>
    {status === "da_richiamare" && <form className="energy-call-callback" onSubmit={(event) => { event.preventDefault(); void saveStatus(status, callbackDate); }}>
      <label>Data richiamo<input type="date" min={today} required value={callbackDate} disabled={saving} onChange={(event) => setEditedCallbackDate(event.target.value)} /></label>
      <button className="primary-button" disabled={saving || (call.status === status && callbackDate === call.callbackDate)} type="submit">{saving ? "Salvataggio…" : "Salva richiamo"}</button>
    </form>}
    {error && <p role="alert" className="alert error">{error}</p>}
    {call.notes && <p className="energy-call-notes">{call.notes}</p>}
    {!!call.history.length && <details className="energy-call-history"><summary>Storico ({call.history.length})</summary><ol>{call.history.slice().reverse().map((action, index) => <li key={index}><strong>{energyCallStatuses[action.status]}</strong> · {formatDateTime(action.at)} · {action.by}{action.callbackDate && <> · Richiamo {formatDate(action.callbackDate)}</>}{action.notes && <p>{action.notes}</p>}</li>)}</ol></details>}
  </article>;
}
