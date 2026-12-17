"use client";

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  type Firestore,
  where,
  writeBatch
} from "firebase/firestore";
import { createDefaultClientStore, normalizeStore } from "./client-store";
import { quoteBoardStage } from "./pending-quotes";
import type { AccessProfile, StoreData } from "./types";

const STORE_ROOT = "appData";
const BATCH_LIMIT = 450;
const agencyCollectionKeys = ["agencyCommissionCases", "agencyCommissionMovements", "agencyCommissionTariffs"] as const;

const collectionKeys = [
  "sources",
  "customers",
  "commissionEntries",
  "commissionPayments",
  "commissionForecasts",
  ...agencyCollectionKeys,
  "commissionRules",
  "productionMetrics",
  "uploadedFiles",
  "loadingRecords",
  "agencyMarginRecords",
  "marketVariables",
  "energyQuotes",
  "pendingEnergyQuotes",
  "customerTickets",
  "energyCalls",
  "managedOffers",
  "users"
] as const satisfies readonly (keyof StoreData)[];

type StoreCollectionKey = (typeof collectionKeys)[number];
type StoreItem = Record<string, unknown>;
type BatchOperation =
  | { type: "delete"; collectionKey: StoreCollectionKey; id: string }
  | { type: "set"; collectionKey: StoreCollectionKey; id: string; value: StoreItem };

function emptyStore(): StoreData {
  return {
    sources: [],
    customers: [],
    commissionEntries: [],
    commissionPayments: [],
    commissionForecasts: [],
    agencyCommissionCases: [],
    agencyCommissionMovements: [],
    agencyCommissionTariffs: [],
    commissionRules: [],
    productionMetrics: [],
    uploadedFiles: [],
    loadingRecords: [],
    agencyMarginRecords: [],
    marketVariables: [],
    energyQuotes: [],
    pendingEnergyQuotes: [],
    customerTickets: [],
    energyCalls: [],
    managedOffers: [],
    users: []
  };
}

function isAccessProfile(value: unknown): value is AccessProfile {
  if (!value || typeof value !== "object") return false;
  const profile = value as Partial<AccessProfile>;
  return Boolean(
    profile.id &&
      profile.email &&
      profile.name &&
      profile.active &&
      ["admin", "frontline", "agent", "operativo"].includes(profile.role ?? "")
  );
}

export async function readAccessProfile(db: Firestore, uid: string) {
  const snapshot = await getDoc(doc(db, "appAccess", uid));
  const value = snapshot.data();

  if (!snapshot.exists() || !isAccessProfile(value)) {
    throw new Error("Accesso non configurato o disattivato. Contatta l'amministratore.");
  }

  if ((value.role === "agent" || value.role === "frontline") && !value.sourceId) {
    throw new Error("Profilo personale non collegato a una fonte. Contatta l'amministratore.");
  }

  return value;
}

async function readScopedCollection(
  db: Firestore,
  key: StoreCollectionKey,
  field: string,
  value: string
) {
  const snapshot = await getDocs(
    query(collection(db, STORE_ROOT, key, "items"), where(field, "==", value))
  );
  return snapshot.docs.map((item) => item.data());
}

