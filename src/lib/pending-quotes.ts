import type { Customer, EnergyQuote, EnergyQuoteDraft, PendingEnergyQuote, PendingQuoteStatus, QuoteBoardStage, SessionUser, StoreData } from "./types";
import { isPersonalUser } from "./view-model";
import { addCustomerToStore } from "./client-store";
import { normalizePodPdr } from "./normalize";
import { energyQuoteName } from "./quote-name";

type PendingQuoteInput = Pick<PendingEnergyQuote, "firstName" | "lastName" | "phone" | "commodity" | "customerType" | "sourceId" | "notes" | "dueDate" | "attachments" | "driveFolderUrl">;

export const quoteBoardStageLabels: Record<QuoteBoardStage, string> = {
  in_coda: "In coda",
  preventivati: "Preventivati",
  accettati: "Accettati da firmare",
  firmati: "Firmati da caricare",
  caricati: "Caricati",
  attivi: "Attivi",
  ko: "KO"
};

export const pendingQuoteStatusLabels: Record<PendingQuoteStatus, string> = {
  da_preventivare: "Da preventivare",
  preventivato: "Preventivato",
  inviato_alla_fonte: "Inviato alla fonte",
  convertito: "Convertito"
};

export function pendingQuoteStatus(quote: PendingEnergyQuote): PendingQuoteStatus {
  return quote.status ?? (quote.completedQuoteId ? "preventivato" : "da_preventivare");
}

export function visiblePendingQuotes(store: StoreData, user: SessionUser) {
  return store.pendingEnergyQuotes.filter((quote) => !isPersonalUser(user) || quote.createdBy === user.id);
}

export function quoteBoardStage(quote: PendingEnergyQuote, customer?: Customer): QuoteBoardStage {
  if (quote.boardStage) return quote.boardStage;
  const status = pendingQuoteStatus(quote);
  if (status === "convertito") return customer?.status === "attivo" ? "attivi" : "accettati";
  return status === "da_preventivare" ? "in_coda" : "preventivati";
}

export function setQuoteBoardStage(store: StoreData, user: SessionUser, id: string, stage: QuoteBoardStage, pairedPracticeId?: string) {
  const pending = store.pendingEnergyQuotes.find((quote) => quote.id === id);
  if (!pending || pending.trashedAt || isPersonalUser(user) || !Object.hasOwn(quoteBoardStageLabels, stage)) throw new Error("Pratica o stato non disponibile.");
  pending.boardStage = stage;
  if (pairedPracticeId) pending.pairedPracticeId = pairedPracticeId;
  else delete pending.pairedPracticeId;
  if (pendingQuoteStatus(pending) !== "convertito") {
    if (stage === "in_coda") pending.status = "da_preventivare";
    if (stage === "preventivati" && pendingQuoteStatus(pending) !== "inviato_alla_fonte") pending.status = "preventivato";
  }
  pending.updatedAt = new Date().toISOString();
}

export function setQuoteBoardTrashed(store: StoreData, user: SessionUser, id: string, trashed: boolean) {
  const pending = store.pendingEnergyQuotes.find((quote) => quote.id === id);
  if (!pending || isPersonalUser(user)) throw new Error("Pratica non disponibile.");
  if (Boolean(pending.trashedAt) === trashed) return;
  const now = new Date().toISOString();
  if (trashed) pending.trashedAt = now;
  else delete pending.trashedAt;
  pending.updatedAt = now;
}

function driveFolderUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const url = URL.canParse(trimmed) ? new URL(trimmed) : undefined;
  if (!url || url.origin !== "https://drive.google.com" || !/^\/(?:drive\/(?:u\/\d+\/)?)?folders\/[\w-]+\/?$/.test(url.pathname)) {
    throw new Error("Inserisci il link a una cartella di Google Drive.");
  }
  return url.href;
}

