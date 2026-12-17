"use client";

import { doc, getDoc, getDocFromServer, runTransaction } from "firebase/firestore";
import { firebaseDb, hasFirebaseClientConfig } from "./firebase-client";
import type { QuoteBillAttachment, QuoteBoardStage } from "./types";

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
export type CustomerDocuments = {
  email?: string;
  phone?: string;
  iban?: string;
  files?: Partial<Record<CustomerDocumentSlot, QuoteBillAttachment>>;
};

export const signedDocumentSlots = ["signedCte", "signedPda"] as const;
export const stageRequiresSignatures = (stage: QuoteBoardStage) => stage === "firmati" || stage === "caricati";
export const hasSignedDocuments = (documents: CustomerDocuments) => signedDocumentSlots.every((slot) => Boolean(documents.files?.[slot]?.id));
export const hasCustomerFiles = (documents: CustomerDocuments) => Object.values(documents.files ?? {}).some((file) => Boolean(file?.id));

const local = () => !hasFirebaseClientConfig() || (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_USE_LOCAL_AUTH === "true");
const localKey = (id: string) => `mg-energia-customer-documents:${id}`;
const reference = (id: string) => doc(firebaseDb(), "customerDocuments", id);

export async function readCustomerDocuments(id: string, fromServer = false): Promise<CustomerDocuments> {
  if (local()) return JSON.parse(localStorage.getItem(localKey(id)) ?? "{}");
  const snapshot = await (fromServer ? getDocFromServer : getDoc)(reference(id));
  return (snapshot.data() as CustomerDocuments | undefined) ?? {};
}

export async function updateCustomerDocuments(id: string, previous: CustomerDocuments, changes: CustomerDocuments) {
  function apply(current: CustomerDocuments): CustomerDocuments {
    const next = { ...current, files: { ...current.files } };
    for (const key of ["email", "phone", "iban"] as const) {
      if (changes[key] === undefined) continue;
      if ((previous[key] ?? "") !== (current[key] ?? "")) throw new Error("I dati cliente sono stati aggiornati in un’altra sessione.");
      next[key] = changes[key];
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
    const next = apply(JSON.parse(localStorage.getItem(localKey(id)) ?? "{}"));
    localStorage.setItem(localKey(id), JSON.stringify(next));
    return next;
  }
  return runTransaction(firebaseDb(), async (transaction) => {
    const ref = reference(id);
    const current = (await transaction.get(ref)).data() as CustomerDocuments | undefined;
    const next = apply(current ?? {});
    transaction.set(ref, next);
    return next;
  });
}