export async function readFirestoreStoreForProfile(db: Firestore, profile: AccessProfile) {
  if (profile.role !== "agent" && profile.role !== "frontline") {
    return readFirestoreStore(db, profile.email, profile.role === "admin");
  }

  const sourceId = profile.sourceId!;
  const sourceSnapshot = await getDoc(doc(db, STORE_ROOT, "sources", "items", sourceId));
  const [customers, commissionEntries, commissionPayments, commissionForecasts, loadingRecords, marketVariables, energyQuotes, pendingEnergyQuotes, customerTickets, managedOffers] =
    await Promise.all([
      readScopedCollection(db, "customers", "sourceId", sourceId),
      readScopedCollection(db, "commissionEntries", "sourceId", sourceId),
      readScopedCollection(db, "commissionPayments", "sourceId", sourceId),
      readScopedCollection(db, "commissionForecasts", "sourceId", sourceId),
      readScopedCollection(db, "loadingRecords", "matchedSourceId", sourceId),
      getDocs(collection(db, STORE_ROOT, "marketVariables", "items")).then((snapshot) =>
        snapshot.docs.map((item) => item.data())
      ),
      readScopedCollection(db, "energyQuotes", "createdBy", profile.id),
      readScopedCollection(db, "pendingEnergyQuotes", "createdBy", profile.id),
      readScopedCollection(db, "customerTickets", "sourceId", sourceId),
      getDocs(collection(db, STORE_ROOT, "managedOffers", "items")).then((snapshot) => snapshot.docs.map((item) => item.data()))
    ]);

  const partial: StoreData = {
    ...emptyStore(),
    sources: sourceSnapshot.exists() ? [sourceSnapshot.data() as StoreData["sources"][number]] : [],
    customers: customers as StoreData["customers"],
    commissionEntries: commissionEntries as StoreData["commissionEntries"],
    commissionPayments: commissionPayments as StoreData["commissionPayments"],
    commissionForecasts: commissionForecasts as StoreData["commissionForecasts"],
    loadingRecords: loadingRecords as StoreData["loadingRecords"],
    marketVariables: marketVariables as StoreData["marketVariables"],
    energyQuotes: energyQuotes as StoreData["energyQuotes"],
    pendingEnergyQuotes: pendingEnergyQuotes as StoreData["pendingEnergyQuotes"],
    customerTickets: customerTickets as StoreData["customerTickets"],
    managedOffers: managedOffers as StoreData["managedOffers"],
    users: [
      {
        ...profile,
        passwordHash: "firebase-auth",
        createdAt: ""
      }
    ]
  };

  return { isEmpty: false, store: normalizeStore(partial, profile.email) };
}

function itemsFor(store: StoreData, key: StoreCollectionKey) {
  return store[key] as unknown as StoreItem[];
}

function itemDocId(key: StoreCollectionKey, item: StoreItem) {
  if (typeof item.id === "string" && item.id) {
    return item.id;
  }

  if (key === "productionMetrics" && typeof item.monthKey === "string" && item.monthKey) {
    return item.monthKey;
  }

  throw new Error(`Record senza id nella collezione ${key}.`);
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripUndefined);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .map(([entryKey, entry]) => [entryKey, stripUndefined(entry)])
    );
  }

  return value;
}

function sameRecord(a: StoreItem | undefined, b: StoreItem) {
  if (!a) {
    return false;
  }

  return JSON.stringify(stripUndefined(a)) === JSON.stringify(stripUndefined(b));
}

function diffCollection(previous: StoreData, next: StoreData, key: StoreCollectionKey) {
  const operations: BatchOperation[] = [];
  const previousItems = new Map(itemsFor(previous, key).map((item) => [itemDocId(key, item), item]));
  const nextItems = new Map(itemsFor(next, key).map((item) => [itemDocId(key, item), item]));

  for (const [id, previousItem] of previousItems) {
    if (!nextItems.has(id)) {
      operations.push({ type: "delete", collectionKey: key, id });
    } else if (!sameRecord(previousItem, nextItems.get(id)!)) {
      operations.push({ type: "set", collectionKey: key, id, value: nextItems.get(id)! });
    }
  }

  for (const [id, item] of nextItems) {
    if (!previousItems.has(id)) {
      operations.push({ type: "set", collectionKey: key, id, value: item });
    }
  }

  return operations;
}

