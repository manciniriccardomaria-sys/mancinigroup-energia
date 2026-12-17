"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { ArrowLeftRight, Calculator, ClipboardList, Flame, Folder, FolderOpen, Pencil, Plus, Search, Zap } from "lucide-react";
import { formatDate, normalizePodPdr } from "@/lib/normalize";
import { folderIsComplete, readCustomerDocuments, stageRequiresSignatures, summarizeCustomerDocuments, type FolderSummary } from "@/lib/customer-documents";
import type { ManagedOffer } from "@/lib/offers";
import { convertPendingQuote, pendingQuoteStatus, pendingQuoteStatusLabels, quoteBoardStage, quoteBoardStageLabels, savePendingQuote, setPendingQuoteStatus, setQuoteBoardStage, visiblePendingQuotes } from "@/lib/pending-quotes";
import { hasQuoteCte } from "@/lib/quote-cte";
import { deleteQuoteBill, MAX_BILL_FILES, uploadQuoteBill, validateBillFile } from "@/lib/quote-bill-files";
import { activeSourcesForUser, isPersonalUser } from "@/lib/view-model";
import type { EnergyQuote, PendingEnergyQuote, PendingQuoteStatus, QuoteBillAttachment, QuoteBoardStage, SessionUser, StoreData } from "@/lib/types";
import { QuoteBillAttachments } from "./quote-bill-attachments";
import { CustomerDocumentsDialog, type CustomerFolderSupply } from "./customer-documents-panel";

type Props = {
  store: StoreData;
  user: SessionUser;
  mutateStore: (change: (draft: StoreData) => void, message: string) => Promise<boolean>;
  onPrepare: (quote: PendingEnergyQuote) => void;
  kanban?: boolean;
  requestToEdit?: PendingEnergyQuote;
  onCloseRequest?: () => void;
};

const boardStages = Object.keys(quoteBoardStageLabels) as QuoteBoardStage[];
const boardColumns = ["preventivati", "accettati", "firmati", "caricati"] as const satisfies readonly QuoteBoardStage[];
const signedStages: QuoteBoardStage[] = ["accettati", "firmati", "caricati", "attivi"];
type BoardSupply = CustomerFolderSupply & { stage: QuoteBoardStage; supplier?: "ALPERIA" | "MET" | "AGF" };
type BoardCard = { supplies: BoardSupply[]; stage: QuoteBoardStage };
const commodities = ["luce", "gas"] as const;
type Commodity = typeof commodities[number];

function queuePartner(quote: PendingEnergyQuote, partner?: PendingEnergyQuote) {
  if (!partner || partner.pairedPracticeId !== quote.id || partner.commodity === quote.commodity ||
      partner.sourceId !== quote.sourceId || partner.customerType !== quote.customerType) return undefined;
  const stages = [quoteBoardStage(quote), quoteBoardStage(partner)];
  return stages.includes("in_coda") && stages.every((stage) => stage === "in_coda" || stage === "preventivati")
    ? partner : undefined;
}

function normalizedIdentity(value: string) {
  return value.trim().toLocaleLowerCase("it");
}

function boardAddressLines(address: string | undefined) {
  if (!address) return ["Indirizzo da inserire"];

  // A CAP followed by a city also identifies the split in older entries without a comma.
  const parts = address.match(/^(.+?)[,;\s]+(\d{5}(?!\d)[,\s]+\p{L}.*)$/u);
  if (parts) return [parts[1].trim(), parts[2].trim()];

  const separator = Math.max(address.lastIndexOf(","), address.lastIndexOf(";"));
  const locality = address.slice(separator + 1).trim();
  return separator > 0 && /\p{L}/u.test(locality) ? [address.slice(0, separator).trim(), locality] : [address];
}

const supplierLogos = {
  ALPERIA: { name: "Alperia", src: "/supplier-logos/alperia.png", width: 173, height: 58 },
  MET: { name: "MET", src: "/supplier-logos/met.png", width: 120, height: 84 },
  AGF: { name: "AGF Energy", src: "/supplier-logos/agf.png", width: 200, height: 50 }
};