export function savePendingQuote(store: StoreData, user: SessionUser, input: PendingQuoteInput, id?: string) {
  if (!input.firstName.trim() || !input.lastName.trim()) throw new Error("Inserisci nome e cognome del cliente.");
  if (!["luce", "gas"].includes(input.commodity) || !["RES", "BUS"].includes(input.customerType)) {
    throw new Error("Fornitura o tipologia cliente non valida.");
  }
  const existing = id ? visiblePendingQuotes(store, user).find((quote) => quote.id === id) : undefined;
  if (id && (!existing || existing.trashedAt)) throw new Error("Richiesta non disponibile.");
  if (existing?.convertedCustomerId && (existing.sourceId !== (isPersonalUser(user) ? user.sourceId : input.sourceId) || existing.commodity !== input.commodity)) {
    throw new Error("Fonte e fornitura di un preventivo convertito non possono essere modificate.");
  }
  const sourceId = isPersonalUser(user) ? user.sourceId : input.sourceId;
  if (sourceId && !store.sources.some((source) => source.id === sourceId && source.active)) throw new Error("Seleziona una fonte attiva.");
  const folderUrl = input.driveFolderUrl === undefined ? existing?.driveFolderUrl : driveFolderUrl(input.driveFolderUrl);
  const value = {
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    phone: input.phone?.trim() || undefined,
    commodity: input.commodity,
    customerType: input.customerType,
    notes: input.notes?.trim() || undefined,
    dueDate: input.dueDate || undefined,
    sourceId,
    attachments: input.attachments ?? existing?.attachments ?? [],
    ...(folderUrl && { driveFolderUrl: folderUrl }),
    updatedAt: new Date().toISOString()
  };
  if (existing) {
    Object.assign(existing, value);
    if (!folderUrl) delete existing.driveFolderUrl;
    return existing;
  }
  const quote: PendingEnergyQuote = {
    ...value,
    id: `pending_${crypto.randomUUID()}`,
    status: "da_preventivare",
    createdAt: new Date().toISOString(),
    createdBy: user.id
  };
  store.pendingEnergyQuotes.unshift(quote);
  return quote;
}

export function setPendingQuoteStatus(store: StoreData, user: SessionUser, id: string, status: PendingQuoteStatus) {
  const pending = visiblePendingQuotes(store, user).find((quote) => quote.id === id);
  if (!pending || pending.trashedAt || !Object.hasOwn(pendingQuoteStatusLabels, status)) throw new Error("Richiesta o stato non disponibile.");
  if (status === "convertito") throw new Error("Per convertire il preventivo inserisci il POD o PDR.");
  if (pendingQuoteStatus(pending) === "convertito") throw new Error("Il preventivo è già collegato a un contratto.");
  if (status === "inviato_alla_fonte" && !store.sources.some((source) => source.id === pending.sourceId && source.active)) throw new Error("Assegna una fonte attiva prima di segnare il preventivo come inviato.");
  pending.status = status;
  if (pending.boardStage === "in_coda" || pending.boardStage === "preventivati") delete pending.boardStage;
  pending.updatedAt = new Date().toISOString();
}

export function completePendingQuote(store: StoreData, user: SessionUser, id: string, quoteId: string) {
  const pending = visiblePendingQuotes(store, user).find((quote) => quote.id === id);
  const saved = store.energyQuotes.find((quote) => quote.id === quoteId && (!isPersonalUser(user) || quote.createdBy === user.id));
  if (!pending || !saved || saved.commodity !== pending.commodity) throw new Error("Richiesta non disponibile.");
  const previousStatus = pendingQuoteStatus(pending);
  pending.completedQuoteId = saved.id;
  if (!pending.trashedAt) {
    if (previousStatus === "da_preventivare") pending.status = "preventivato";
    if (pending.boardStage === "in_coda") delete pending.boardStage;
  }
  saved.pendingQuoteId = pending.id;
  pending.updatedAt = new Date().toISOString();
}

export function recordSavedQuoteInBoard(store: StoreData, user: SessionUser, saved: EnergyQuote, pendingId?: string) {
  if (pendingId) {
    completePendingQuote(store, user, pendingId, saved.id);
    return pendingId;
  }

  const pending: PendingEnergyQuote = {
    id: `pending_${crypto.randomUUID()}`,
    firstName: saved.customerFirstName.trim(),
    lastName: saved.customerLastName.trim(),
    phone: saved.customerPhone?.trim() || undefined,
    commodity: saved.commodity,
    customerType: saved.customerType,
    sourceId: saved.sourceId,
    createdBy: user.id,
    createdAt: saved.updatedAt ?? saved.createdAt,
    updatedAt: saved.updatedAt ?? saved.createdAt,
    status: "preventivato",
    completedQuoteId: saved.id
  };
  store.pendingEnergyQuotes.unshift(pending);
  saved.pendingQuoteId = pending.id;
  return pending.id;
}