async function commitOperations(db: Firestore, operations: BatchOperation[]) {
  let batch = writeBatch(db);
  let batchSize = 0;

  async function flush() {
    if (batchSize === 0) {
      return;
    }

    await batch.commit();
    batch = writeBatch(db);
    batchSize = 0;
  }

  for (const operation of operations) {
    const ref = doc(db, STORE_ROOT, operation.collectionKey, "items", operation.id);

    if (operation.type === "delete") {
      batch.delete(ref);
    } else {
      batch.set(ref, stripUndefined(operation.value) as Record<string, unknown>);
    }

    batchSize += 1;

    if (batchSize >= BATCH_LIMIT) {
      await flush();
    }
  }

  await flush();
}

export async function readFirestoreStore(db: Firestore, adminEmail?: string, readAgencyLedger = false) {
  const partial: Partial<StoreData> = {};
  const isAgencyCollection = (key: StoreCollectionKey) => agencyCollectionKeys.some(agencyKey => agencyKey === key);
  const keys = collectionKeys.filter(key => readAgencyLedger || !isAgencyCollection(key));
  const snapshots = await Promise.all(keys.map(async (key) => {
    try {
      return { key, snapshot: await getDocs(collection(db, STORE_ROOT, key, "items")) };
    } catch (error) {
      if (isAgencyCollection(key) && (error as { code?: string } | null)?.code === "permission-denied") {
        partial.agencyCommissionLedgerAvailable = false;
        return { key };
      }
      throw error;
    }
  }));

  let totalRecords = 0;
  for (const { key, snapshot } of snapshots) {
    if (!snapshot) continue;
    const rows = snapshot.docs.map((item) => item.data()) as never;
    partial[key] = rows;
    totalRecords += snapshot.size;
  }

  if (totalRecords === 0) {
    return {
      isEmpty: true,
      store: createDefaultClientStore(adminEmail ?? "admin@example.local")
    };
  }

  return {
    isEmpty: false,
    store: normalizeStore(partial, adminEmail)
  };
}

export async function writeFirestoreStore(db: Firestore, previous: StoreData, next: StoreData) {
  const operations = collectionKeys.flatMap((key) => diffCollection(previous, next, key));
  const previousQuotes = new Map(previous.energyQuotes.map((quote) => [quote.id, quote]));
  const replacingQuote = operations.some((operation) => operation.type === "set" && operation.collectionKey === "energyQuotes"
    && Boolean(operation.value.updatedAt) && previousQuotes.has(operation.id));
  const previousRequests = new Map(previous.pendingEnergyQuotes.map((quote) => [quote.id, quote]));
  const editingQueuedRequest = operations.some((operation) => {
    if (operation.type !== "set" || operation.collectionKey !== "pendingEnergyQuotes") return false;
    const request = previousRequests.get(operation.id);
    return request && quoteBoardStage(request) === "in_coda";
  });
  if (replacingQuote || editingQueuedRequest) {
    await runTransaction(db, async (transaction) => {
      const writes = operations.map((operation) => ({
        operation,
        ref: doc(db, STORE_ROOT, operation.collectionKey, "items", operation.id),
        expected: operation.collectionKey === "energyQuotes" ? previousQuotes.get(operation.id)
          : operation.collectionKey === "pendingEnergyQuotes" ? previousRequests.get(operation.id) : undefined
      }));
      await Promise.all(writes.map(async ({ ref, expected }) => {
        if (!expected) return;
        const current = (await transaction.get(ref)).data();
        if (!current || current.createdAt !== expected.createdAt || current.updatedAt !== expected.updatedAt) {
          throw new Error("Il preventivo o la pratica sono stati aggiornati da un’altra sessione. Ricarica la pagina e riprova.");
        }
      }));
      for (const { operation, ref } of writes) {
        if (operation.type === "delete") transaction.delete(ref);
        else transaction.set(ref, stripUndefined(operation.value) as StoreItem);
      }
    });
    return;
  }
  await commitOperations(db, operations);
}

export async function seedFirestoreStore(db: Firestore, store: StoreData) {
  await writeFirestoreStore(db, emptyStore(), store);
}