function offerSupplier(quote: EnergyQuote, offer?: ManagedOffer) {
  if (offer?.supplier) return offer.supplier;
  const code = quote.selectedOfferCode.trim().toUpperCase();
  const name = quote.selectedOfferName.trim();
  if (code.startsWith("045427") || /^alperia\b/i.test(name)) return "ALPERIA";
  if (code.startsWith("026846") || /^met\b/i.test(name)) return "MET";
  if (code.startsWith("AGF") || /^agf\b/i.test(name)) return "AGF";
}

export function PendingQuotesPanel({ store, user, mutateStore, onPrepare, kanban = false, requestToEdit, onCloseRequest }: Props) {
  const [editing, setEditing] = useState<PendingEnergyQuote | "new">();
  const [documentPractice, setDocumentPractice] = useState<BoardCard & { target?: QuoteBoardStage }>();
  const [quoteSelection, setQuoteSelection] = useState<{ card: BoardCard; name: string }>();
  const quoteSelectionDialog = useRef<HTMLDialogElement>(null);
  const [folderSummaries, setFolderSummaries] = useState<Record<string, FolderSummary>>({});
  const queueDrawer = useRef<HTMLDetailsElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [queueSelection, setQueueSelection] = useState<Commodity | "luce_gas">();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<PendingQuoteStatus | "tutti">("tutti");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [converting, setConverting] = useState<PendingEnergyQuote>();
  const [podPdr, setPodPdr] = useState("");
  const requests = visiblePendingQuotes(store, user).filter((quote) => !quote.trashedAt);
  const boardPracticeIds = kanban ? requests.map((quote) => quote.id).sort().join(",") : "";
  useEffect(() => {
    if (quoteSelection && !quoteSelectionDialog.current?.open) quoteSelectionDialog.current?.showModal();
  }, [quoteSelection]);

  useEffect(() => {
    if (!boardPracticeIds) return;
    let active = true;
    async function readStatuses() {
      const ids = boardPracticeIds.split(",");
      for (let start = 0; active && start < ids.length; start += 8) {
        const results = await Promise.allSettled(ids.slice(start, start + 8).map(async (id) =>
          [id, summarizeCustomerDocuments(await readCustomerDocuments(id))] as const));
        if (!active) return;
        const statuses = Object.fromEntries(results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []));
        setFolderSummaries((current) => ({ ...statuses, ...current }));
      }
    }
    void readStatuses();
    return () => { active = false; };
  }, [boardPracticeIds]);
  const filtered = requests.filter((quote) => (statusFilter === "tutti" || pendingQuoteStatus(quote) === statusFilter)
    && `${quote.firstName} ${quote.lastName} ${quote.phone ?? ""} ${quote.notes ?? ""} ${quote.podPdr ?? ""} ${folderSummaries[quote.id]?.address ?? ""} ${store.sources.find((source) => source.id === quote.sourceId)?.name ?? ""}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999") || b.createdAt.localeCompare(a.createdAt));
  const current = requestToEdit ?? (editing && editing !== "new" ? editing : undefined);
  const requestsById = new Map(requests.map((quote) => [quote.id, quote]));
  const useQueueForm = (kanban || Boolean(requestToEdit)) && (!current || quoteBoardStage(current) === "in_coda");
  const paired = current?.pairedPracticeId ? queuePartner(current, requestsById.get(current.pairedPracticeId)) : undefined;
  const queueCommodity = paired ? "luce_gas" : queueSelection ?? current?.commodity ?? "luce";
  const sources = activeSourcesForUser(user, store.sources);
  const matchedCustomer = converting && podPdr.trim() ? store.customers.find((customer) => customer.podPdrNorm === normalizePodPdr(podPdr)) : undefined;
  const differentSource = matchedCustomer && matchedCustomer.sourceId !== converting?.sourceId;

  function showForm() {
    if (kanban) window.scrollTo({ top: 0 });
  }

  function edit(quote: PendingEnergyQuote | "new") {
    setEditing(quote); setFiles([]); setQueueSelection(undefined); setError(""); setConverting(undefined);
    showForm();
  }

  function closeForm() {
    setEditing(undefined);
    setFiles([]);
    setQueueSelection(undefined);
    onCloseRequest?.();
  }

  async function saveQueueRequest(data: FormData, firstName: string, lastName: string, uploaded: QuoteBillAttachment[]) {
    const selected = queueCommodity === "luce_gas" ? commodities : [queueCommodity];
    const supplies = selected.map((commodity) => ({
      commodity,
      existing: current?.commodity === commodity ? current : paired?.commodity === commodity ? paired : undefined,
      files: data.getAll(`bills-${commodity}`).filter((entry): entry is File => entry instanceof File && Boolean(entry.name)),
      attachments: [] as QuoteBillAttachment[]
    }));
    for (const supply of supplies) {
      if ((supply.existing?.attachments?.length ?? 0) + supply.files.length > MAX_BILL_FILES) {
        throw new Error("Puoi allegare fino a cinque bollette per fornitura.");
      }
      supply.files.forEach(validateBillFile);
    }

    const sourceId = isPersonalUser(user) ? user.sourceId : current?.sourceId;
    for (const supply of supplies) {
      for (const file of supply.files) {
        const attachment = await uploadQuoteBill(file, user, supply.existing?.createdBy ?? user.id, sourceId);
        supply.attachments.push(attachment);
        uploaded.push(attachment);
      }
    }

    return mutateStore((draft) => {
      const byId = new Map(visiblePendingQuotes(draft, user).map((quote) => [quote.id, quote]));
      const active = current ? byId.get(current.id) : undefined;
      const activePartner = active?.pairedPracticeId ? queuePartner(active, byId.get(active.pairedPracticeId)) : undefined;
      if ((current && (!active || active.trashedAt || quoteBoardStage(active) !== "in_coda")) || activePartner?.id !== paired?.id) {
        throw new Error("La pratica è stata aggiornata. Riaprila prima di salvare.");
      }
      const saved = supplies.map(({ commodity, existing, attachments }) => {
        const live = existing ? byId.get(existing.id) : undefined;
        if (existing && (!live || live.trashedAt || live.commodity !== commodity || live.sourceId !== sourceId)) {
          throw new Error("La fornitura è stata aggiornata. Riapri la pratica prima di salvare.");
        }
        const allAttachments = [...(live?.attachments ?? []), ...attachments];
        if (allAttachments.length > MAX_BILL_FILES) throw new Error("Puoi allegare fino a cinque bollette per fornitura.");
        return savePendingQuote(draft, user, {
          firstName, lastName, commodity, sourceId,
          phone: live?.phone,
          notes: live?.notes,
          dueDate: live?.dueDate,
          customerType: live?.customerType ?? active?.customerType ?? "RES",
          attachments: allAttachments
        }, live?.id);
      });
      const [electricity, gas] = saved;
      if (gas) {
        electricity.pairedPracticeId = gas.id;
        gas.pairedPracticeId = electricity.id;
      }
    }, current ? "Richiesta aggiornata." : "Richiesta inserita in coda.");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const uploaded: QuoteBillAttachment[] = [];
    setSaving(true); setError("");
    try {
      const firstName = String(data.get("firstName") ?? "").trim();
      const lastName = String(data.get("lastName") ?? "").trim();
      if (!firstName || !lastName) throw new Error("Inserisci nome e cognome del cliente.");
      if (useQueueForm) {
        if (await saveQueueRequest(data, firstName, lastName, uploaded)) {
          if (queueDrawer.current) queueDrawer.current.open = true;
          closeForm();
        } else {
          await Promise.allSettled(uploaded.map((file) => deleteQuoteBill(file)));
        }
        return;
      }
      if ((current?.attachments?.length ?? 0) + files.length > MAX_BILL_FILES) throw new Error("Puoi allegare fino a cinque bollette per preventivo.");
      files.forEach(validateBillFile);
      const sourceId = isPersonalUser(user) ? user.sourceId : String(data.get("sourceId") ?? current?.sourceId ?? "") || undefined;
      for (const file of files) uploaded.push(await uploadQuoteBill(file, user, current?.createdBy ?? user.id, sourceId));
      const saved = await mutateStore((draft) => savePendingQuote(draft, user, {
        firstName, lastName,
        phone: String(data.get("phone") ?? ""),
        commodity: String(data.get("commodity") ?? current?.commodity ?? "luce") as PendingEnergyQuote["commodity"],
        customerType: String(data.get("customerType")) as PendingEnergyQuote["customerType"],
        sourceId,
        dueDate: String(data.get("dueDate") ?? ""),
        notes: String(data.get("notes") ?? ""),
        driveFolderUrl: data.get("driveFolderUrl")?.toString(),
        attachments: [...(current?.attachments ?? []), ...uploaded]
      }, current?.id), current ? "Richiesta aggiornata." : "Richiesta inserita in coda.");
      if (saved) {
        if (!current && queueDrawer.current) queueDrawer.current.open = true;
        closeForm();
      }
      else await Promise.allSettled(uploaded.map((file) => deleteQuoteBill(file)));
    } catch (problem) {
      await Promise.allSettled(uploaded.map((file) => deleteQuoteBill(file)));
      setError(problem instanceof Error ? problem.message : "Caricamento bollette non riuscito.");
    } finally { setSaving(false); }
  }

  async function changeStatus(quote: PendingEnergyQuote, status: PendingQuoteStatus) {
    setError("");
    if (status === "convertito") {
      setConverting(quote); setPodPdr(quote.podPdr ?? ""); setEditing(undefined);
      showForm();
      return;
    }
    setSaving(true);
    try { await mutateStore((draft) => setPendingQuoteStatus(draft, user, quote.id, status), "Stato del preventivo aggiornato."); }
    finally { setSaving(false); }
  }

  async function moveCard(card: BoardCard, stage: QuoteBoardStage) {
    setSaving(true); setError("");
    try {
      if (stageRequiresSignatures(stage)) {
        const documents = await Promise.all(card.supplies.map(({ practice }) => readCustomerDocuments(practice.id, true)));
        if (!documents.every((item) => item.files?.signedCte?.id) || !documents.some((item) => item.files?.signedPda?.id)) {
          setDocumentPractice({ ...card, target: stage });
          return false;
        }
      }
      const saved = await mutateStore((draft) => {
        for (const { practice } of card.supplies) {
          const partner = card.supplies.find((item) => item.practice.id !== practice.id);
          setQuoteBoardStage(draft, user, practice.id, stage, partner?.practice.id);
        }
      }, `Pratica spostata in ${quoteBoardStageLabels[stage]}.`);
      if (saved && stage === "in_coda" && queueDrawer.current) queueDrawer.current.open = true;
      return saved;
    } catch {
      setError("Impossibile verificare i documenti firmati. Riprova.");
      return false;
    }
    finally { setSaving(false); }
  }

  const cardsByStage = new Map(boardStages.map((stage) => [stage, [] as BoardCard[]]));
  const archivedById = new Map(kanban ? store.energyQuotes.map((quote) => [quote.id, quote]) : []);
  const offersByCode = new Map(kanban ? store.managedOffers.map((offer) => [offer.code, offer]) : []);
  if (kanban) {
    const customersById = new Map(store.customers.map((customer) => [customer.id, customer]));
    const matches = new Set(filtered.map((quote) => quote.id));
    const grouped = new Map<string, BoardSupply[]>();
    for (const quote of requests) {
      const customer = quote.convertedCustomerId ? customersById.get(quote.convertedCustomerId) : undefined;
      const saved = quote.completedQuoteId ? archivedById.get(quote.completedQuoteId) : undefined;
      const supplier = saved ? offerSupplier(saved, offersByCode.get(saved.selectedOfferCode)) : undefined;
      const stage = quoteBoardStage(quote, customer);
      const address = folderSummaries[quote.id]?.address;
      const identity = normalizedIdentity(`${quote.firstName} ${quote.lastName}`);
      const partner = quote.pairedPracticeId ? queuePartner(quote, requestsById.get(quote.pairedPracticeId)) : undefined;
      const key = partner ? [quote.id, partner.id].sort().join(":") : supplier && address && identity
        ? JSON.stringify([supplier, identity, normalizedIdentity(address), quote.customerType, quote.sourceId ?? "", stage === "ko"]) : quote.id;
      const existing = grouped.get(key) ?? [];
      existing.push({ practice: quote, stage, supplier, offerName: saved?.selectedOfferName, cteAttachment: saved?.cteAttachment });
      grouped.set(key, existing);
    }
    for (const group of grouped.values()) {
      const candidate = group.length === 2 && group[0].practice.commodity !== group[1].practice.commodity;
      const cards = candidate ? [group.sort((a, b) => Number(a.practice.commodity === "gas") - Number(b.practice.commodity === "gas"))] : group.map((supply) => [supply]);
      for (const supplies of cards) {
        if (!supplies.some(({ practice }) => matches.has(practice.id))) continue;
        const stage = boardStages[Math.min(...supplies.map((supply) => boardStages.indexOf(supply.stage)))];
        cardsByStage.get(stage)?.push({ supplies, stage });
      }
    }
  }

  function renderCards(stage: QuoteBoardStage) {
    const cards = cardsByStage.get(stage) ?? [];
    if (!cards.length) return <p className="quote-board-empty">Nessuna pratica</p>;
    return <ul className="quote-board-cards">
      {cards.map((card) => {
        const [{ practice: quote, supplier, offerName }] = card.supplies;
        const name = `${quote.firstName} ${quote.lastName}`.trim() || "Cliente senza nome";
        const logo = stage !== "in_coda" && supplier ? supplierLogos[supplier] : undefined;
        const addressLines = boardAddressLines(folderSummaries[quote.id]?.address);
        const hasPair = card.supplies.length > 1;
        const editLabel = `${hasPair || offerName ? "Modifica preventivo" : "Prepara preventivo"} di ${name}`;
        const moveLabel = `Sposta pratica di ${name}`;
        const incompleteFolder = !folderIsComplete(card.supplies.map((item) => item.practice), folderSummaries, card.supplies.some((item) => signedStages.includes(item.stage)),
          new Set(card.supplies.filter((item) => hasQuoteCte(item.cteAttachment)).map((item) => item.practice.id)));
        return <li className="quote-board-card" key={quote.id}>
          <div className="quote-board-card-header">
            <h3>{name}</h3>
            <div className="quote-board-actions">
              <button className={`icon-button quote-board-icon${incompleteFolder ? " quote-board-folder-empty" : ""}`} type="button" disabled={saving}
                title={incompleteFolder ? "Cartella cliente · documenti o dati mancanti" : "Cartella cliente completa"}
                aria-label={`Apri cartella cliente di ${name}`} aria-haspopup="dialog" onClick={() => setDocumentPractice(card)}>
                <Folder size={15} aria-hidden="true" />
              </button>
              <button className="icon-button quote-board-icon" type="button" disabled={saving} title={editLabel}
                aria-label={editLabel} aria-haspopup={hasPair ? "dialog" : undefined}
                onClick={() => hasPair ? setQuoteSelection({ card, name }) : onPrepare(quote)}>
                <Pencil size={14} aria-hidden="true" />
              </button>
              <div className="icon-button quote-board-icon quote-board-move" title={moveLabel}>
                <ArrowLeftRight size={14} aria-hidden="true" />
                <select aria-label={moveLabel} value={stage} disabled={saving} onChange={(event) => void moveCard(card, event.target.value as QuoteBoardStage)}>
                  {boardStages.map((option) => <option key={option} value={option}>{quoteBoardStageLabels[option]}</option>)}
                </select>
              </div>
            </div>
          </div>
          {stage !== "in_coda" && <small className="quote-board-address">
            {addressLines.map((line, index) => <span key={index}>{line}</span>)}
          </small>}
          <div className="quote-board-meta">
            {card.supplies.map(({ practice: item }) => {
              const commodity = item.commodity === "luce" ? "Luce" : "Gas";
              const Icon = item.commodity === "luce" ? Zap : Flame;
              return <span key={item.id} className="quote-board-commodity" data-commodity={item.commodity} role="img" aria-label={commodity} title={commodity}><Icon size={15} aria-hidden="true" /></span>;
            })}
            {stage !== "in_coda" && <span>{quote.customerType === "RES" ? "Residenziale" : "Business"}</span>}
            {logo && <Image className="quote-board-logo" src={logo.src} width={logo.width} height={logo.height} alt={logo.name} title={offerName} />}
            {stage !== "in_coda" && !logo && offerName && <span className="quote-board-offer" title={offerName}>{offerName}</span>}
            {stage !== "in_coda" && quote.dueDate && <span>Entro il {formatDate(quote.dueDate)}</span>}
            {stage !== "in_coda" && quote.driveFolderUrl && <a className="quote-board-drive" href={quote.driveFolderUrl} target="_blank" rel="noopener noreferrer" aria-label="Cartella Drive" title="Cartella Drive"><FolderOpen size={15} aria-hidden="true" /></a>}
          </div>
        </li>;
      })}
    </ul>;
  }

  async function convert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!converting) return;
    setSaving(true); setError("");
    try {
      const saved = await mutateStore((draft) => convertPendingQuote(draft, user, converting.id, podPdr), "Preventivo convertito: contratto associato alla fonte.");
      if (saved) setConverting(undefined);
    } finally { setSaving(false); }
  }

  return (
    <section className={requestToEdit ? "quote-board-request print-hidden" : `panel pending-quotes-panel print-hidden${kanban ? " quote-board-panel" : ""}`} aria-label={kanban ? "Kanban pratiche" : requestToEdit ? "Dati pratica" : undefined} aria-labelledby={kanban || requestToEdit ? undefined : "pending-quotes-title"}>
      {quoteSelection && <dialog ref={quoteSelectionDialog} className="panel saved-quote-dialog quote-board-quote-dialog"
        aria-labelledby="quote-board-quote-title" onClose={() => setQuoteSelection(undefined)}>
        <h2 id="quote-board-quote-title">Modifica preventivo</h2>
        <p>{quoteSelection.name}</p>
        <div className="operations-actions">
          {quoteSelection.card.supplies.map(({ practice }) => {
            const Icon = practice.commodity === "luce" ? Zap : Flame;
            return <button key={practice.id} className="primary-button" type="button" onClick={() => {
              quoteSelectionDialog.current?.close();
              onPrepare(practice);
            }}><Icon size={16} aria-hidden="true" /> {practice.commodity === "luce" ? "Luce" : "Gas"}</button>;
          })}
          <button className="secondary-button" type="button" onClick={() => quoteSelectionDialog.current?.close()}>Annulla</button>
        </div>
      </dialog>}
      {documentPractice && <CustomerDocumentsDialog key={documentPractice.supplies[0].practice.id} supplies={documentPractice.supplies} user={user}
        showSigned={Boolean(documentPractice.target || documentPractice.supplies.some((item) => signedStages.includes(item.stage)))}
        pendingStage={documentPractice.target} onClose={() => setDocumentPractice(undefined)}
        onDocuments={(documents) => setFolderSummaries((current) => ({
          ...current, ...Object.fromEntries(Object.entries(documents).map(([id, value]) => [id, summarizeCustomerDocuments(value)]))
        }))}
        onMove={async () => documentPractice.target
          ? moveCard(documentPractice, documentPractice.target) : false} />}
      {!requestToEdit && <div className="section-heading">
        {kanban ? <label className="quote-board-search"><Search size={16} aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} type="search" aria-label="Cerca pratica" placeholder="Cerca pratica" /></label> : <div>
          <p className="eyebrow"><ClipboardList size={16} aria-hidden="true" /> Richieste e bollette</p>
          <h2 id="pending-quotes-title">Preventivi da gestire ({requests.length})</h2>
          <p className="muted-text">Carica le bollette e segui il preventivo fino alla conversione.</p>
        </div>}
        <button className="primary-button" disabled={saving} type="button" onClick={() => edit("new")}><Plus size={18} aria-hidden="true" /> {kanban ? "Nuova pratica" : "Aggiungi preventivo da fare"}</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {(editing || requestToEdit) && <form className="pending-quote-form" key={current?.id ?? "new"} onSubmit={submit}>
        <h3>{current ? "Modifica richiesta" : kanban ? "Nuova pratica in coda" : "Nuovo preventivo da fare"}</h3>
        <fieldset disabled={saving}>
        <div className="pending-quote-fields">
          <label>Nome<input name="firstName" required defaultValue={current?.firstName} /></label>
          <label>Cognome<input name="lastName" required defaultValue={current?.lastName} /></label>
          {useQueueForm ? <>
            <label>Fornitura<select name="queueCommodity" value={queueCommodity} disabled={Boolean(paired)}
              onChange={(event) => setQueueSelection(event.target.value as Commodity | "luce_gas")}>
              {(!current || current.commodity === "luce") && <option value="luce">Luce</option>}
              {(!current || current.commodity === "gas") && <option value="gas">Gas</option>}
              <option value="luce_gas">Luce e Gas</option>
            </select></label>
            {commodities.map((commodity) => {
              const show = queueCommodity === "luce_gas" || queueCommodity === commodity;
              const existing = current?.commodity === commodity ? current : paired?.commodity === commodity ? paired : undefined;
              return <div key={commodity} className="pending-quote-notes" hidden={!show}>
                <label>Bollette {commodity === "luce" ? "Luce" : "Gas"}<input name={`bills-${commodity}`} type="file"
                  disabled={!show} multiple accept=".pdf,.png,.jpg,.jpeg,.webp" />
                  <small>Fino a 5 file PDF, JPG, PNG o WebP, massimo 10 MB ciascuno.</small>
                </label>
                {existing?.attachments?.length ? <QuoteBillAttachments quote={existing} /> : null}
              </div>;
            })}
          </> : <>
            <label>Fornitura<select name="commodity" disabled={Boolean(current?.convertedCustomerId)} defaultValue={current?.commodity ?? "luce"}><option value="luce">Luce</option><option value="gas">Gas</option></select></label>
            <label>Tipologia cliente<select name="customerType" defaultValue={current?.customerType ?? "RES"}><option value="RES">Residenziale</option><option value="BUS">Business</option></select></label>
            {!kanban && !requestToEdit && <>
              <label className="pending-quote-notes">Allegati<input name="bills" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={(event) => { setFiles(Array.from(event.target.files ?? [])); setError(""); }} /><small>Fino a 5 file PDF, JPG, PNG o WebP, massimo 10 MB ciascuno.</small></label>
              {files.length > 0 && <p className="pending-quote-notes">Da caricare: {files.map((file) => file.name).join(", ")}</p>}
              {current?.attachments?.length ? <div className="pending-quote-notes"><p>Bollette già caricate</p><QuoteBillAttachments quote={current} /></div> : null}
            </>}
            {(kanban || requestToEdit) && <label className="pending-quote-notes">Link alla cartella Google Drive<input name="driveFolderUrl" type="url" defaultValue={current?.driveFolderUrl} /></label>}
            <details className="pending-quote-notes" open={!kanban && !requestToEdit}>
              <summary>Altri dati</summary>
              <div className="pending-quote-fields">
                <label>Telefono<input name="phone" type="tel" defaultValue={current?.phone} /></label>
                {!isPersonalUser(user) && <label>Fonte<select name="sourceId" disabled={Boolean(current?.convertedCustomerId)} defaultValue={current?.sourceId ?? ""}><option value="">Da assegnare</option>{sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label>}
                <label>Da fare entro<input name="dueDate" type="date" defaultValue={current?.dueDate} /></label>
                <label className="pending-quote-notes">Note<textarea name="notes" rows={3} defaultValue={current?.notes} /></label>
              </div>
            </details>
          </>}
        </div>
        <div className="operations-actions"><button className="primary-button" type="submit">{saving ? "Caricamento e salvataggio…" : "Salva richiesta"}</button><button className="secondary-button" type="button" onClick={closeForm}>Annulla</button></div>
        </fieldset>
      </form>}
      {converting && <form className="pending-quote-form" onSubmit={convert}>
        <h3>Converti il preventivo di {converting.firstName} {converting.lastName}</h3>
        <p>Fonte: <strong>{store.sources.find((source) => source.id === converting.sourceId)?.name ?? "Da assegnare"}</strong></p>
        <label>{converting.commodity === "luce" ? "POD del contratto" : "PDR del contratto"}<input required disabled={saving} value={podPdr} onChange={(event) => setPodPdr(event.target.value)} placeholder={converting.commodity === "luce" ? "IT001E12345678" : "14 cifre"} /></label>
        <p className="muted-text">Il contratto sarà associato alla fonte e riconosciuto nei caricamenti successivi.</p>
        {matchedCustomer && <p role={differentSource ? "alert" : undefined}>{differentSource ? "Questo POD/PDR è già associato a un’altra fonte: verifica l’abbinamento in Associa." : `Contratto già presente: ${matchedCustomer.name}. Verrà collegato senza creare duplicati.`}</p>}
        {!converting.sourceId && <p role="alert">Assegna una fonte dalla modifica della richiesta prima di convertire.</p>}
        <div className="operations-actions"><button className="primary-button" disabled={saving || Boolean(differentSource) || !converting.sourceId} type="submit">{saving ? "Conversione…" : "Conferma conversione"}</button><button className="secondary-button" disabled={saving} type="button" onClick={() => setConverting(undefined)}>Annulla</button></div>
      </form>}
      {!requestToEdit && (kanban ? <>
        <details ref={queueDrawer} className="quote-board-drawer quote-board-queue" data-stage="in_coda">
          <summary>{quoteBoardStageLabels.in_coda} <span>{cardsByStage.get("in_coda")?.length}</span></summary>
          {renderCards("in_coda")}
        </details>
        <div className="quote-board">
          {boardColumns.map((stage) => <section key={stage} className="quote-board-column" data-stage={stage} aria-labelledby={`quote-board-${stage}`}>
            <h2 id={`quote-board-${stage}`}>{quoteBoardStageLabels[stage]} <span>{cardsByStage.get(stage)?.length}</span></h2>
            {renderCards(stage)}
          </section>)}
        </div>
        <details className="quote-board-drawer quote-board-active" data-stage="attivi" open>
          <summary>{quoteBoardStageLabels.attivi} <span>{cardsByStage.get("attivi")?.length}</span></summary>
          {renderCards("attivi")}
        </details>
        <details className="quote-board-drawer quote-board-ko">
          <summary>KO <span>{cardsByStage.get("ko")?.length}</span></summary>
          {renderCards("ko")}
        </details>
      </> : <>
      <div className="operations-filters">
        <label>Cerca cliente, fonte, POD/PDR o note<input value={search} onChange={(event) => setSearch(event.target.value)} type="search" /></label>
        <label>Stato<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}><option value="tutti">Tutti</option>{Object.entries(pendingQuoteStatusLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}</select></label>
      </div>
      <div className="table-wrap"><table><thead><tr><th>Cliente</th><th>Fornitura</th><th>Fonte</th><th>Bollette</th><th>Stato</th><th>Da fare entro</th><th>Note</th><th>Azioni</th></tr></thead><tbody>
        {filtered.map((quote) => <tr key={quote.id}>
          <td><strong>{quote.firstName} {quote.lastName}</strong><small>{quote.phone || (quote.customerType === "RES" ? "Residenziale" : "Business")}</small></td>
          <td>{quote.commodity === "luce" ? "Luce" : "Gas"}{quote.podPdr && <small>{quote.podPdr}</small>}</td>
          <td>{store.sources.find((source) => source.id === quote.sourceId)?.name || "Da assegnare"}</td>
          <td><QuoteBillAttachments quote={quote} /></td>
          <td><select aria-label={`Stato di ${quote.firstName} ${quote.lastName}`} value={pendingQuoteStatus(quote)} disabled={saving || Boolean(converting) || pendingQuoteStatus(quote) === "convertito"} onChange={(event) => void changeStatus(quote, event.target.value as PendingQuoteStatus)}>{Object.entries(pendingQuoteStatusLabels).map(([status, label]) => <option key={status} value={status} disabled={status === "convertito" && isPersonalUser(user)}>{label}</option>)}</select>{isPersonalUser(user) && pendingQuoteStatus(quote) !== "convertito" && <small>Conversione a cura della sede.</small>}</td>
          <td>{quote.dueDate ? formatDate(quote.dueDate) : "—"}</td><td className="pending-quote-note-cell">{quote.notes || "—"}</td>
          <td><div className="operations-actions">{pendingQuoteStatus(quote) !== "convertito" && <button className="primary-button" disabled={saving || Boolean(converting)} type="button" onClick={() => onPrepare(quote)}><Calculator size={16} aria-hidden="true" />{quote.completedQuoteId ? "Rivedi" : "Prepara"}</button>}<button className="secondary-button" disabled={saving} type="button" onClick={() => edit(quote)}>Modifica</button></div></td>
        </tr>)}
        {!filtered.length && <tr><td colSpan={8} className="empty-state">{requests.length ? "Nessuna richiesta trovata." : "Nessun preventivo da fare. Aggiungi una richiesta per iniziare."}</td></tr>}
      </tbody></table></div>
      </>)}
    </section>
  );
}