function quoteCustomerName(quote: Pick<EnergyQuote, "customerFirstName" | "customerLastName">) {
  return `${quote.customerFirstName ?? ""} ${quote.customerLastName ?? ""}`
    .normalize("NFC").toLocaleLowerCase("it").replace(/’/g, "'").trim().replace(/\s+/g, " ");
}

export function matchingSavedQuotes(store: StoreData, user: SessionUser, input: EnergyQuoteDraft) {
  const name = quoteCustomerName(input);
  if (!name) return [];
  return store.energyQuotes.filter((quote) =>
    (!isPersonalUser(user) || quote.createdBy === user.id) &&
    quote.commodity === input.commodity && quote.customerType === input.customerType &&
    (!quote.sourceId || !input.sourceId || quote.sourceId === input.sourceId) &&
    quoteCustomerName(quote) === name
  ).sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt));
}

export function replaceSavedQuoteInBoard(store: StoreData, user: SessionUser, input: EnergyQuoteDraft, match: EnergyQuote, pendingId?: string) {
  const existing = matchingSavedQuotes(store, user, input).find((quote) => quote.id === match.id);
  if (!existing || existing.updatedAt !== match.updatedAt) throw new Error("Il preventivo è cambiato. Controlla l’archivio e riprova.");

  const requests = visiblePendingQuotes(store, user);
  const originalRequest = requests.find((quote) => quote.id === existing.pendingQuoteId)
    ?? requests.find((quote) => quote.completedQuoteId === existing.id);
  const replacement: EnergyQuote = {
    ...input,
    id: existing.id,
    name: energyQuoteName(input.commodity, input.customerFirstName, input.customerLastName),
    createdBy: existing.createdBy,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
    sourceId: input.sourceId ?? existing.sourceId,
    sourceName: input.sourceId ? input.sourceName : existing.sourceName,
    inputSnapshot: { ...input.inputSnapshot, sourceId: input.sourceId ?? existing.sourceId }
  };
  store.energyQuotes[store.energyQuotes.indexOf(existing)] = replacement;
  const linkedId = recordSavedQuoteInBoard(store, user, replacement, pendingId ?? originalRequest?.id);
  if (originalRequest) replacement.pendingQuoteId = originalRequest.id;
  return linkedId;
}

export function convertPendingQuote(store: StoreData, user: SessionUser, id: string, podPdr: string) {
  if (isPersonalUser(user)) throw new Error("La conversione del contratto è a cura della sede.");
  const pending = visiblePendingQuotes(store, user).find((quote) => quote.id === id);
  if (!pending || pending.trashedAt || pendingQuoteStatus(pending) === "convertito") throw new Error("Richiesta non disponibile o già convertita.");
  const code = podPdr.replace(/\s/g, "").toUpperCase();
  if (pending.commodity === "luce" ? !/^IT\d{3}E\d{8}[A-Z0-9]?$/.test(code) : !/^\d{14}$/.test(code)) {
    throw new Error(pending.commodity === "luce" ? "Inserisci un POD valido (es. IT001E12345678)." : "Inserisci un PDR di 14 cifre.");
  }
  const source = store.sources.find((item) => item.id === pending.sourceId && item.active);
  if (!source || (isPersonalUser(user) && source.id !== user.sourceId)) throw new Error("Assegna una fonte attiva prima della conversione.");
  const normalized = normalizePodPdr(code);
  let customer = store.customers.find((item) => item.podPdrNorm === normalized);
  if (customer && customer.sourceId !== source.id) throw new Error("Il POD/PDR è già associato a un’altra fonte. Verifica l’abbinamento in Associa prima di procedere.");
  if (!customer) {
    addCustomerToStore(store, {
      podPdr: code,
      name: `${pending.firstName} ${pending.lastName}`,
      sourceId: source.id,
      offer: store.energyQuotes.find((quote) => quote.id === pending.completedQuoteId)?.selectedOfferName,
      notes: pending.notes,
      createdBy: user.id
    });
    customer = store.customers.find((item) => item.podPdrNorm === normalized)!;
    customer.status = "in_lavorazione";
    customer.commodity = pending.commodity;
  }
  pending.podPdr = code;
  pending.convertedCustomerId = customer.id;
  pending.convertedAt = new Date().toISOString();
  pending.updatedAt = pending.convertedAt;
  pending.status = "convertito";
  if (pending.boardStage === "in_coda" || pending.boardStage === "preventivati" || pending.boardStage === "accettati") {
    delete pending.boardStage;
  }
}
