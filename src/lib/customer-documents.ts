"use client";

import { doc, getDoc, getDocFromServer, runTransaction } from "firebase/firestore";
import { firebaseDb, hasFirebaseClientConfig } from "./firebase-client";
import type { PendingEnergyQuote, QuoteBillAttachment, QuoteBoardStage } from "./types";

export const customerDocumentSlots = {
  identity: "Documento di identità",
  previousBill: "Bolletta precedente",
  cte: "CTE",
  contract: "Contratto (PDA)",
  companyRegister: "Visura camerale",
  signedCte: "CTE firmata",
  signedPda: "PDA firmata"
} as const;

export type CustomerDocumentSlot = keyof typeof customerDocumentSlots;
export const propertyTitleLabels = {
  ownership: "Proprietà/Usufrutto",
  rental: "Locazione/Affitto",
  other: "Detenzione ad altro titolo (da specificare)"
} as const;

export type PropertyTitle = keyof typeof propertyTitleLabels;

export type CustomerDocuments = {
  email?: string;
  phone?: string;
  iban?: string;
  supplyAddress?: string;
  postalPayment?: boolean;
  propertyTitle?: PropertyTitle | "";
  propertyTitleDetail?: string;
  files?: Partial<Record<CustomerDocumentSlot, QuoteBillAttachment & { bundleId?: string }>>;
};

export const stageRequiresSignatures = (stage: QuoteBoardStage) => stage === "firmati" || stage === "caricati";
export type FolderSummary = {
  address: string;
  email: boolean;
  phone: boolean;
  payment: boolean;
  files: CustomerDocumentSlot[];
};

export function summarizeCustomerDocuments(documents: CustomerDocuments): FolderSummary {
  return {
    address: documents.supplyAddress?.trim() ?? "",
    email: Boolean(documents.email?.trim()),
    phone: Boolean(documents.phone?.trim()),
    payment: Boolean(documents.iban?.trim() || documents.postalPayment),
    files: (Object.keys(customerDocumentSlots) as CustomerDocumentSlot[]).filter((slot) => Boolean(documents.files?.[slot]?.id))
  };
}

export function folderIsComplete(practices: PendingEnergyQuote[], summaries: Record<string, FolderSummary>, showSigned: boolean, automaticCtes: ReadonlySet<string> = new Set()) {
  const entries = practices.map((practice) => [practice, summaries[practice.id]] as const);
  const has = (slot: CustomerDocumentSlot) => entries.some(([, summary]) => summary?.files.includes(slot));
  return entries.every(([practice, summary]) => summary?.address &&
    (summary.files.includes("previousBill") || practice.attachments?.length) &&
    (summary.files.includes("cte") || automaticCtes.has(practice.id)) && (!showSigned || summary.files.includes("signedCte"))) &&
    entries.some(([practice, summary]) => summary?.phone || practice.phone?.trim()) &&
    entries.some(([, summary]) => summary?.email) && entries.some(([, summary]) => summary?.payment) &&
    has("identity") && has("contract") && (!showSigned || has("signedPda")) &&
    (practices[0].customerType !== "BUS" || has("companyRegister"));
}

function safeFilenamePart(value: string) {
  return value.trim().replace(/\s+/g, " ").replace(/[/\\:*?"<>|\u0000-\u001f]/g, "-").slice(0, 100);
}

export function customerDocumentFilename(slot: CustomerDocumentSlot, commodity: PendingEnergyQuote["commodity"], offer: string | undefined, customerName: string, originalName: string, combined = false) {
  const supply = commodity === "luce" ? "Luce" : "Gas";
  const tariff = offer ? `_${safeFilenamePart(offer)}` : "";
  const prefixes: Record<CustomerDocumentSlot, string> = {
    identity: "ID", previousBill: `Bolletta_${supply}`, cte: `CTE_${supply.toUpperCase()}${tariff}`,
    contract: "Contratto", companyRegister: "Visura_Camerale",
    signedCte: `CTE_${supply.toUpperCase()}${tariff}_Firmata`, signedPda: "Contratto_Firmato"
  };
  const extension = originalName.match(/\.(pdf|jpe?g|png|webp)$/i)?.[0].toLowerCase() ?? "";
  return `${combined ? "PDA+CTE_Firmata" : prefixes[slot]}_${safeFilenamePart(customerName)}${extension}`;
}

const local = () => !hasFirebaseClientConfig() || (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_USE_LOCAL_AUTH === "true");
const localKey = (id: string) => `mg-energia-customer-documents:${id}`;
const reference = (id: string) => doc(firebaseDb(), "customerDocuments", id);

export async function readCustomerDocuments(id: string, fromServer = false): Promise<CustomerDocuments> {
  if (local()) return JSON.parse(localStorage.getItem(localKey(id)) ?? "{}");
  const snapshot = await (fromServer ? getDocFromServer : getDoc)(reference(id));
  return (snapshot.data() as CustomerDocuments | undefined) ?? {};
}

export async function updateCustomerFolders(updates: { id: string; previous: CustomerDocuments; changes: CustomerDocuments }[]) {
  function apply(current: CustomerDocuments, previous: CustomerDocuments, changes: CustomerDocuments): CustomerDocuments {
    const next = { ...current, files: { ...current.files } };
    for (const key of ["email", "phone", "iban", "supplyAddress", "postalPayment", "propertyTitle", "propertyTitleDetail"] as const) {
      if (changes[key] === undefined) continue;
      if (previous[key] !== current[key]) throw new Error("I dati cliente sono stati aggiornati in un’altra sessione.");
      Object.assign(next, { [key]: changes[key] });
    }
    for (const key of Object.keys(customerDocumentSlots) as CustomerDocumentSlot[]) {
      const file = changes.files?.[key];
      if (!file) continue;
      if (previous.files?.[key]?.id !== current.files?.[key]?.id) throw new Error("Il documento è stato aggiornato in un’altra sessione.");
      next.files[key] = file;
    }
    return next;
  }

  if (local()) {
    const records = updates.map(({ id, previous, changes }) =>
      [id, apply(JSON.parse(localStorage.getItem(localKey(id)) ?? "{}"), previous, changes)] as const);
    for (const [id, next] of records) localStorage.setItem(localKey(id), JSON.stringify(next));
    return Object.fromEntries(records);
  }
  return runTransaction(firebaseDb(), async (transaction) => {
    const records = await Promise.all(updates.map(async ({ id, previous, changes }) => {
      const ref = reference(id);
      const current = (await transaction.get(ref)).data() as CustomerDocuments | undefined;
      return { id, ref, next: apply(current ?? {}, previous, changes) };
    }));
    for (const { ref, next } of records) transaction.set(ref, next);
    return Object.fromEntries(records.map(({ id, next }) => [id, next]));
  });
}
