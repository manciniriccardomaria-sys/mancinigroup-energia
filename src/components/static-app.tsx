"use client";

import Image from "next/image";
import { AppNavigation } from "./app-navigation";
import { otherAppUrl, useAppSwitch } from "@/lib/use-app-switch";
import { PendingQuotesPanel } from "./pending-quotes-panel";
import { QuoteBillMode } from "./quote-bill-mode";
import { chooseBillOffer, importBill, missingBillFields, rankBillOffers } from "@/lib/quote-bill-import";
import type { ParsedBill } from "@/lib/quote-bill-parser";
import { QuoteBillAttachments } from "./quote-bill-attachments";
import { FixedExcelInputs, type FixedExcelNumberField } from "./fixed-excel-inputs";
import { CteContractsView } from "./cte-contracts-view";
import { CteDocumentButton } from "./cte-document-button";
import { cteZonesForOffer, findQuoteCte, hasQuoteCte, resolveQuoteCte, savedQuoteCteZone } from "@/lib/quote-cte";
import { EnergyCallCalendar } from "./energy-call-calendar";
import { AgencyCommissionView } from "./agency-commission-view";
import { estimateAgencyQuoteCommission } from "@/lib/agency-commissions";
import { matchingSavedQuotes, recordSavedQuoteInBoard, replaceSavedQuoteInBoard } from "@/lib/pending-quotes";
import {
  ArrowUpRight,
  BadgeEuro,
  BarChart3,
  BriefcaseBusiness,
  Calculator,
  CalendarDays,
  ClipboardList,
  Database,
  Download,
  Eraser,
  FilePlus2,
  Files,
  Flame,
  FolderUp,
  Home,
  Info,
  LockKeyhole,
  LogOut,
  MessageCircle,
  ReceiptText,
  Save,
  Search,
  SearchCheck,
  ShieldCheck,
  SlidersHorizontal,
  Tags,
  Upload,
  UserPlus,
  UsersRound,
  TrendingUp,
  Zap
} from "lucide-react";
import {
  type FormEvent,
  type MouseEventHandler,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState
} from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User as FirebaseAuthUser } from "firebase/auth";
import { addCommissionPaymentToStore, addCommissionRuleToStore, addCustomerToStore, addEnergyQuoteToStore, addSourceToStore, addUploadedFileToStore, addUserToStore, cloneStore, createDefaultClientStore, importAgencyMarginRecordsToStore, importLoadingRecordsToStore, normalizeStore, reassignCustomerInStore, setCustomerStatusInStore, setCustomerPhoneInStore, setSourceActiveInStore, upsertMarketVariableToStore } from "@/lib/client-store";
import { provisionFirebaseUserAccess } from "@/lib/firebase-access-client";
import { firebaseAuth, firebaseDb, hasFirebaseClientConfig } from "@/lib/firebase-client";
import { readAccessProfile, readFirestoreStoreForProfile, seedFirestoreStore, writeFirestoreStore } from "@/lib/firebase-store-client";
import { simulateFutureCommissions, type ProjectedCommission } from "@/lib/commission-forecast";
import { commissionPaymentMonths, unpaidCommissionAlerts } from "@/lib/payment-gate";
import { parseAgencyMarginCsv } from "@/lib/import-agency-margins";
import { agencyMarginHistoryFileName, consumptionMonthFromBillingMonth, formatConsumptionMonth } from "@/lib/agency-margin-upload";
import { parseCaricamentiWorkbook } from "@/lib/import-caricamenti";
import { createCustomersWorkbook } from "@/lib/customer-export";
import { writeFile as writeExcelFile } from "xlsx";
import { marketVariableDefinitions } from "@/lib/market-variables";
import { energyQuoteName } from "@/lib/quote-name";
import { formatSavingImpact, quoteConsumptionUnitPrice, quoteOfferDisplayName, quotePeriodComparison } from "@/lib/quote-presentation";
import { formatDate, formatDateTime, formatEuro, normalizePodPdr, parseEuro, parseQuoteUnitPrice } from "@/lib/normalize";
import { ManagedOffersView, TicketsView } from "./operations-views";
import {
  calculateEnergyQuote,
  defaultEnergyQuoteInput,
  type EnergyQuoteInput,
  type LightConsumptionMode,
  type LightLossMode,
  type QuoteCommodity,
  type QuoteCustomerType,
  type QuoteOfferResult
} from "@/lib/quote-calculator";
import type {
  AgencyMarginRecord,
  Commodity,
  CommissionEntry,
  CommissionPayment,
  CommissionRule,
  Customer,
  CustomerStatus,
  EnergyQuote,
  EnergyQuoteDraft,
  PendingEnergyQuote,
  SessionUser,
  Source,
  SourceKind,
  StoreData,
  UploadCategory,
  User,
  UserRole
} from "@/lib/types";
import {
  activeSourcesForUser,
  commissionPaymentsUpTo,
  isFullMonthKey,
  isPersonalUser,
  maturedCommissionEntries,
  monthlyPerformance,
  summarizeAgencyMargins,
  summarizeCustomerTracking,
  summarizeCommissionRows,
  visibleAgencyMarginRecords,
  visibleCommissionEntries,
  visibleCommissionForecasts,
  visibleCommissionPayments,
  visibleCustomers,
  visibleLoadingRecords,
  visibleSourcesForUser
} from "@/lib/view-model";

export type StaticView =
  | "login"
  | "dashboard"
  | "customers-new"
  | "customers"
  | "caricamenti"
  | "offers"
  | "cte-contratti"
  | "saved-quotes"
  | "tickets"
  | "call-calendar"
  | "sources"
  | "users"
  | "commissions"
  | "agency-commissions"
  | "commission-rules"
  | "preventivatore";

type Flash = {
  type: "success" | "error";
  message: string;
};

type MutateStore = (change: (draft: StoreData) => void, successMessage: string) => Promise<boolean>;

type CreateAccessUser = (input: {
  email: string;
  name: string;
  password: string;
  role: UserRole;
  sourceId?: string;
}) => Promise<boolean>;

type ViewProps = {
  store: StoreData;
  user: SessionUser;
  mutateStore: MutateStore;
};

type SourcesViewProps = ViewProps & {
  createAccessUser: CreateAccessUser;
};

const LOCAL_STORE_KEY = "mg_energia_static_store";
const LOCAL_AUTH_KEY = "mg_energia_static_auth";
const ADMIN_EMAIL = "manciniriccardomaria@gmail.com";
const AUTH_READY_TIMEOUT_MS = 6000;
const DATA_LOAD_TIMEOUT_MS = 18000;

const navItems: Array<{
  href: string;
  view: StaticView;
  label: string;
  icon: ReactNode;
  adminOnly?: boolean;
  roles?: UserRole[];
}> = [
  { href: "/dashboard/", view: "dashboard", label: "Home", icon: <Home size={18} /> },
  { href: "/customers/new/", view: "customers-new", label: "Pre-associa", icon: <FilePlus2 size={18} />, roles: ["admin", "operativo"] },
  { href: "/customers/", view: "customers", label: "Clienti", icon: <UsersRound size={18} />, roles: ["admin", "frontline", "agent", "operativo"] },
  {
    href: "/caricamenti/",
    view: "caricamenti",
    label: "Associa",
    icon: <ClipboardList size={18} />,
    roles: ["admin", "operativo"]
  },
  { href: "/saved-quotes/", view: "saved-quotes", label: "Preventivi", icon: <ReceiptText size={18} /> },
  { href: "/tickets/", view: "tickets", label: "Ticket clienti", icon: <MessageCircle size={18} /> },
  { href: "/call-calendar/", view: "call-calendar", label: "Calendario chiamate", icon: <CalendarDays size={18} />, roles: ["admin", "operativo"] },
  { href: "/offers/", view: "offers", label: "Offerte", icon: <Tags size={18} /> },
  { href: "/cte-contratti/", view: "cte-contratti", label: "CTE e Contratti", icon: <Files size={18} /> },
  { href: "/sources/", view: "sources", label: "Fonti", icon: <UserPlus size={18} />, roles: ["admin", "operativo"] },
  { href: "/commissions/", view: "commissions", label: "Provvigioni", icon: <BarChart3 size={18} />, roles: ["admin", "frontline", "agent"] },
  { href: "/agency-commissions/", view: "agency-commissions", label: "Provvigioni agenzia", icon: <BadgeEuro size={18} />, roles: ["admin"] },
  { href: "/commission-rules/", view: "commission-rules", label: "Regole", icon: <SlidersHorizontal size={18} />, roles: ["admin"] },
  { href: "/preventivatore/", view: "preventivatore", label: "Preventivatore", icon: <Calculator size={18} /> },
  { href: "/users/", view: "users", label: "Utenti", icon: <ShieldCheck size={18} />, adminOnly: true, roles: ["admin"] }
];

function normalizeInitialView(view: StaticView) {
  return view === "login" ? "dashboard" : view;
}

function viewFromPath(pathname: string) {
  const normalizedPath = pathname.endsWith("/") ? pathname : `${pathname}/`;
  return navItems.find((item) => item.href === normalizedPath)?.view ?? "dashboard";
}

const uploadCategoryLabels: Record<UploadCategory, string> = {
  caricamenti: "Caricamenti",
  margini_agenzia: "Provvigioni agenzia",
  altro: "Altro"
};

const commodityLabels: Record<Commodity, string> = {
  luce: "Luce",
  gas: "Gas",
  non_definito: "Non definito"
};

type AgencyMarginImportMode = "update" | "overwrite";

const sourceKindLabels: Record<SourceKind, string> = {
  collaboratore: "Collaboratore",
  frontline: "Frontline",
  sede: "Sede"
};

const roleLabels: Record<UserRole, string> = {
  admin: "Admin",
  frontline: "Frontline",
  agent: "Collaboratore",
  operativo: "Operativo"
};

function canUseNavItem(user: SessionUser, item: (typeof navItems)[number]) {
  if (item.adminOnly && user.role !== "admin") {
    return false;
  }

  return !item.roles || item.roles.includes(user.role);
}

function canUseView(user: SessionUser, view: StaticView) {
  const item = navItems.find((candidate) => candidate.view === view);
  return item ? canUseNavItem(user, item) : true;
}

function firstViewForUser(user: SessionUser) {
  return navItems.find((item) => canUseNavItem(user, item))?.view ?? "preventivatore";
}

function formData(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}

function textValue(data: FormData, key: string) {
  return String(data.get(key) ?? "").trim();
}

function numberValue(data: FormData, key: string) {
  return parseEuro(textValue(data, key));
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthKey(value: string) {
  const [year, month] = value.split("-").map(Number);

  if (!year || !month) {
    return value;
  }

  return new Intl.DateTimeFormat("it-IT", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatShortMonthKey(value: string) {
  const [year, month] = value.split("-").map(Number);

  if (!year || !month) {
    return value;
  }

  return new Intl.DateTimeFormat("it-IT", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC"
  })
    .format(new Date(Date.UTC(year, month - 1, 1)))
    .replace(/\s+/g, " ");
}

function monthRange(startMonthKey: string, endMonthKey: string) {
  if (!isFullMonthKey(startMonthKey) || !isFullMonthKey(endMonthKey) || startMonthKey > endMonthKey) {
    return [];
  }

  const [startYear, startMonth] = startMonthKey.split("-").map(Number);
  const [endYear, endMonth] = endMonthKey.split("-").map(Number);
  const months: string[] = [];
  const cursor = new Date(Date.UTC(startYear, startMonth - 1, 1));
  const end = new Date(Date.UTC(endYear, endMonth - 1, 1));

  while (cursor <= end) {
    months.push(`${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, "0")}`);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }

  return months;
}

function addMonthsToMonthKey(monthKey: string, months: number) {
  const [year, month] = monthKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, 1));
  date.setUTCMonth(date.getUTCMonth() + months);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function latestFullMonthKey(entries: CommissionEntry[]) {
  return entries
    .map((entry) => entry.dueMonth)
    .filter(isFullMonthKey)
    .sort((a, b) => b.localeCompare(a))[0];
}

function buildCommissionMonthColumns(entries: CommissionEntry[], cutoffMonthKey: string, startMonthCandidates: string[] = []) {
  const firstMonthKey = [
    ...entries.map((entry) => entry.dueMonth),
    ...startMonthCandidates
  ]
    .filter(isFullMonthKey)
    .sort((a, b) => a.localeCompare(b))[0];

  return firstMonthKey ? monthRange(firstMonthKey, cutoffMonthKey) : [];
}

type MonthlyCommissionCell = {
  actual: number;
  projected: number;
};

function buildMonthlyCommissionRows(
  entries: CommissionEntry[],
  payments: CommissionPayment[],
  sources: Source[],
  monthKeys: string[],
  cutoffDate: string,
  projectedEntries: ProjectedCommission[] = []
) {
  const paymentsBySource = new Map<string, number>();

  for (const payment of payments) {
    paymentsBySource.set(payment.sourceId, (paymentsBySource.get(payment.sourceId) ?? 0) + payment.amount);
  }

  return sources
    .map((source) => {
      const monthly = Object.fromEntries(
        monthKeys.map((monthKey) => [monthKey, { actual: 0, projected: 0 }])
      ) as Record<string, MonthlyCommissionCell>;

      for (const entry of entries) {
        if (entry.sourceId === source.id && monthly[entry.dueMonth] !== undefined) {
          monthly[entry.dueMonth].actual += entry.amount;
        }
      }

      for (const entry of projectedEntries) {
        if (entry.sourceId === source.id && monthly[entry.monthKey] !== undefined) {
          monthly[entry.monthKey].projected += entry.amount;
        }
      }

      const total = monthKeys.reduce((sum, monthKey) => sum + monthly[monthKey].actual, 0);
      const projectedTotal = monthKeys.reduce((sum, monthKey) => sum + monthly[monthKey].projected, 0);
      const paid = paymentsBySource.get(source.id) ?? 0;

      return {
        source,
        total,
        paid,
        due: Math.max(0, total - paid),
        projectedTotal,
        paymentMonths: commissionPaymentMonths(source.id, entries, payments, cutoffDate),
        monthly
      };
    })
    .filter((row) => row.total > 0 || row.paid > 0 || row.projectedTotal > 0)
    .sort((a, b) => b.due - a.due || a.source.name.localeCompare(b.source.name, "it"));
}

function roundCurrency(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatNumber(value: number, digits = 2) {
  return new Intl.NumberFormat("it-IT", {
    minimumFractionDigits: Number.isInteger(value) ? 0 : Math.min(2, digits),
    maximumFractionDigits: digits
  }).format(value);
}

function formatSpread(value: number, digits = 3) {
  return new Intl.NumberFormat("it-IT", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  }).format(value);
}

function quotePriceText(offer: QuoteOfferResult, commodity: QuoteCommodity) {
  if (offer.tariffKnown === false) return "Da verificare";
  return offer.priceLabel ?? `${formatSpread(offer.pricingType === "fixed" ? offer.fixedPrice ?? 0 : offer.spread, 3)} ${commodity === "luce" ? "€/kWh" : "€/Smc"}`;
}

function quotePriceTitle(offer?: QuoteOfferResult) {
  if (offer?.priceLabel?.startsWith("F1") || offer?.priceLabel?.startsWith("Base F1")) return "Corrispettivi per fascia";
  if (offer?.priceLabel?.includes("% fisso") || offer?.priceLabel?.startsWith("Misto:")) return "Corrispettivo misto";
  if (offer?.priceLabel?.startsWith("Base ")) return "Corrispettivo indicizzato";
  if (offer?.priceLabel?.includes("fisso dal")) return "Corrispettivo";
  return offer?.pricingType === "fixed" ? "Prezzo fisso" : "Spread";
}

function savedQuoteName(quote: EnergyQuote) {
  return quote.name ?? energyQuoteName(quote.commodity, quote.customerFirstName, quote.customerLastName);
}

function printEnergyQuote(name: string) {
  const previousTitle = document.title;
  const restoreTitle = () => { document.title = previousTitle; };
  document.title = name;
  window.addEventListener("afterprint", restoreTitle, { once: true });
  try {
    window.print();
  } catch (error) {
    window.removeEventListener("afterprint", restoreTitle);
    restoreTitle();
    throw error;
  }
}

function formatInputNumber(value: number) {
  return value ? String(value).replace(".", ",") : "";
}

type QuoteNumberField =
  | FixedExcelNumberField
  | "currentAveragePrice"
  | "currentPcv"
  | "currentFixedF1Price"
  | "currentFixedF2Price"
  | "currentFixedF3Price"
  | "currentOtherVariablePrice"
  | "gasAnnualConsumption"
  | "gasPcs"
  | "consumptionMonth1"
  | "consumptionMonth2"
  | "f1Month1"
  | "f2Month1"
  | "f3Month1"
  | "f1Month2"
  | "f2Month2"
  | "f3Month2";

function createDefaultQuoteInput(useGasFallback = true) {
  const monthOptions = previousQuoteMonthOptions(today());

  return defaultEnergyQuoteInput({
    quoteDate: today(),
    calculationModel: "catalog",
    commodity: "luce",
    customerType: "RES",
    monthKey: monthOptions[1] ?? "",
    secondMonthKey: "",
    gasAnnualConsumption: useGasFallback ? 300 : 0
  });
}

type CustomerTrackingRow = ReturnType<typeof summarizeCustomerTracking>["rows"][number];
type CustomerLifeStatus = "attivo" | "uscito";

function customerLifeStatus(
  customer: StoreData["customers"][number],
  tracking?: CustomerTrackingRow
): CustomerLifeStatus {
  if (customer.status === "cessato" || tracking?.status === "chiuso") {
    return "uscito";
  }

  return "attivo";
}

function earliestIsoDate(values: Array<string | undefined>) {
  return values
    .filter((value): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}/.test(value)))
    .sort()[0];
}

function isUsableLoadingForEntryDate(record: StoreData["loadingRecords"][number]) {
  const statusText = `${record.status ?? ""} ${record.loadedStatus ?? ""}`.toLowerCase();
  return !statusText.includes("annull") && !statusText.includes("non caricato");
}

function customerEntryInfo(
  customer: StoreData["customers"][number],
  tracking: CustomerTrackingRow | undefined,
  loadingRecords: StoreData["loadingRecords"]
) {
  const usableStartDate = earliestIsoDate(
    loadingRecords.filter(isUsableLoadingForEntryDate).map((record) => record.startDate)
  );

  if (usableStartDate) {
    return {
      label: formatDate(usableStartDate),
      detail: "Data inizio"
    };
  }

  const anyStartDate = earliestIsoDate(loadingRecords.map((record) => record.startDate));

  if (anyStartDate) {
    return {
      label: formatDate(anyStartDate),
      detail: "Data inizio non confermata"
    };
  }

  if (tracking?.firstMonthKey) {
    return {
      label: formatMonthKey(tracking.firstMonthKey),
      detail: "Primo margine"
    };
  }

  return {
    label: formatDate(customer.createdAt),
    detail: "Pre-associazione"
  };
}

function parseQuoteDate(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-\d{2}$/);

  if (!match) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }

  return {
    year: Number(match[1]),
    month: Number(match[2])
  };
}

function previousQuoteMonthOptions(quoteDate: string) {
  const { year, month } = parseQuoteDate(quoteDate);
  const start = new Date(Date.UTC(year, month - 2, 1));

  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - index, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

function customerTypeLabel(value: QuoteCustomerType) {
  return value === "RES" ? "Residenziale" : "Business";
}

function printCommodityTitle(value: QuoteCommodity) {
  return value === "luce" ? "Confronto offerte Luce" : "Confronto offerte Gas";
}

function monthNameOnly(monthKey: string) {
  const [year, month] = monthKey.split("-").map(Number);

  if (!year || !month) {
    return monthKey;
  }

  return new Intl.DateTimeFormat("it-IT", {
    month: "long",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatQuotePeriodLabel(firstMonthKey: string, secondMonthKey?: string) {
  if (!secondMonthKey) {
    return formatMonthKey(firstMonthKey);
  }

  const [firstYear] = firstMonthKey.split("-").map(Number);
  const [secondYear] = secondMonthKey.split("-").map(Number);

  if (firstYear && firstYear === secondYear) {
    return `${monthNameOnly(firstMonthKey)} - ${monthNameOnly(secondMonthKey)} ${firstYear}`;
  }

  return `${formatMonthKey(firstMonthKey)} - ${formatMonthKey(secondMonthKey)}`;
}

function formatPrintMainImpact(value: number) {
  return formatEuro(Math.abs(roundCurrency(value)));
}

function localAuthEnabled() {
  return (
    process.env.NODE_ENV !== "production" &&
    (process.env.NEXT_PUBLIC_USE_LOCAL_AUTH === "true" || !hasFirebaseClientConfig())
  );
}

function sessionFromStore(store: StoreData, email: string): SessionUser | null {
  const user = store.users.find((item) => item.email.toLowerCase() === email.toLowerCase());

  if (user) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      sourceId: user.sourceId
    };
  }

  if (email.toLowerCase() === ADMIN_EMAIL) {
    return {
      id: "usr_manciniriccardomaria-gmail-com",
      email,
      name: "Riccardo Mancini",
      role: "admin"
    };
  }

  return null;
}

function barHeight(value: number, max: number) {
  if (value <= 0) {
    return "2%";
  }

  return `${Math.max(8, Math.round((value / Math.max(1, max)) * 100))}%`;
}

function currentYear() {
  return new Date().getFullYear();
}

const monthAxisLabels = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

type AgencyMarginYearSeries = {
  year: number;
  months: number[];
  total: number;
  lastMonthIndex: number;
};

function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string) {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), milliseconds);
  });

  return Promise.race([promise, timeout]).finally(() => {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  });
}

export function StaticApp({ initialView }: { initialView: StaticView }) {
  const useLocalAuth = localAuthEnabled();
  const firebaseEnabled = hasFirebaseClientConfig() && !useLocalAuth;
  const { openOtherApp, switching, switchError, switchNotice } = useAppSwitch(firebaseEnabled ? firebaseAuth() : null);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseAuthUser | null>(null);
  const [localUser, setLocalUser] = useState<SessionUser | null>(null);
  const [authReady, setAuthReady] = useState(useLocalAuth || !firebaseEnabled);
  const [dataReady, setDataReady] = useState(!useLocalAuth && !firebaseEnabled);
  const [store, setStore] = useState<StoreData | null>(null);
  const [persistedStore, setPersistedStore] = useState<StoreData | null>(null);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [ticketCustomerId, setTicketCustomerId] = useState<string>();
  const [agencyQuoteId, setAgencyQuoteId] = useState<string>();
  const [activeView, setActiveView] = useState<StaticView>(() => normalizeInitialView(initialView));

  useEffect(() => {
    setActiveView(normalizeInitialView(initialView));
    const params = new URLSearchParams(window.location.search);
    setTicketCustomerId(params.get("customer") ?? undefined);
    setAgencyQuoteId(params.get("quote") ?? undefined);
  }, [initialView]);

  useEffect(() => {
    function handlePopState() {
      setActiveView(viewFromPath(window.location.pathname));
      const params = new URLSearchParams(window.location.search);
      setTicketCustomerId(params.get("customer") ?? undefined);
      setAgencyQuoteId(params.get("quote") ?? undefined);
    }

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (!useLocalAuth) {
      return;
    }

    queueMicrotask(() => {
      const storedEmail = window.localStorage.getItem(LOCAL_AUTH_KEY);

      if (!storedEmail) {
        setDataReady(true);
        return;
      }

      const rawStore = window.localStorage.getItem(LOCAL_STORE_KEY);
      const nextStore = rawStore
        ? normalizeStore(JSON.parse(rawStore) as Partial<StoreData>, storedEmail)
        : createDefaultClientStore(storedEmail, "Riccardo Mancini");
      const session = sessionFromStore(nextStore, storedEmail);

      setStore(nextStore);
      setPersistedStore(cloneStore(nextStore));
      setLocalUser(session);
      setDataReady(true);
    });
  }, [useLocalAuth]);

  useEffect(() => {
    if (!firebaseEnabled) {
      return;
    }

    const authTimeout = window.setTimeout(() => {
      setAuthReady(true);
    }, AUTH_READY_TIMEOUT_MS);

    try {
      const unsubscribe = onAuthStateChanged(firebaseAuth(), (user) => {
        window.clearTimeout(authTimeout);
        setFirebaseUser(user);
        setAuthReady(true);
      });

      return () => {
        window.clearTimeout(authTimeout);
        unsubscribe();
      };
    } catch (error) {
      window.clearTimeout(authTimeout);
      queueMicrotask(() => {
        setLoadError(error instanceof Error ? error.message : "Firebase Auth non disponibile.");
        setAuthReady(true);
        setDataReady(true);
      });
      return undefined;
    }
  }, [firebaseEnabled]);

  useEffect(() => {
    if (!firebaseEnabled || !authReady) {
      return;
    }

    if (!firebaseUser?.email) {
      queueMicrotask(() => {
        setStore(null);
        setPersistedStore(null);
        setDataReady(true);
      });
      return;
    }

    let cancelled = false;
    const db = firebaseDb();
    queueMicrotask(() => {
      setLoadError(null);
      setDataReady(false);
    });

    withTimeout(
      readAccessProfile(db, firebaseUser.uid).then((profile) => readFirestoreStoreForProfile(db, profile)),
      DATA_LOAD_TIMEOUT_MS,
      "La sincronizzazione dati sta impiegando troppo tempo. Controlla la connessione e riprova."
    )
      .then(async ({ isEmpty, store: nextStore }) => {
        if (isEmpty) {
          await withTimeout(
            seedFirestoreStore(db, nextStore),
            DATA_LOAD_TIMEOUT_MS,
            "La prima sincronizzazione Firebase sta impiegando troppo tempo."
          );
        }

        if (!cancelled) {
          setStore(nextStore);
          setPersistedStore(cloneStore(nextStore));
          setDataReady(true);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Errore nel caricamento dati Firebase.";
          setLoadError(message);
          setFlash({
            type: "error",
            message
          });
          setDataReady(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseEnabled, firebaseUser, retryKey]);

  const sessionUser = useMemo(() => {
    if (localUser) {
      return localUser;
    }

    if (!store || !firebaseUser?.email) {
      return null;
    }

    return sessionFromStore(store, firebaseUser.email);
  }, [firebaseUser, localUser, store]);

  async function handleLogin(email: string, password: string) {
    setFlash(null);

    if (useLocalAuth) {
      const expectedEmail = process.env.NEXT_PUBLIC_LOCAL_ADMIN_EMAIL ?? ADMIN_EMAIL;

      if (email.toLowerCase() !== expectedEmail.toLowerCase() || !password) {
        setFlash({ type: "error", message: "Credenziali non valide." });
        return;
      }

      const rawStore = window.localStorage.getItem(LOCAL_STORE_KEY);
      const nextStore = rawStore
        ? normalizeStore(JSON.parse(rawStore) as Partial<StoreData>, email)
        : createDefaultClientStore(email, "Riccardo Mancini");
      const session = sessionFromStore(nextStore, email);

      window.localStorage.setItem(LOCAL_AUTH_KEY, email);
      window.localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(nextStore));
      setStore(nextStore);
      setPersistedStore(cloneStore(nextStore));
      setLocalUser(session);
      setDataReady(true);
      return;
    }

    if (!hasFirebaseClientConfig()) {
      setFlash({ type: "error", message: "Config Firebase mancante." });
      return;
    }

    await signInWithEmailAndPassword(firebaseAuth(), email, password);
  }

  async function handleLogout() {
    if (useLocalAuth) {
      window.localStorage.removeItem(LOCAL_AUTH_KEY);
      setLocalUser(null);
      setStore(null);
      setPersistedStore(null);
      return;
    }

    await signOut(firebaseAuth());
  }

  const mutateStore: MutateStore = async (change, successMessage) => {
    if (!store || !persistedStore) {
      return false;
    }

    const nextStore = cloneStore(store);

    try {
      change(nextStore);

      if (useLocalAuth) {
        window.localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(nextStore));
      } else {
        await writeFirestoreStore(firebaseDb(), persistedStore, nextStore);
      }

      setStore(nextStore);
      setPersistedStore(cloneStore(nextStore));
      setFlash({ type: "success", message: successMessage });
      return true;
    } catch (error) {
      setFlash({
        type: "error",
        message: error instanceof Error ? error.message : "Operazione non riuscita."
      });
      return false;
    }
  };

  const createAccessUser: CreateAccessUser = async (input) => {
    if (!store || !persistedStore || sessionUser?.role !== "admin") {
      return false;
    }

    if (useLocalAuth) {
      setFlash({
        type: "error",
        message: "La creazione degli accessi Firebase non e disponibile in modalita locale."
      });
      return false;
    }

    const nextStore = cloneStore(store);

    try {
      addUserToStore(nextStore, {
        email: input.email,
        name: input.name,
        role: input.role,
        sourceId: input.sourceId
      });

      const createdUser = nextStore.users.find(
        (item) => item.email === input.email.trim().toLowerCase()
      ) as User | undefined;

      if (!createdUser) {
        throw new Error("Impossibile preparare il nuovo utente.");
      }

      await provisionFirebaseUserAccess(createdUser, input.password);
      setStore(nextStore);
      setPersistedStore(cloneStore(nextStore));
      setFlash({ type: "success", message: "Accesso creato e abilitato correttamente." });
      return true;
    } catch (error) {
      setFlash({
        type: "error",
        message: error instanceof Error ? error.message : "Creazione accesso non riuscita."
      });
      return false;
    }
  };

  function navigateToView(view: StaticView, href: string) {
    setFlash(null);
    setActiveView(view);
    const params = new URL(href, window.location.origin).searchParams;
    setTicketCustomerId(params.get("customer") ?? undefined);
    setAgencyQuoteId(params.get("quote") ?? undefined);
    window.history.pushState(null, "", href);
    window.scrollTo({ top: 0 });
  }

  if (switching) {
    return <main className="app-shell"><p role="status">Accesso a Energia…</p></main>;
  }

  const visibleFlash: Flash | null = flash ?? (switchError ? { type: "error", message: switchError } : null);
  if (initialView === "login" && !sessionUser) {
    return <LoginScreen flash={visibleFlash} onLogin={handleLogin} useLocalAuth={useLocalAuth} warning={switchNotice} />;
  }

  if (!authReady || !dataReady) {
    return <LoadingScreen />;
  }

  if (loadError && firebaseUser?.email) {
    return (
      <LoadErrorScreen
        error={loadError}
        onLogout={handleLogout}
        onRetry={() => {
          setRetryKey((value) => value + 1);
        }}
      />
    );
  }

  if (!sessionUser || !store) {
    return (
      <LoginScreen
        flash={visibleFlash}
        onLogin={handleLogin}
        useLocalAuth={useLocalAuth}
        warning={
          switchNotice || (useLocalAuth
            ? undefined
            : firebaseEnabled
            ? "Accesso effettuato, ma l'utente non e configurato nel gestionale."
            : "Config Firebase mancante per la produzione.")
        }
      />
    );
  }

  const requestedView = activeView === "login" ? "dashboard" : activeView;
  const view = canUseView(sessionUser, requestedView) ? requestedView : firstViewForUser(sessionUser);

  return (
    <AppChrome user={sessionUser} view={view} flash={visibleFlash} onLogout={handleLogout} onNavigate={navigateToView} onAppSwitch={openOtherApp} switchNotice={switchNotice}>
      {view === "dashboard" && (sessionUser.role === "operativo"
        ? <SavedQuotesView key="board" kanban store={store} user={sessionUser} mutateStore={mutateStore} />
        : isPersonalUser(sessionUser)
        ? <CollaboratorDashboard store={store} user={sessionUser} />
        : <DashboardView store={store} user={sessionUser} mutateStore={mutateStore} />)}
      {view === "customers-new" && <NewCustomerView store={store} user={sessionUser} mutateStore={mutateStore} />}
      {view === "customers" && <CustomersView store={store} user={sessionUser} mutateStore={mutateStore} onOpenTicket={(customer) => navigateToView("tickets", `/tickets/?customer=${encodeURIComponent(customer.id)}`)} />}
      {view === "caricamenti" && <CaricamentiView store={store} user={sessionUser} mutateStore={mutateStore} />}
      {view === "cte-contratti" && <CteContractsView offers={store.managedOffers} />}
      {view === "offers" && <ManagedOffersView store={store} user={sessionUser} mutateStore={mutateStore} />}
      {view === "call-calendar" && <EnergyCallCalendar store={store} user={sessionUser} mutateStore={mutateStore} />}
      {view === "tickets" && <TicketsView store={store} user={sessionUser} mutateStore={mutateStore} initialCustomer={visibleCustomers(sessionUser, store).find((customer) => customer.id === ticketCustomerId)} onClearInitialCustomer={() => { setTicketCustomerId(undefined); window.history.replaceState(null, "", "/tickets/"); }} />}
      {view === "saved-quotes" && <SavedQuotesView key="archive" store={store} user={sessionUser} mutateStore={mutateStore} />}
      {view === "sources" && (
        <SourcesView
          store={store}
          user={sessionUser}
          mutateStore={mutateStore}
          createAccessUser={createAccessUser}
        />
      )}
      {view === "users" && <UsersView store={store} user={sessionUser} mutateStore={mutateStore} />}
      {view === "commissions" && <CommissionsView store={store} user={sessionUser} mutateStore={mutateStore} />}
      {view === "agency-commissions" && <AgencyCommissionView
        key={agencyQuoteId ?? ticketCustomerId ?? "agency"}
        store={store} user={sessionUser} mutateStore={mutateStore}
        initialQuote={store.energyQuotes.find(quote => quote.id === agencyQuoteId)}
        initialCustomer={store.customers.find(customer => customer.id === ticketCustomerId)}
      />}
      {view === "commission-rules" && <RulesView store={store} user={sessionUser} mutateStore={mutateStore} />}
      {view === "preventivatore" && <PreventivatoreView store={store} user={sessionUser} mutateStore={mutateStore} />}
    </AppChrome>
  );
}

function ServiceBrandLogo() {
  return <div className="service-brand-logo">
    <Image src="/mancini-luce-gas-logo.svg" alt="Mancini Service Luce e Gas" width={336} height={192} loading="eager" />
  </div>;
}

function LoginScreen({
  flash,
  onLogin,
  useLocalAuth,
  warning
}: {
  flash: Flash | null;
  onLogin: (email: string, password: string) => Promise<void>;
  useLocalAuth: boolean;
  warning?: string;
}) {
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = formData(event);
    setLoading(true);

    try {
      await onLogin(textValue(data, "email"), textValue(data, "password"));
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-panel">
        <div className="brand-block">
          <ServiceBrandLogo />
          <h1>Gestionale Energia</h1>
        </div>
        {warning && <div className="alert error">{warning}</div>}
        {flash && <div className={`alert ${flash.type}`}>{flash.message}</div>}
        {useLocalAuth && <div className="alert success">Modalita locale attiva per sviluppo.</div>}
        <form className="form-grid" onSubmit={submit}>
          <label>
            Email
            <input name="email" type="email" required />
          </label>
          <label>
            Password
            <input name="password" type="password" required />
          </label>
          <button className="primary-button" disabled={loading} type="submit">
            {loading ? "Accesso..." : "Entra"}
          </button>
        </form>
      </section>
    </main>
  );
}

function LoadingScreen() {
  return null;
}

function LoadErrorScreen({
  error,
  onLogout,
  onRetry
}: {
  error: string;
  onLogout: () => Promise<void>;
  onRetry: () => void;
}) {
  return (
    <main className="login-shell">
      <section className="login-panel">
        <div className="brand-block">
          <ServiceBrandLogo />
          <h1>Dati non caricati</h1>
        </div>
        <div className="alert error">{error}</div>
        <div className="split-actions">
          <button className="primary-button" type="button" onClick={onRetry}>
            Riprova
          </button>
          <button className="secondary-button" type="button" onClick={() => void onLogout()}>
            Esci
          </button>
        </div>
      </section>
    </main>
  );
}

function AppChrome({
  children,
  flash,
  onAppSwitch,
  onNavigate,
  onLogout,
  switchNotice,
  user,
  view
}: {
  children: ReactNode;
  flash: Flash | null;
  onAppSwitch: MouseEventHandler<HTMLAnchorElement>;
  onNavigate: (view: StaticView, href: string) => void;
  onLogout: () => Promise<void>;
  switchNotice: string;
  user: SessionUser;
  view: StaticView;
}) {
  const currentPage = navItems.find((item) => item.view === view);
  const operativo = user.role === "operativo";
  const primaryViews: StaticView[] = operativo
    ? ["dashboard", "call-calendar", "customers", "saved-quotes", "preventivatore"]
    : ["dashboard", "caricamenti", "call-calendar", "saved-quotes", "preventivatore"];
  const availableItems = navItems.filter((item) => canUseNavItem(user, item));
  const primaryItems = primaryViews.flatMap((target) => availableItems.filter((item) => item.view === target));
  const menuItems = operativo ? availableItems.filter((item) => !primaryViews.includes(item.view))
    : ["offers", "cte-contratti", "sources", "commissions", "agency-commissions", "commission-rules", "users"].flatMap((target) =>
      availableItems.filter((item) => item.view === target));
  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="topbar-brand">
          <ServiceBrandLogo />
          <p className="topbar-app-name">Gestionale Energia</p>
        </div>
        <div className="topbar-actions">
          <div className="user-pill">
            <ShieldCheck size={17} />
            <span>{user.name}</span>
            <strong>{roleLabels[user.role]}</strong>
          </div>
          {!operativo && <a className="secondary-button topbar-app-switch" href={otherAppUrl} onClick={onAppSwitch}>
            <ArrowUpRight size={16} aria-hidden="true" />
            <span>Passa a Frontline</span>
          </a>}
          <button className="icon-button" type="button" onClick={() => void onLogout()} title="Esci">
            <LogOut size={19} />
          </button>
        </div>
      </header>
      <AppNavigation
        compact={operativo}
        primaryItems={primaryItems}
        menuItems={menuItems}
        activeHref={currentPage?.href}
        onNavigate={(href) => onNavigate(viewFromPath(href), href)}
      />
      {!operativo && (["dashboard", "caricamenti", "customers-new", "customers", "tickets"] as StaticView[]).includes(view) && (
        <nav className="workspace-links print-hidden" aria-label="Gestione clienti">
          {navItems.filter((item) => ["customers-new", "customers", "tickets"].includes(item.view) && canUseNavItem(user, item)).map((item) => (
            <a key={item.view} href={item.href} aria-current={item.view === view ? "page" : undefined} onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              event.preventDefault();
              onNavigate(item.view, item.href);
            }}>{item.icon}{item.label}</a>
          ))}
        </nav>
      )}
      {currentPage && <h1 className="visually-hidden print-hidden">{currentPage.label}</h1>}
      {flash && <div className={`alert ${flash.type}`}>{flash.message}</div>}
      {switchNotice && <div className="alert" role="status">{switchNotice}</div>}
      {children}
    </main>
  );
}

function CollaboratorDashboard({ store, user }: Omit<ViewProps, "mutateStore">) {
  const customers = visibleCustomers(user, store);
  const agencyRecords = visibleAgencyMarginRecords(user, store);
  const trackingByPod = new Map(
    summarizeCustomerTracking(agencyRecords).rows.map((row) => [row.podPdrNorm, row])
  );
  const commissionEntries = visibleCommissionEntries(user, store);
  const maturedEntries = maturedCommissionEntries(commissionEntries, currentMonthKey());
  const payments = commissionPaymentsUpTo(visibleCommissionPayments(user, store), today());
  const generated = commissionEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const matured = maturedEntries.reduce((sum, entry) => sum + entry.amount, 0);
  const paid = payments.reduce((sum, payment) => sum + payment.amount, 0);
  const activeCustomers = customers.filter(
    (customer) => customerLifeStatus(customer, trackingByPod.get(customer.podPdrNorm)) === "attivo"
  ).length;
  const recentEntries = commissionEntries
    .slice()
    .sort((a, b) => b.dueMonth.localeCompare(a.dueMonth) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6);

  return (
    <>
      <section className="stats-grid">
        <StatCard icon={<UsersRound size={24} />} label="Clienti in portafoglio" value={customers.length} />
        <StatCard icon={<SearchCheck size={24} />} label="Clienti attivi" value={activeCustomers} />
        <StatCard icon={<BadgeEuro size={24} />} label="Provvigioni generate" value={formatEuro(generated)} />
        <StatCard icon={<ReceiptText size={24} />} label="Provvigioni da ricevere" value={formatEuro(Math.max(0, matured - paid))} />
      </section>

      <section className="dashboard-main-grid">
        <section className="table-section no-margin">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Area personale</p>
              <h2>Le tue ultime provvigioni</h2>
              <p className="muted-text">Sono mostrati esclusivamente gli importi generati per te.</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="compact-table">
              <thead>
                <tr>
                  <th>Mese</th>
                  <th>Cliente</th>
                  <th>POD/PDR</th>
                  <th>Importo</th>
                </tr>
              </thead>
              <tbody>
                {recentEntries.map((entry) => (
                  <tr key={entry.id}>
                    <td>{formatMonthKey(entry.dueMonth)}</td>
                    <td>{[entry.customerName, entry.customerSurname].filter(Boolean).join(" ") || "-"}</td>
                    <td>{entry.pod ?? "-"}</td>
                    <td><strong>{formatEuro(entry.amount)}</strong></td>
                  </tr>
                ))}
                {recentEntries.length === 0 && (
                  <tr><td className="empty-state" colSpan={4}>Nessuna provvigione ancora generata.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="panel operations-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Riepilogo</p>
              <h2>La tua posizione</h2>
            </div>
          </div>
          <div className="summary-list">
            <SummaryRow label="Provvigioni generate" value={formatEuro(generated)} />
            <SummaryRow label="Provvigioni maturate" value={formatEuro(matured)} />
            <SummaryRow label="Provvigioni pagate" value={formatEuro(paid)} />
            <SummaryRow label="Da ricevere" value={formatEuro(Math.max(0, matured - paid))} />
            <SummaryRow label="Clienti attivi" value={activeCustomers} />
            <SummaryRow label="Clienti usciti" value={customers.length - activeCustomers} />
          </div>
        </aside>
      </section>
    </>
  );
}

function DashboardView({ store, user, mutateStore }: ViewProps) {
  const [trendCommodity, setTrendCommodity] = useState<"entrambi" | "luce" | "gas">("entrambi");
  const [trendMetric, setTrendMetric] = useState<"andamento" | "agenzia">("andamento");
  const [trendPeriod, setTrendPeriod] = useState<3 | 6 | 12>(12);
  const [uploadCategory, setUploadCategory] = useState<UploadCategory>("caricamenti");
  const [agencyBillingMonth, setAgencyBillingMonth] = useState(currentMonthKey());
  const [agencyMarginImportMode, setAgencyMarginImportMode] = useState<AgencyMarginImportMode>("update");
  const customers = visibleCustomers(user, store);
  const loadingRecords = visibleLoadingRecords(user, store);
  const agencyMarginRecords = visibleAgencyMarginRecords(user, store);
  const agencySummary = summarizeAgencyMargins(agencyMarginRecords);
  const activeAgencyMarginYear = currentYear();
  const activeAgencyMarginYearTotal = agencyMarginYearTotal(agencyMarginRecords, activeAgencyMarginYear);
  const agencyMarginYearSeries = buildAgencyMarginYearSeries(agencyMarginRecords, activeAgencyMarginYear);
  const [showAgencyMarginHistory, setShowAgencyMarginHistory] = useState(false);
  const customerTracking = summarizeCustomerTracking(agencyMarginRecords);
  const customerTrackingByPod = new Map(customerTracking.rows.map((row) => [row.podPdrNorm, row]));
  const sources = [...visibleSourcesForUser(user, store.sources)].sort((a, b) => a.name.localeCompare(b.name, "it"));
  const cutoffDate = today();
  const maturityCutoffMonthKey = currentMonthKey();
  const commissionEntries = visibleCommissionEntries(user, store);
  const maturedEntries = maturedCommissionEntries(commissionEntries, maturityCutoffMonthKey);
  const commissionPayments = commissionPaymentsUpTo(visibleCommissionPayments(user, store), cutoffDate);
  const commissionRows = summarizeCommissionRows(
    maturedEntries,
    commissionPayments,
    sources
  );
  const totalCommissions = commissionRows.reduce((sum, row) => sum + row.total, 0);
  const paidCommissions = commissionRows.reduce((sum, row) => sum + row.paid, 0);
  const matchedLoading = loadingRecords.filter((record) => record.matchedSourceId).length;
  const unmatchedLoading = Math.max(0, loadingRecords.length - matchedLoading);
  const exitedCustomers = customers.filter(
    (customer) => customerLifeStatus(customer, customerTrackingByPod.get(customer.podPdrNorm)) === "uscito"
  ).length;
  const commissionsDue = Math.max(0, totalCommissions - paidCommissions);
  const monthlyRows = monthlyPerformance(
    customers,
    maturedEntries,
    store.productionMetrics,
    loadingRecords
  );
  const trendRows =
    trendMetric === "agenzia"
      ? trendRowsFromAgency(agencyMarginRecords)
      : monthlyRows.map((row) => ({
          monthKey: row.monthKey,
          label: formatMonthKey(row.monthKey),
          shortLabel: formatShortMonthKey(row.monthKey),
          luce: row.luce,
          gas: row.gas,
          total: row.luce + row.gas,
          inValidation: row.inValidation,
          blocked: row.blocked,
          exited: row.exited,
          commissions: row.commissions
        }));
  const visibleTrendRows = trendRows
    .slice()
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .slice(-trendPeriod);
  const maxTrendValue = Math.max(...visibleTrendRows.map((row) => trendValue(row, trendCommodity)), 1);
  const latestUploads = store.uploadedFiles.slice(0, 5);

  async function upload(event: FormEvent<HTMLFormElement>) {
    const data = formData(event);
    const files = data
      .getAll("files")
      .filter((item): item is File => item instanceof File && item.size > 0);
    const category = textValue(data, "category") as UploadCategory;
    const billingMonth = textValue(data, "referenceMonth") || undefined;
    const consumptionMonth = billingMonth ? consumptionMonthFromBillingMonth(billingMonth) : undefined;
    const commodity = textValue(data, "commodity") as Commodity;
    const selectedAgencyMarginImportMode: AgencyMarginImportMode =
      textValue(data, "agencyMarginImportMode") === "overwrite" ? "overwrite" : "update";

    if (files.length === 0) {
      throw new Error("Seleziona almeno un file.");
    }

    const parsed = await Promise.all(
      files.map(async (file) => {
        const buffer = await file.arrayBuffer();

        if (category === "caricamenti") {
          return { kind: "loading" as const, file, loading: parseCaricamentiWorkbook(buffer) };
        }

        if (category === "margini_agenzia") {
          const marginCommodity = commodity === "luce" || commodity === "gas" ? commodity : undefined;

          if (!consumptionMonth || !marginCommodity) {
            throw new Error("Per le provvigioni agenzia servono mese di fatturazione e tipologia.");
          }

          return {
            kind: "margin" as const,
            file,
            margin: parseAgencyMarginCsv(buffer, file.name, {
              monthKey: consumptionMonth,
              commodity: marginCommodity
            })
          };
        }

        return { kind: "metadata" as const, file };
      })
    );

    let message = "File caricato.";
    await mutateStore((draft) => {
      const summaries: string[] = [];

      for (const item of parsed) {
        const marginCommodity = commodity === "luce" || commodity === "gas" ? commodity : undefined;
        const historyName = category === "margini_agenzia" && consumptionMonth && marginCommodity
          ? agencyMarginHistoryFileName(item.file.name, marginCommodity, consumptionMonth)
          : item.file.name;
        const uploadRecord = addUploadedFileToStore(draft, {
          originalName: historyName,
          category,
          mimeType: item.file.type,
          size: item.file.size,
          uploadedBy: user.id,
          referenceMonth: category === "margini_agenzia" ? consumptionMonth : undefined,
          commodity: category === "margini_agenzia" && (commodity === "luce" || commodity === "gas") ? commodity : undefined
        });

        if (item.kind === "loading") {
          const result = importLoadingRecordsToStore(draft, {
            uploadedFileId: uploadRecord.id,
            rows: item.loading.rows,
            totalRows: item.loading.totalRows,
            skippedRows: item.loading.skippedRows
          });
          summaries.push(`${item.file.name}: ${result.importedRows} nuovi, ${result.updatedRows} aggiornati.`);
        } else if (item.kind === "margin") {
          const result = importAgencyMarginRecordsToStore(draft, {
            uploadedFileId: uploadRecord.id,
            rows: item.margin.rows,
            totalRows: item.margin.totalRows,
            skippedRows: item.margin.skippedRows,
            replaceMonthlyScopes: selectedAgencyMarginImportMode === "overwrite"
          });
          const modeLabel = selectedAgencyMarginImportMode === "overwrite" ? "sovrascritto" : "aggiornato";
          summaries.push(
            `${historyName}: mese di consumo ${modeLabel}, ${result.importedRows} nuovi, ${result.updatedRows} aggiornati, ${result.generatedCommissionRows} provvigioni generate.`
          );
        } else {
          summaries.push(`${item.file.name}: metadati salvati.`);
        }
      }

      message = summaries.join(" ");
    }, message);
  }

  return (
    <>
      <section className="stats-grid">
        <StatCard icon={<UsersRound size={24} />} label="Contratti" value={customers.length} />
        <StatCard icon={<SearchCheck size={24} />} label="Da abbinare" value={unmatchedLoading} />
        <StatCard
          active={showAgencyMarginHistory}
          detail={`${activeAgencyMarginYear}: ${formatEuro(activeAgencyMarginYearTotal)} - clicca per storico`}
          icon={<ReceiptText size={24} />}
          label="Margine agenzia"
          onClick={() => setShowAgencyMarginHistory((value) => !value)}
          value={formatEuro(agencySummary.totalMargin)}
        />
        <StatCard icon={<BadgeEuro size={24} />} label="Da pagare" value={formatEuro(commissionsDue)} />
      </section>

      {showAgencyMarginHistory && (
        <section className="table-section agency-margin-history">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Margine agenzia</p>
              <h2>Storico guadagni mese per mese</h2>
            </div>
            <span className="chart-note">Totale {activeAgencyMarginYear}: {formatEuro(activeAgencyMarginYearTotal)}</span>
          </div>
          <AgencyMarginLineChart series={agencyMarginYearSeries} />
        </section>
      )}

      <section className="dashboard-main-grid">
        <div className="dashboard-primary-column">
          <section className="table-section performance-section">
            <div className="section-heading performance-heading">
              <div>
                <p className="eyebrow">Andamento</p>
                <h2>Luce e gas mese per mese</h2>
              </div>
              <div className="trend-filter-stack">
                <FilterGroup label="Tipologia">
                  <button className={`filter-chip ${trendCommodity === "entrambi" ? "active" : ""}`} type="button" onClick={() => setTrendCommodity("entrambi")}>
                    Entrambi
                  </button>
                  <button className={`filter-chip ${trendCommodity === "luce" ? "active" : ""}`} type="button" onClick={() => setTrendCommodity("luce")}>
                    Luce
                  </button>
                  <button className={`filter-chip ${trendCommodity === "gas" ? "active" : ""}`} type="button" onClick={() => setTrendCommodity("gas")}>
                    Gas
                  </button>
                </FilterGroup>
                <FilterGroup label="Dato">
                  <button className={`filter-chip ${trendMetric === "andamento" ? "active" : ""}`} type="button" onClick={() => setTrendMetric("andamento")}>
                    Andamento
                  </button>
                  <button className={`filter-chip ${trendMetric === "agenzia" ? "active" : ""}`} type="button" onClick={() => setTrendMetric("agenzia")}>
                    Provvigioni agenzia
                  </button>
                </FilterGroup>
                <FilterGroup label="Periodo">
                  {[3, 6, 12].map((period) => (
                    <button className={`filter-chip ${trendPeriod === period ? "active" : ""}`} key={period} type="button" onClick={() => setTrendPeriod(period as 3 | 6 | 12)}>
                      {period} mesi
                    </button>
                  ))}
                </FilterGroup>
              </div>
            </div>
            <div className="histogram-grid single">
              <article className={`histogram-card ${trendCommodity}`}>
                <div className="histogram-title">
                  <BarChart3 size={20} />
                  <h2>{trendMetric === "agenzia" ? "Provvigioni agenzia" : "Andamento"} - {trendCommodity}</h2>
                </div>
                <div className="histogram-bars">
                  {visibleTrendRows.map((row) => {
                    const value = trendValue(row, trendCommodity);
                    return (
                      <div className="histogram-column" key={row.monthKey}>
                        <div className="bar-track">
                          <div
                            className={`bar-fill ${value <= 0 ? "empty" : ""}`}
                            data-tooltip={trendTooltip(row, trendMetric, value)}
                            style={{ height: barHeight(value, maxTrendValue) }}
                            tabIndex={0}
                          />
                        </div>
                        <span className="bar-label">{row.shortLabel}</span>
                      </div>
                    );
                  })}
                </div>
              </article>
            </div>
            <details className="expandable-table">
              <summary>Espandi tabella</summary>
              <div className="table-wrap">
                <table className="compact-table">
                  <thead>
                    <tr>
                      <th>Mese</th>
                      <th>Luce</th>
                      <th>Gas</th>
                      <th>Totale</th>
                      <th>Provvigioni</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTrendRows.map((row) => (
                      <tr key={row.monthKey}>
                        <td>{row.label}</td>
                        <td>{trendMetric === "agenzia" ? formatEuro(row.luce) : row.luce}</td>
                        <td>{trendMetric === "agenzia" ? formatEuro(row.gas) : row.gas}</td>
                        <td>{trendMetric === "agenzia" ? formatEuro(row.total) : row.total}</td>
                        <td>{formatEuro(row.commissions)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>
        </div>

        <aside className="panel operations-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Totale</p>
              <h2>Quadro operativo</h2>
            </div>
          </div>
          <div className="summary-list">
            <SummaryRow label="Contratti totali" value={customers.length} />
            <SummaryRow label="Caricamenti importati" value={loadingRecords.length} />
            <SummaryRow label="Abbinati a fonte" value={matchedLoading} />
            <SummaryRow label="Da abbinare" value={unmatchedLoading} />
            <SummaryRow label="Clienti usciti" value={exitedCustomers} />
            <SummaryRow label="Margine luce" value={formatEuro(agencySummary.luceMargin)} />
            <SummaryRow label="Margine gas" value={formatEuro(agencySummary.gasMargin)} />
            <SummaryRow label="Provvigioni maturate" value={formatEuro(totalCommissions)} />
            <SummaryRow label="Provvigioni pagate" value={formatEuro(paidCommissions)} />
            <SummaryRow label="Provvigioni da pagare" value={formatEuro(commissionsDue)} />
          </div>
        </aside>
      </section>

      <section className="upload-dock">
        <section className="panel upload-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Caricamenti</p>
              <h2>Importa documenti</h2>
            </div>
            <FolderUp size={24} />
          </div>
          <form className="upload-form-grid" onSubmit={(event) => void upload(event)}>
            <label>
              Tipo file
              <select
                name="category"
                value={uploadCategory}
                onChange={(event) => setUploadCategory(event.target.value as UploadCategory)}
              >
                <option value="caricamenti">Caricamenti</option>
                <option value="margini_agenzia">Provvigioni agenzia</option>
                <option value="altro">Altro</option>
              </select>
            </label>
            {uploadCategory === "margini_agenzia" && (
              <>
                <label>
                  Mese di fatturazione
                  <input
                    name="referenceMonth"
                    type="month"
                    value={agencyBillingMonth}
                    onChange={(event) => setAgencyBillingMonth(event.target.value)}
                  />
                  <small>
                    Mese di consumo: {formatConsumptionMonth(consumptionMonthFromBillingMonth(agencyBillingMonth) ?? "")}
                  </small>
                </label>
                <label>
                  Tipologia
                  <select name="commodity" defaultValue="luce">
                    <option value="non_definito">Auto da POD/PDR</option>
                    <option value="luce">Luce</option>
                    <option value="gas">Gas</option>
                  </select>
                </label>
                <fieldset className="upload-mode-field">
                  <legend>Modalità import</legend>
                  <input name="agencyMarginImportMode" type="hidden" value={agencyMarginImportMode} />
                  <button
                    className={`upload-mode-button ${agencyMarginImportMode === "update" ? "active" : ""}`}
                    onClick={() => setAgencyMarginImportMode("update")}
                    type="button"
                  >
                    <span>
                      <strong>Aggiorna differenze</strong>
                      <small>Aggiunge o aggiorna le righe trovate nel file.</small>
                    </span>
                  </button>
                  <button
                    className={`upload-mode-button ${agencyMarginImportMode === "overwrite" ? "active" : ""}`}
                    onClick={() => setAgencyMarginImportMode("overwrite")}
                    type="button"
                  >
                    <span>
                      <strong>Sovrascrivi mese</strong>
                      <small>Cancella prima quel mese luce/gas e poi reimporta.</small>
                    </span>
                  </button>
                </fieldset>
              </>
            )}
            <label className="upload-file-field">
              File
              <input name="files" type="file" multiple />
            </label>
            <button className="primary-button" type="submit">
              <Upload size={18} />
              Carica e importa
            </button>
          </form>
        </section>

        <aside className="panel latest-uploads-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Archivio</p>
              <h2>Ultimi import</h2>
            </div>
          </div>
          <div className="upload-list">
            {latestUploads.map((file) => (
              <div className="upload-row" key={file.id}>
                <strong>{file.originalName}</strong>
                <span>
                  {uploadCategoryLabels[file.category]} - {formatDateTime(file.uploadedAt)}
                </span>
              </div>
            ))}
            {latestUploads.length === 0 && <p className="muted-text">Nessun file importato.</p>}
          </div>
        </aside>
      </section>
    </>
  );
}

function agencyMarginYearTotal(records: ReturnType<typeof visibleAgencyMarginRecords>, year: number) {
  const yearPrefix = `${year}-`;
  return records.reduce((sum, record) => (
    record.monthKey.startsWith(yearPrefix) && record.monthKey <= currentMonthKey() ? sum + record.marginAmount : sum
  ), 0);
}

function buildAgencyMarginYearSeries(records: ReturnType<typeof visibleAgencyMarginRecords>, activeYear: number): AgencyMarginYearSeries[] {
  const validRecords = records.filter((record) => isFullMonthKey(record.monthKey) && record.monthKey <= currentMonthKey());
  const years = validRecords
    .map((record) => Number(record.monthKey.slice(0, 4)))
    .filter((year) => Number.isFinite(year) && year <= activeYear);
  const firstYear = Math.min(...years);
  const buckets = new Map<number, AgencyMarginYearSeries>();

  if (!Number.isFinite(firstYear)) {
    return [];
  }

  for (let year = firstYear; year <= activeYear; year += 1) {
    buckets.set(year, {
      year,
      months: Array.from({ length: 12 }, () => 0),
      total: 0,
      lastMonthIndex: -1
    });
  }

  for (const record of validRecords) {
    const [year, month] = record.monthKey.split("-").map(Number);
    const bucket = buckets.get(year);

    if (!bucket || !month) {
      continue;
    }

    const monthIndex = month - 1;
    bucket.months[monthIndex] += record.marginAmount;
    bucket.total += record.marginAmount;
    bucket.lastMonthIndex = Math.max(bucket.lastMonthIndex, monthIndex);
  }

  return [...buckets.values()]
    .filter((row) => row.lastMonthIndex >= 0)
    .sort((a, b) => a.year - b.year);
}

function niceChartCeiling(value: number) {
  if (value <= 0) {
    return 1;
  }

  const rawStep = value / 4;
  const power = 10 ** Math.floor(Math.log10(rawStep));
  const ratio = rawStep / power;
  const step = power * (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10);
  return Math.ceil(value / step) * step;
}

function AgencyMarginLineChart({ series }: { series: AgencyMarginYearSeries[] }) {
  const width = 920;
  const height = 360;
  const margin = { top: 28, right: 28, bottom: 64, left: 82 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const allValues = series.flatMap((row) => row.months.slice(0, row.lastMonthIndex + 1));
  const maxValue = niceChartCeiling(Math.max(...allValues, 0));
  const palette = ["#167a5b", "#2f66d0", "#a86500", "#7c3aed", "#b42318", "#0f766e"];
  const yTicks = Array.from({ length: 5 }, (_, index) => (maxValue / 4) * index);
  const xForMonth = (monthIndex: number) => margin.left + (plotWidth / 11) * monthIndex;
  const yForValue = (value: number) => margin.top + plotHeight - (Math.max(0, value) / maxValue) * plotHeight;

  if (series.length === 0) {
    return <p className="empty-state">Nessun margine agenzia importato.</p>;
  }

  return (
    <div className="agency-line-chart-wrap">
      <div className="agency-line-chart-legend" aria-label="Anni nel grafico">
        {series.map((row, index) => (
          <span key={row.year}>
            <i style={{ background: palette[index % palette.length] }} />
            {row.year} · {formatEuro(row.total)}
          </span>
        ))}
      </div>
      <div className="agency-line-chart-scroll">
        <svg className="agency-line-chart" role="img" viewBox={`0 0 ${width} ${height}`} aria-label="Margine agenzia per mese e anno">
          <text className="axis-title y-axis-title" x={22} y={height / 2} transform={`rotate(-90 22 ${height / 2})`}>
            Importi
          </text>
          <text className="axis-title" x={margin.left + plotWidth / 2} y={height - 14} textAnchor="middle">
            Mesi
          </text>

          {yTicks.map((tick) => {
            const y = yForValue(tick);
            return (
              <g key={tick}>
                <line className="chart-grid-line" x1={margin.left} x2={width - margin.right} y1={y} y2={y} />
                <text className="chart-y-label" x={margin.left - 10} y={y + 4} textAnchor="end">
                  {formatEuro(tick)}
                </text>
              </g>
            );
          })}

          {monthAxisLabels.map((label, index) => (
            <g key={label}>
              <line className="chart-x-tick" x1={xForMonth(index)} x2={xForMonth(index)} y1={height - margin.bottom} y2={height - margin.bottom + 6} />
              <text className="chart-x-label" x={xForMonth(index)} y={height - margin.bottom + 24} textAnchor="middle">
                {label}
              </text>
            </g>
          ))}

          <line className="chart-axis-line" x1={margin.left} x2={width - margin.right} y1={height - margin.bottom} y2={height - margin.bottom} />
          <line className="chart-axis-line" x1={margin.left} x2={margin.left} y1={margin.top} y2={height - margin.bottom} />

          {series.map((row, index) => {
            const color = palette[index % palette.length];
            const points = row.months
              .slice(0, row.lastMonthIndex + 1)
              .map((value, monthIndex) => ({
                monthIndex,
                value,
                x: xForMonth(monthIndex),
                y: yForValue(value)
              }));
            const path = points.map((point, pointIndex) => `${pointIndex === 0 ? "M" : "L"} ${point.x} ${point.y}`).join(" ");

            return (
              <g key={row.year}>
                <path className="agency-line-path" d={path} fill="none" stroke={color} />
                {points.map((point) => (
                  <circle className="agency-line-point" cx={point.x} cy={point.y} fill={color} key={`${row.year}-${point.monthIndex}`} r={5}>
                    <title>{row.year} - {monthAxisLabels[point.monthIndex]}: {formatEuro(point.value)}</title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function trendRowsFromAgency(records: ReturnType<typeof visibleAgencyMarginRecords>) {
  const buckets = new Map<
    string,
    {
      monthKey: string;
      label: string;
      shortLabel: string;
      luce: number;
      gas: number;
      total: number;
      inValidation: number;
      blocked: number;
      exited: number;
      commissions: number;
    }
  >();

  for (const record of records) {
    const row =
      buckets.get(record.monthKey) ??
      {
        monthKey: record.monthKey,
        label: formatMonthKey(record.monthKey),
        shortLabel: formatShortMonthKey(record.monthKey),
        luce: 0,
        gas: 0,
        total: 0,
        inValidation: 0,
        blocked: 0,
        exited: 0,
        commissions: 0
      };

    if (record.commodity === "luce") {
      row.luce += record.marginAmount;
    } else if (record.commodity === "gas") {
      row.gas += record.marginAmount;
    }

    row.total = row.luce + row.gas;
    buckets.set(record.monthKey, row);
  }

  return [...buckets.values()].sort((a, b) => b.monthKey.localeCompare(a.monthKey)).slice(0, 12);
}

function trendValue(
  row: { luce: number; gas: number; total: number },
  commodity: "entrambi" | "luce" | "gas"
) {
  if (commodity === "luce") return row.luce;
  if (commodity === "gas") return row.gas;
  return row.total;
}

function trendTooltip(
  row: { label: string; luce: number; gas: number; total: number; inValidation: number; blocked: number; exited: number; commissions: number },
  metric: "andamento" | "agenzia",
  value: number
) {
  if (metric === "agenzia") {
    return `${row.label}\n${formatEuro(value)}\nLuce: ${formatEuro(row.luce)} | Gas: ${formatEuro(row.gas)} | Totale: ${formatEuro(row.total)}`;
  }

  return `${row.label}\n${value}\nLuce: ${row.luce} | Gas: ${row.gas} | Totale: ${row.total}\nIn validazione: ${row.inValidation} | Bloccati: ${row.blocked} | Usciti: ${row.exited}\nProvvigioni: ${formatEuro(row.commissions)}`;
}

function FilterGroup({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="filter-group">
      <span>{label}</span>
      <div className="filter-chips">{children}</div>
    </div>
  );
}

function StatCard({
  active = false,
  detail,
  icon,
  label,
  onClick,
  value
}: {
  active?: boolean;
  detail?: ReactNode;
  icon: ReactNode;
  label: string;
  onClick?: () => void;
  value: ReactNode;
}) {
  const content = (
    <>
      {icon}
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </>
  );

  if (onClick) {
    return (
      <button className={`stat-card clickable ${active ? "active" : ""} ${detail ? "has-detail" : ""}`} type="button" onClick={onClick}>
        {content}
      </button>
    );
  }

  return (
    <article className={`stat-card ${detail ? "has-detail" : ""}`}>
      {content}
    </article>
  );
}

function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function NewCustomerView({ store, user, mutateStore }: ViewProps) {
  const sources = activeSourcesForUser(user, store.sources).sort((a, b) => a.name.localeCompare(b.name, "it"));

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = formData(event);
    await mutateStore((draft) => {
      addCustomerToStore(draft, {
        podPdr: textValue(data, "podPdr"),
        name: textValue(data, "name"),
        phone: textValue(data, "phone") || undefined,
        sourceId: textValue(data, "sourceId"),
        offer: textValue(data, "offer") || undefined,
        notes: textValue(data, "notes") || undefined,
        createdBy: user.id
      });
    }, "Cliente inserito e associato alla fonte.");
  }

  return (
    <section className="panel narrow-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Pre-associazione</p>
          <h2>Nuovo cliente</h2>
        </div>
        <FilePlus2 size={24} />
      </div>
      <form className="form-grid compact" onSubmit={(event) => void submit(event)}>
        <label>
          N. POD/PDR
          <input name="podPdr" required />
        </label>
        <label>
          Nome cliente
          <input name="name" required />
        </label>
        <label>
          Telefono
          <input name="phone" type="tel" maxLength={50} autoComplete="tel" />
        </label>
        <label>
          Fonte
          <select name="sourceId" required>
            {sources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Offerta
          <input name="offer" />
        </label>
        <label className="wide-field">
          Note
          <textarea name="notes" />
        </label>
        <button className="primary-button wide-field" type="submit">
          <Save size={18} />
          Salva cliente
        </button>
      </form>
    </section>
  );
}

function CustomerPhoneEditor({ customer, onSave }: { customer: Customer; onSave: (phone: string) => Promise<boolean> }) {
  const [phone, setPhone] = useState(customer.phone ?? "");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await onSave(phone);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="customer-phone-editor" onSubmit={(event) => void submit(event)}>
      <input type="tel" aria-label={`Telefono di ${customer.name}`} value={phone} onChange={(event) => setPhone(event.target.value)} maxLength={50} placeholder="Inserisci telefono" disabled={saving} />
      <button className="secondary-button" type="submit" disabled={saving || phone.trim() === (customer.phone ?? "")} aria-label={`Salva telefono di ${customer.name}`} title="Salva telefono"><Save size={16} /></button>
    </form>
  );
}

function CustomersView({ store, user, mutateStore, onOpenTicket }: ViewProps & { onOpenTicket: (customer: Customer) => void }) {
  const [exportError, setExportError] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [sortKey, setSortKey] = useState<"name" | "source" | "value">("name");
  const [showActiveCustomers, setShowActiveCustomers] = useState(true);
  const [showExitedCustomers, setShowExitedCustomers] = useState(true);
  const customers = visibleCustomers(user, store);
  const sources = activeSourcesForUser(user, store.sources).sort((a, b) => a.name.localeCompare(b.name, "it"));
  const sourceById = new Map(store.sources.map((source) => [source.id, source]));
  const valueByPod = new Map<string, number>();
  const customerAgencyMarginRecords = visibleAgencyMarginRecords(user, store);
  const customerTracking = summarizeCustomerTracking(customerAgencyMarginRecords);
  const trackingByPod = new Map(customerTracking.rows.map((row) => [row.podPdrNorm, row]));
  const loadingRecordsByPod = new Map<string, StoreData["loadingRecords"]>();

  if (isPersonalUser(user)) {
    for (const entry of visibleCommissionEntries(user, store)) {
      const podPdrNorm = normalizePodPdr(entry.pod ?? "");
      if (podPdrNorm) {
        valueByPod.set(podPdrNorm, (valueByPod.get(podPdrNorm) ?? 0) + entry.amount);
      }
    }
  } else {
    for (const record of customerAgencyMarginRecords) {
      valueByPod.set(record.podPdrNorm, (valueByPod.get(record.podPdrNorm) ?? 0) + record.marginAmount);
    }
  }

  for (const record of visibleLoadingRecords(user, store)) {
    if (!record.podPdrNorm) {
      continue;
    }

    const rows = loadingRecordsByPod.get(record.podPdrNorm) ?? [];
    rows.push(record);
    loadingRecordsByPod.set(record.podPdrNorm, rows);
  }

  const customerRows = customers.map((customer) => {
    const source = sourceById.get(customer.sourceId);
    const tracking = trackingByPod.get(customer.podPdrNorm);
    const loadingRecords = loadingRecordsByPod.get(customer.podPdrNorm) ?? [];
    const latestLoadingRecord = loadingRecords
      .slice()
      .sort((a, b) => (b.startDate || b.signedAt || b.importedAt).localeCompare(a.startDate || a.signedAt || a.importedAt))[0];
    const lifeStatus = customerLifeStatus(customer, tracking);

    return {
      customer,
      source,
      tracking,
      lifeStatus,
      entryInfo: customerEntryInfo(customer, tracking, loadingRecords),
      fiscalId: latestLoadingRecord?.taxCode || latestLoadingRecord?.vat,
      practiceStatus: latestLoadingRecord?.status || latestLoadingRecord?.loadedStatus || latestLoadingRecord?.precheckStatus,
      value: valueByPod.get(customer.podPdrNorm) ?? 0
    };
  });
  const activeCustomersCount = customerRows.filter((row) => row.lifeStatus === "attivo").length;
  const exitedCustomersCount = customerRows.filter((row) => row.lifeStatus === "uscito").length;

  const searchNeedle = searchTerm.trim().toLowerCase();
  const rows = customerRows
    .filter(({ customer, source, lifeStatus }) => {
      if (lifeStatus === "attivo" && !showActiveCustomers) {
        return false;
      }

      if (lifeStatus === "uscito" && !showExitedCustomers) {
        return false;
      }

      if (!searchNeedle) {
        return true;
      }

      return [customer.name, customer.podPdr, customer.offer, customer.phone, source?.name]
        .filter(Boolean)
        .some((value) => value?.toLowerCase().includes(searchNeedle));
    })
    .sort((a, b) => {
      if (sortKey === "source") {
        return (
          (a.source?.name ?? "").localeCompare(b.source?.name ?? "", "it") ||
          a.customer.name.localeCompare(b.customer.name, "it")
        );
      }

      if (sortKey === "value") {
        return b.value - a.value || a.customer.name.localeCompare(b.customer.name, "it");
      }

      return a.customer.name.localeCompare(b.customer.name, "it");
    });

  function exportCustomers() {
    setExportError("");
    try {
      const workbook = createCustomersWorkbook(rows, isPersonalUser(user));
      const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date());
      writeExcelFile(workbook, `clienti-${date}.xlsx`, { compression: true });
    } catch {
      setExportError("Esportazione non riuscita. Riprova.");
    }
  }

  return (
    <section className="table-section no-margin customer-directory" aria-labelledby="customer-directory-title">
      <div className="section-heading customer-directory-heading">
        <div>
          <h2 id="customer-directory-title">{isPersonalUser(user) ? "Il tuo portafoglio clienti" : "Clienti e fonti"}</h2>
          <p className="muted-text">
            {activeCustomersCount} {activeCustomersCount === 1 ? "attivo" : "attivi"} · {exitedCustomersCount} {exitedCustomersCount === 1 ? "uscito" : "usciti"}
            {!isPersonalUser(user) && " · Ultimi 2 mesi disponibili"}
          </p>
        </div>
        <div className="section-actions customer-directory-controls">
          <label className="customer-directory-search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label="Ricerca clienti"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Nome, POD/PDR, tel., fonte"
            />
          </label>
          <label className="customer-directory-sort">
            Ordina
            <select value={sortKey} onChange={(event) => setSortKey(event.target.value as typeof sortKey)}>
              <option value="name">Nome / cognome</option>
              <option value="source">Fonte</option>
              <option value="value">Valore cliente</option>
            </select>
          </label>
          <div className="checkbox-filter-group" role="group" aria-label="Filtro stato clienti">
            <label className="checkbox-filter">
              <input
                checked={showActiveCustomers}
                onChange={(event) => setShowActiveCustomers(event.target.checked)}
                type="checkbox"
              />
              Attivi
            </label>
            <label className="checkbox-filter">
              <input
                checked={showExitedCustomers}
                onChange={(event) => setShowExitedCustomers(event.target.checked)}
                type="checkbox"
              />
              Usciti
            </label>
          </div>
          <button className="secondary-button" type="button" onClick={exportCustomers} disabled={rows.length === 0} title="Esporta i clienti visualizzati, rispettando ricerca, filtri e ordinamento">
            <Download size={15} aria-hidden="true" /> Esporta Excel ({rows.length})
          </button>
        </div>
      </div>
      {exportError && <div className="alert error" role="alert">{exportError}</div>}
      <div className="table-wrap" role="region" aria-label="Tabella clienti" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Cliente</th>
              <th>Telefono</th>
              <th>POD/PDR</th>
              <th>Tipologia</th>
              <th>CF / P.IVA</th>
              <th>Fonte</th>
              <th>{isPersonalUser(user) ? "Le tue provvigioni" : "Valore cliente"}</th>
              <th>Stato</th>
              <th>Data entrata</th>
              <th>Creato</th>
              <th>Richieste</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ customer, source, tracking, lifeStatus, entryInfo, fiscalId, practiceStatus, value }) => (
              <tr key={customer.id}>
                <td>
                  <div className="customer-name-cell">
                    <span className={`status-dot ${lifeStatus}`} title={lifeStatus === "attivo" ? "Cliente attivo" : "Cliente uscito"} />
                    <span>
                      <strong>{customer.name}</strong>
                      {customer.offer && <small>{customer.offer}</small>}
                    </span>
                  </div>
                </td>
                <td>
                  {isPersonalUser(user) ? customer.phone || "-" : (
                    <CustomerPhoneEditor key={`${customer.id}:${customer.phone ?? ""}`} customer={customer} onSave={(phone) =>
                      mutateStore((draft) => setCustomerPhoneInStore(draft, customer.id, phone), "Telefono cliente aggiornato.")
                    } />
                  )}
                </td>
                <td className="customer-directory-code">{customer.podPdr}
                  {user.role === "admin" && customer.commodity !== "non_definito" && (
                    <small><a href={`/agency-commissions/?customer=${encodeURIComponent(customer.id)}`}>Pratica agenzia</a></small>
                  )}
                </td>
                <td>
                  <span className={`status-badge ${customer.commodity}`}>{commodityLabels[customer.commodity]}</span>
                </td>
                <td className="customer-directory-code">{fiscalId ?? "-"}</td>
                <td className="customer-directory-source">
                  {isPersonalUser(user) ? (
                    <strong>{source?.name ?? "-"}</strong>
                  ) : (
                    <select
                      aria-label={`Fonte di ${customer.name}`}
                      value={customer.sourceId}
                      onChange={(event) =>
                        void mutateStore(
                          (draft) => reassignCustomerInStore(draft, customer.id, event.target.value),
                          "Fonte aggiornata."
                        )
                      }
                    >
                      {sources.map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <small>{source?.kind}</small>
                </td>
                <td>
                  <strong>{formatEuro(value)}</strong>
                  <small>{isPersonalUser(user) ? "Provvigioni generate per te" : "Provvigioni agenzia"}</small>
                </td>
                <td>
                  <div className="customer-life-state">
                    <span className={`life-status-badge ${lifeStatus}`}>{lifeStatus === "attivo" ? "Attivo" : "Uscito"}</span>
                    {!isPersonalUser(user) && (
                      <select
                        aria-label={`Stato di ${customer.name}`}
                        value={customer.status}
                        onChange={(event) =>
                          void mutateStore(
                            (draft) => setCustomerStatusInStore(draft, customer.id, event.target.value as CustomerStatus),
                            "Stato cliente aggiornato."
                          )
                        }
                      >
                        <option value="attivo">Attivo</option>
                        <option value="in_lavorazione">In lavorazione</option>
                        <option value="cessato">Cessato</option>
                      </select>
                    )}
                    <small>
                      {isPersonalUser(user)
                        ? practiceStatus || (customer.status === "cessato" ? "Chiuso" : "Stato gestionale")
                        : tracking
                          ? `Ultimo margine: ${formatMonthKey(tracking.lastMonthKey)}`
                          : customer.status === "cessato"
                            ? "Chiuso manualmente"
                            : "Non ancora nei margini"}
                    </small>
                  </div>
                </td>
                <td>
                  <strong>{entryInfo.label}</strong>
                  <small>{entryInfo.detail}</small>
                </td>
                <td>{formatDateTime(customer.createdAt)}</td>
                <td><button className="secondary-button" type="button" onClick={() => onOpenTicket(customer)}><MessageCircle size={16} /> Apri ticket</button></td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td className="empty-state" colSpan={11}>
                  Nessun cliente presente.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function SourcesView({ store, user, mutateStore, createAccessUser }: SourcesViewProps) {
  const [accessRole, setAccessRole] = useState<UserRole>("agent");
  const [accessSourceId, setAccessSourceId] = useState("");
  const [accessName, setAccessName] = useState("");
  const [accessEmail, setAccessEmail] = useState("");
  const [accessPassword, setAccessPassword] = useState("");
  const [creatingAccess, setCreatingAccess] = useState(false);

  if (user.role !== "admin" && user.role !== "frontline" && user.role !== "operativo") {
    return <LockedPanel />;
  }

  const compatibleSources = store.sources.filter((source) => {
    if (!source.active) return false;
    if (accessRole === "agent") return source.kind === "collaboratore";
    if (accessRole === "frontline") return source.kind === "frontline";
    return false;
  });
  const selectedSourceId = compatibleSources.some((source) => source.id === accessSourceId)
    ? accessSourceId
    : compatibleSources[0]?.id ?? "";
  const roleNeedsSource = accessRole === "agent" || accessRole === "frontline";
  const usersBySource = new Map<string, User[]>();

  for (const configuredUser of store.users) {
    if (!configuredUser.sourceId) continue;
    const sourceUsers = usersBySource.get(configuredUser.sourceId) ?? [];
    sourceUsers.push(configuredUser);
    usersBySource.set(configuredUser.sourceId, sourceUsers);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = formData(event);
    await mutateStore((draft) => {
      addSourceToStore(draft, {
        name: textValue(data, "name"),
        kind: textValue(data, "kind") as SourceKind
      });
    }, "Fonte aggiunta.");
  }

  async function submitAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreatingAccess(true);

    try {
      const success = await createAccessUser({
        email: accessEmail,
        name: accessName,
        password: accessPassword,
        role: accessRole,
        sourceId: roleNeedsSource ? selectedSourceId : undefined
      });

      if (success) {
        setAccessName("");
        setAccessEmail("");
        setAccessPassword("");
      }
    } finally {
      setCreatingAccess(false);
    }
  }

  return (
    <>
      <section className="panel narrow-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Fonti</p>
            <h2>Nuova fonte</h2>
          </div>
          <UserPlus size={24} />
        </div>
        <form className="form-grid compact" onSubmit={(event) => void submit(event)}>
          <label>
            Nome
            <input name="name" required />
          </label>
          <label>
            Ruolo
            <select name="kind" defaultValue="collaboratore">
              <option value="collaboratore">Collaboratore</option>
              <option value="frontline">Frontline</option>
              <option value="sede">Sede</option>
            </select>
          </label>
          <button className="primary-button wide-field" type="submit">
            Aggiungi fonte
          </button>
        </form>
      </section>
      {user.role === "admin" && (
        <section className="panel narrow-panel access-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Accesso gestionale</p>
              <h2>Associa email, password e ruolo</h2>
            </div>
            <ShieldCheck size={24} />
          </div>
          <form className="form-grid compact" onSubmit={(event) => void submitAccess(event)}>
            <label>
              Nome
              <input
                autoComplete="name"
                value={accessName}
                onChange={(event) => setAccessName(event.target.value)}
                required
              />
            </label>
            <label>
              Email
              <input
                autoComplete="email"
                type="email"
                value={accessEmail}
                onChange={(event) => setAccessEmail(event.target.value)}
                required
              />
            </label>
            <label>
              Ruolo
              <select
                value={accessRole}
                onChange={(event) => {
                  setAccessRole(event.target.value as UserRole);
                  setAccessSourceId("");
                }}
              >
                <option value="agent">Collaboratore</option>
                <option value="frontline">Frontline</option>
                <option value="operativo">Operativo</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <label>
              Fonte associata
              <select
                value={roleNeedsSource ? selectedSourceId : ""}
                onChange={(event) => setAccessSourceId(event.target.value)}
                disabled={!roleNeedsSource}
                required={roleNeedsSource}
              >
                {!roleNeedsSource && <option value="">Nessuna fonte richiesta</option>}
                {roleNeedsSource && compatibleSources.length === 0 && (
                  <option value="">Nessuna fonte compatibile attiva</option>
                )}
                {compatibleSources.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="wide-field">
              Password iniziale
              <input
                autoCapitalize="none"
                autoComplete="off"
                minLength={6}
                spellCheck={false}
                type="text"
                value={accessPassword}
                onChange={(event) => setAccessPassword(event.target.value)}
                required
              />
            </label>
            <p className="form-note wide-field">
              La password viene salvata soltanto da Firebase Authentication e non viene mai registrata nel gestionale.
            </p>
            <button
              className="primary-button wide-field"
              type="submit"
              disabled={creatingAccess || (roleNeedsSource && !selectedSourceId)}
            >
              {creatingAccess ? "Creazione in corso..." : "Crea e abilita accesso"}
            </button>
          </form>
        </section>
      )}
      <section className="table-section">
        <div className="section-heading">
          <h2>Elenco fonti</h2>
        </div>
        <div className="table-wrap">
          <table className="compact-table">
            <thead>
              <tr>
                <th>Fonte</th>
                <th>Tipo</th>
                <th>Stato</th>
                {user.role === "admin" && <th>Accessi associati</th>}
                <th>Azione</th>
              </tr>
            </thead>
            <tbody>
              {[...store.sources].sort((a, b) => a.name.localeCompare(b.name, "it")).map((source) => {
                const sourceUsers = usersBySource.get(source.id) ?? [];

                return (
                  <tr key={source.id}>
                    <td className="source-name">{source.name}</td>
                    <td>{sourceKindLabels[source.kind]}</td>
                    <td>{source.active ? "Attiva" : "Disattiva"}</td>
                    {user.role === "admin" && (
                      <td>
                        {sourceUsers.length > 0 ? (
                          <div className="source-access-list">
                            {sourceUsers.map((sourceUser) => (
                              <span key={sourceUser.id}>
                                <strong>{sourceUser.email}</strong>
                                <small>{roleLabels[sourceUser.role]}</small>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="muted-copy">Nessun accesso</span>
                        )}
                      </td>
                    )}
                    <td>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() =>
                          void mutateStore(
                            (draft) => setSourceActiveInStore(draft, source.id, !source.active),
                            source.active ? "Fonte disattivata." : "Fonte riattivata."
                          )
                        }
                      >
                        {source.active ? "Disattiva" : "Riattiva"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function UsersView({ store, user }: ViewProps) {
  if (user.role !== "admin") {
    return <LockedPanel />;
  }

  return (
    <>
      <section className="panel narrow-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Accessi</p>
            <h2>Gestione utenti</h2>
          </div>
          <ShieldCheck size={24} />
        </div>
        <p className="panel-copy">
          Gli accessi completi con email, password, ruolo e fonte si creano dalla pagina Fonti.
        </p>
        <a className="primary-button panel-action" href="/sources/">
          Vai a Fonti
        </a>
      </section>
      <section className="table-section">
        <div className="section-heading">
          <h2>Utenti configurati</h2>
        </div>
        <div className="table-wrap">
          <table className="compact-table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Email</th>
                <th>Ruolo</th>
                <th>Fonte</th>
              </tr>
            </thead>
            <tbody>
              {store.users.map((item) => (
                <tr key={item.id}>
                  <td>{item.name}</td>
                  <td>{item.email}</td>
                  <td>{roleLabels[item.role]}</td>
                  <td>{store.sources.find((source) => source.id === item.sourceId)?.name ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function CaricamentiView({ store, user, mutateStore }: ViewProps) {
  const loadingRecords = visibleLoadingRecords(user, store);
  const agencyRecords = visibleAgencyMarginRecords(user, store);
  const sources = activeSourcesForUser(user, store.sources).sort((a, b) => a.name.localeCompare(b.name, "it"));
  const [assignmentSourceByPod, setAssignmentSourceByPod] = useState<Record<string, string>>({});
  const [agencyMonthFilter, setAgencyMonthFilter] = useState("tutti");
  const agencyMonthOptions = [...new Set(agencyRecords.map((record) => record.monthKey))]
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a));
  const filteredAgencyRecords =
    agencyMonthFilter === "tutti"
      ? agencyRecords
      : agencyRecords.filter((record) => record.monthKey === agencyMonthFilter);
  const unmatchedCustomerRows = (() => {
    const rowsByPod = new Map<
      string,
      {
        record: AgencyMarginRecord;
        months: Set<string>;
        rowCount: number;
      }
    >();

    for (const record of agencyRecords.filter((item) => item.commissionStatus === "da_abbinare" || !item.matchedSourceId)) {
      if (!record.podPdrNorm) {
        continue;
      }

      const current = rowsByPod.get(record.podPdrNorm);

      if (!current) {
        rowsByPod.set(record.podPdrNorm, {
          record,
          months: new Set([record.monthKey]),
          rowCount: 1
        });
        continue;
      }

      current.months.add(record.monthKey);
      current.rowCount += 1;

      if (
        record.monthKey > current.record.monthKey ||
        (record.monthKey === current.record.monthKey && record.importedAt > current.record.importedAt)
      ) {
        current.record = record;
      }
    }

    return [...rowsByPod.values()]
      .sort(
        (a, b) =>
          b.record.monthKey.localeCompare(a.record.monthKey) ||
          a.record.customerName.localeCompare(b.record.customerName, "it")
      )
      .slice(0, 80);
  })();

  async function assignAgencyRecord(record: AgencyMarginRecord) {
    const sourceId = assignmentSourceByPod[record.podPdrNorm];

    if (!sourceId) {
      throw new Error("Seleziona una fonte.");
    }

    await mutateStore((draft) => {
      const existingCustomer = draft.customers.find((customer) => customer.podPdrNorm === record.podPdrNorm);

      if (existingCustomer) {
        reassignCustomerInStore(draft, existingCustomer.id, sourceId);
      } else {
        addCustomerToStore(draft, {
          podPdr: record.podPdr,
          name: record.customerName,
          sourceId,
          offer: record.offerEasy ?? record.offer,
          createdBy: user.id
        });
      }
    }, "Contratto abbinato alla fonte.");
  }

  return (
    <>
      {user.role !== "operativo" && (
        <section className="stats-grid three">
          <StatCard icon={<ClipboardList size={24} />} label="Caricamenti" value={loadingRecords.length} />
          <StatCard icon={<ReceiptText size={24} />} label="Righe provvigioni agenzia" value={agencyRecords.length} />
          <StatCard icon={<Database size={24} />} label="File importati" value={store.uploadedFiles.length} />
        </section>
      )}
      <section className="table-section no-margin">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Abbinamenti</p>
            <h2>Contratti da collegare a fonte</h2>
          </div>
        </div>
        <div className="table-wrap">
          <table className="compact-table assignment-table">
            <thead>
              <tr>
                <th>Ultimo mese</th>
                <th>Cliente</th>
                <th>POD/PDR</th>
                <th>Offerta</th>
                <th>Mesi</th>
                <th>Fonte</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {unmatchedCustomerRows.map(({ record, months, rowCount }) => (
                <tr key={record.podPdrNorm}>
                  <td>{formatMonthKey(record.monthKey)}</td>
                  <td>{record.customerName}</td>
                  <td>{record.podPdr}</td>
                  <td>{record.offerEasy ?? record.offer ?? "-"}</td>
                  <td>{months.size} mesi / {rowCount} righe</td>
                  <td>
                    <select
                      aria-label={`Fonte per ${record.customerName}`}
                      value={assignmentSourceByPod[record.podPdrNorm] ?? ""}
                      onChange={(event) =>
                        setAssignmentSourceByPod((current) => ({
                          ...current,
                          [record.podPdrNorm]: event.target.value
                        }))
                      }
                    >
                      <option value="">Seleziona</option>
                      {sources.map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button className="secondary-button table-action-button" type="button" onClick={() => void assignAgencyRecord(record)}>
                      Abbina
                    </button>
                  </td>
                </tr>
              ))}
              {unmatchedCustomerRows.length === 0 && (
                <tr>
                  <td className="empty-state" colSpan={7}>Nessun contratto da abbinare.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      {user.role !== "operativo" && (
        <>
          <section className="table-section no-margin">
            <div className="section-heading">
              <h2>Ultimi caricamenti</h2>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>POD/PDR</th>
                    <th>Offerta</th>
                    <th>Tipo</th>
                    <th>Fonte</th>
                    <th>Data firma</th>
                  </tr>
                </thead>
                <tbody>
                  {loadingRecords.slice(0, 80).map((record) => (
                    <tr key={record.id}>
                      <td>{record.customerName}</td>
                      <td>{record.podPdr}</td>
                      <td>{record.offer ?? "-"}</td>
                      <td>{commodityLabels[record.commodity]}</td>
                      <td>{store.sources.find((source) => source.id === record.matchedSourceId)?.name ?? "Da abbinare"}</td>
                      <td>{record.signedAt ? formatDate(record.signedAt) : "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="table-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Storico</p>
                <h2>Provvigioni agenzia importate</h2>
              </div>
              <label className="table-filter-control">
                Mese
                <select value={agencyMonthFilter} onChange={(event) => setAgencyMonthFilter(event.target.value)}>
                  <option value="tutti">Tutti i mesi</option>
                  {agencyMonthOptions.map((monthKey) => (
                    <option key={monthKey} value={monthKey}>
                      {formatMonthKey(monthKey)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Mese</th>
                    <th>Cliente</th>
                    <th>POD/PDR</th>
                    <th>Tipo</th>
                    <th>Margine agenzia</th>
                    <th>Provvigione fonte</th>
                    <th>Stato</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAgencyRecords.map((record) => (
                    <tr key={record.id}>
                      <td>{formatMonthKey(record.monthKey)}</td>
                      <td>{record.customerName}</td>
                      <td>{record.podPdr}</td>
                      <td>{commodityLabels[record.commodity]}</td>
                      <td>{formatEuro(record.marginAmount)}</td>
                      <td>{record.commissionAmount !== undefined ? formatEuro(record.commissionAmount) : "-"}</td>
                      <td>{record.commissionStatus === "sotto_soglia" ? "Sotto soglia" : record.commissionStatus}</td>
                    </tr>
                  ))}
                  {filteredAgencyRecords.length === 0 && (
                    <tr>
                      <td className="empty-state" colSpan={7}>Nessuna provvigione agenzia per questo mese.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </>
  );
}

function CommissionsView({ store, user, mutateStore }: ViewProps) {
  const personalUser = isPersonalUser(user);
  const sources = [...visibleSourcesForUser(user, store.sources)].sort((a, b) => a.name.localeCompare(b.name, "it"));
  const commissionEntries = visibleCommissionEntries(user, store);
  const cutoffDate = today();
  const maturityCutoffMonthKey = currentMonthKey();
  const commissionPayments = commissionPaymentsUpTo(visibleCommissionPayments(user, store), cutoffDate);
  const maturedEntries = maturedCommissionEntries(commissionEntries, maturityCutoffMonthKey);
  const latestMaturedMonthKey = latestFullMonthKey(maturedEntries);
  const uncalendarizedEntries = commissionEntries.filter((entry) => !isFullMonthKey(entry.dueMonth));
  const agencyRecords = visibleAgencyMarginRecords(user, store);
  const agencyMonthKeys = agencyRecords.map((record) => record.monthKey);
  const projectionEndMonthKey = addMonthsToMonthKey(maturityCutoffMonthKey, 12);
  const projectedEntries = personalUser
    ? visibleCommissionForecasts(user, store)
        .filter((forecast) => forecast.monthKey > maturityCutoffMonthKey && forecast.monthKey <= projectionEndMonthKey)
    : simulateFutureCommissions({
        records: agencyRecords,
        customers: store.customers,
        sources: store.sources,
        cutoffMonthKey: maturityCutoffMonthKey,
        projectionEndMonthKey
      });
  const monthlyColumns = buildCommissionMonthColumns(
    maturedEntries,
    projectionEndMonthKey,
    [...agencyMonthKeys, ...projectedEntries.map((entry) => entry.monthKey)]
  );
  const monthlyRows = buildMonthlyCommissionRows(maturedEntries, commissionPayments, sources, monthlyColumns, cutoffDate, projectedEntries);
  const [commissionMonthFilter, setCommissionMonthFilter] = useState("tutti");
  const [commissionSourceFilter, setCommissionSourceFilter] = useState("tutte");
  const [showCommissionList, setShowCommissionList] = useState(false);
  const commissionMonthOptions = [...new Set(commissionEntries.map((entry) => entry.dueMonth))]
    .filter(Boolean)
    .sort((a, b) => b.localeCompare(a));
  const filteredCommissionEntries = commissionEntries.filter((entry) => {
    const matchesMonth = commissionMonthFilter === "tutti" || entry.dueMonth === commissionMonthFilter;
    const matchesSource = commissionSourceFilter === "tutte" || entry.sourceId === commissionSourceFilter;

    return matchesMonth && matchesSource;
  });
  const rows = summarizeCommissionRows(
    maturedEntries,
    commissionPayments,
    sources
  );
  const totalMatured = rows.reduce((sum, row) => sum + row.total, 0);
  const totalPaid = rows.reduce((sum, row) => sum + row.paid, 0);
  const totalDue = rows.reduce((sum, row) => sum + row.due, 0);
  const totalProjected = monthlyRows.reduce((sum, row) => sum + row.projectedTotal, 0);
  const paymentAlerts = user.role === "admin"
    ? unpaidCommissionAlerts(sources, commissionEntries, commissionPayments, cutoffDate)
    : [];
  const commissionTableWrapRef = useRef<HTMLDivElement>(null);
  const monthlyColumnSignature = monthlyColumns.join("|");

  useEffect(() => {
    if (!personalUser || !window.matchMedia("(max-width: 720px)").matches) {
      return;
    }

    const frame = window.requestAnimationFrame(() => {
      const wrapper = commissionTableWrapRef.current;
      const currentMonthHeader = wrapper?.querySelector<HTMLElement>(
        `[data-month-key="${maturityCutoffMonthKey}"]`
      );

      if (wrapper && currentMonthHeader) {
        wrapper.scrollLeft = Math.max(0, currentMonthHeader.offsetLeft - 12);
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [maturityCutoffMonthKey, monthlyColumnSignature, personalUser]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = formData(event);
    await mutateStore((draft) => {
      addCommissionPaymentToStore(draft, {
        sourceId: textValue(data, "sourceId"),
        amount: numberValue(data, "amount"),
        paidAt: textValue(data, "paidAt"),
        period: textValue(data, "period") || undefined,
        notes: textValue(data, "notes") || undefined,
        createdBy: user.id
      });
    }, "Pagamento registrato.");
  }

  return (
    <>
      {user.role === "admin" && (
        <section className="table-section commission-payment-alerts" aria-labelledby="commission-payment-alerts-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Avviso pagamenti</p>
              <h2 id="commission-payment-alerts-title">{paymentAlerts.length > 0 ? `${paymentAlerts.length} ${paymentAlerts.length === 1 ? "fonte da pagare" : "fonti da pagare"}` : "Nessuna provvigione da pagare"}</h2>
              <p className="muted-text">Saldo da saldare: <strong>{formatEuro(paymentAlerts.reduce((sum, alert) => sum + alert.balance, 0))}</strong> · Aggiornato al {formatDate(cutoffDate)}.</p>
            </div>
            <BadgeEuro size={24} aria-hidden="true" />
          </div>
          {paymentAlerts.length > 0 ? (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Chi devi pagare</th><th>Da pagare</th><th>Da quando</th><th>Ultimo pagamento</th><th>Scadenza trimestrale</th></tr></thead>
                  <tbody>
                    {paymentAlerts.map((alert) => (
                      <tr key={alert.source.id}>
                        <td><strong>{alert.source.name}</strong>{!alert.source.active && <small>Fonte disattivata</small>}</td>
                        <td><strong>{formatEuro(alert.balance)}</strong></td>
                        <td>Da {formatMonthKey(alert.oldestUnpaidMonth)}</td>
                        <td>{alert.latestPayment ? formatDate(alert.latestPayment) : "Nessun pagamento registrato"}</td>
                        <td>{alert.quarterlyDueDate ? <span className={alert.quarterlyDueDate <= cutoffDate ? "commission-payment-overdue" : undefined}>{alert.quarterlyDueDate <= cutoffDate ? "Da saldare dal " : "Prevista il "}{formatDate(alert.quarterlyDueDate)}</span> : "Primo pagamento da effettuare"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="muted-text">“Da quando” indica il primo mese maturato ancora da saldare, considerando i pagamenti a copertura dei mesi più vecchi. Sono escluse le previsioni e le provvigioni senza mese completo. La scadenza trimestrale è calcolata dall’ultimo pagamento registrato.</p>
            </>
          ) : <p className="muted-text">Tutte le provvigioni maturate con mese completo risultano saldate.</p>}
        </section>
      )}
      {!personalUser && (
        <section className="panel narrow-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Pagamenti</p>
              <h2>Registra provvigione pagata</h2>
            </div>
            <BadgeEuro size={24} />
          </div>
          <form className="form-grid compact" onSubmit={(event) => void submit(event)}>
            <label>
              Fonte
              <select name="sourceId" required>
                {sources.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Importo
              <input name="amount" inputMode="decimal" required />
            </label>
            <label>
              Data
              <input name="paidAt" type="date" defaultValue={today()} required />
            </label>
            <label>
              Periodo
              <input name="period" placeholder="es. maggio 2026" />
            </label>
            <label className="wide-field">
              Note
              <textarea name="notes" />
            </label>
            <button className="primary-button wide-field" type="submit">
              Salva pagamento
            </button>
          </form>
        </section>
      )}
      <section className={`table-section ${personalUser ? "personal-commission-section" : ""}`}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Provvigioni</p>
            <h2>{personalUser ? "Le tue provvigioni maturate per mese" : "Provvigioni maturate per mese"}</h2>
            <p className="muted-text">
              Totali maturati fino a {formatMonthKey(maturityCutoffMonthKey)} ({formatDate(cutoffDate)}).
              {" "}
              {latestMaturedMonthKey
                ? `Ultimo mese presente nei dati: ${formatMonthKey(latestMaturedMonthKey)}.`
                : "Nessun mese calendarizzato presente."}
              {" "}
              {` Forecast personale fino a ${formatMonthKey(projectionEndMonthKey)}.`}
            </p>
            <p className="muted-text">
              Maturato: {formatEuro(totalMatured)}.
              {` Forecast futuro: ${formatEuro(totalProjected)}.`}
              {uncalendarizedEntries.length > 0
                ? ` Escluse dal maturato ${uncalendarizedEntries.length} provvigioni storiche senza mese completo.`
                : ""}
            </p>
            <p className="commission-payment-legend"><span className="commission-paid-label">Verde: mesi saldati</span><span className="commission-due-label">Arancione: mesi da saldare</span></p>
            <p className="muted-text">I pagamenti coprono prima i mesi più vecchi. I mesi pagati solo in parte restano arancioni.</p>
          </div>
        </div>
        {personalUser && (
          <div className="mobile-commission-summary" aria-label="Riepilogo provvigioni personale">
            <div>
              <span>Maturato</span>
              <strong>{formatEuro(totalMatured)}</strong>
            </div>
            <div>
              <span>Pagato</span>
              <strong>{formatEuro(totalPaid)}</strong>
            </div>
            <div>
              <span>Da ricevere</span>
              <strong>{formatEuro(totalDue)}</strong>
            </div>
            <div className="forecast-summary-card">
              <span>Forecast</span>
              <strong>{formatEuro(totalProjected)}</strong>
            </div>
          </div>
        )}
        {personalUser && (
          <div className="mobile-commission-scroll-guide">
            <span>Scorri per vedere tutti i mesi</span>
          </div>
        )}
        <div className="table-wrap sticky-commission-wrap" ref={commissionTableWrapRef}>
          <table className="commission-monthly-table">
            <thead>
              <tr>
                <th>Fonte</th>
                <th>Totali</th>
                <th>Pagate</th>
                <th>Da pagare</th>
                {monthlyColumns.map((monthKey) => (
                  <th data-month-key={monthKey} key={monthKey}>{formatShortMonthKey(monthKey)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {monthlyRows.map((row) => (
                <tr key={row.source.id}>
                  <td>{row.source.name}</td>
                  <td className="summary-col">{formatEuro(row.total)}</td>
                  <td className="summary-col">{formatEuro(row.paid)}</td>
                  <td className="summary-col">
                    <strong>{formatEuro(row.due)}</strong>
                  </td>
                  {monthlyColumns.map((monthKey) => {
                    const cell = row.monthly[monthKey] ?? { actual: 0, projected: 0 };
                    const amount = cell.actual + cell.projected;
                    const isProjected = cell.projected > 0 && cell.actual === 0;
                    const payment = row.paymentMonths.get(monthKey);

                    return (
                      <td
                        key={monthKey}
                        className={amount === 0 ? "muted-cell" : isProjected ? "projected-cell" : payment ? payment.due === 0 ? "commission-paid-cell" : "commission-due-cell" : undefined}
                        title={isProjected ? "Simulazione provvigione futura" : payment ? payment.due === 0 ? "Mese saldato" : `Da saldare: ${formatEuro(payment.due)}${payment.paid > 0 ? ` · Già coperto: ${formatEuro(payment.paid)}` : ""}` : undefined}
                      >
                        {amount === 0 ? "-" : formatEuro(amount)}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {monthlyRows.length === 0 && (
                <tr>
                  <td className="empty-state" colSpan={4 + monthlyColumns.length}>
                    Nessuna provvigione maturata da mostrare.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <section className="table-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Storico</p>
            <h2>Provvigioni generate</h2>
            <p className="muted-text">Apri elenco solo quando ti serve consultare il dettaglio riga per riga.</p>
          </div>
          <div className="section-actions">
            <label className="table-filter-control">
              Mese
              <select value={commissionMonthFilter} onChange={(event) => setCommissionMonthFilter(event.target.value)}>
                <option value="tutti">Tutti i mesi</option>
                {commissionMonthOptions.map((monthKey) => (
                  <option key={monthKey} value={monthKey}>
                    {formatMonthKey(monthKey)}
                  </option>
                ))}
              </select>
            </label>
            {!personalUser && (
              <label className="table-filter-control">
                Fonte
                <select value={commissionSourceFilter} onChange={(event) => setCommissionSourceFilter(event.target.value)}>
                  <option value="tutte">Tutte le fonti</option>
                  {sources.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className="secondary-button" type="button" onClick={() => setShowCommissionList((value) => !value)}>
              {showCommissionList ? "Nascondi elenco" : "Mostra elenco"}
            </button>
          </div>
        </div>
        {showCommissionList && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Mese</th>
                  <th>Fonte</th>
                  <th>Cliente</th>
                  <th>POD/PDR</th>
                  <th>Importo</th>
                </tr>
              </thead>
              <tbody>
                {filteredCommissionEntries.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.dueMonth}</td>
                    <td>{store.sources.find((source) => source.id === entry.sourceId)?.name ?? "-"}</td>
                    <td>{[entry.customerName, entry.customerSurname].filter(Boolean).join(" ") || "-"}</td>
                    <td>{entry.pod ?? "-"}</td>
                    <td>{formatEuro(entry.amount)}</td>
                  </tr>
                ))}
                {filteredCommissionEntries.length === 0 && (
                  <tr>
                    <td className="empty-state" colSpan={5}>Nessuna provvigione generata per questo mese.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function RulesView({ store, user, mutateStore }: ViewProps) {
  if (user.role !== "admin") {
    return <LockedPanel />;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = formData(event);
    await mutateStore((draft) => {
      addCommissionRuleToStore(draft, {
        name: textValue(data, "name"),
        sourceKind: textValue(data, "sourceKind") as CommissionRule["sourceKind"],
        customerType: textValue(data, "customerType") as CommissionRule["customerType"],
        offerName: textValue(data, "offerName"),
        calculationType: textValue(data, "calculationType") as CommissionRule["calculationType"],
        amount: numberValue(data, "amount"),
        percentage: numberValue(data, "percentage") || undefined,
        maxAmount: numberValue(data, "maxAmount") || undefined,
        notes: textValue(data, "notes") || undefined,
        effectiveFrom: textValue(data, "effectiveFrom"),
        createdBy: user.id
      });
    }, "Regola provvigionale salvata.");
  }

  return (
    <>
      <section className="panel narrow-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Regole</p>
            <h2>Sistema provvigionale</h2>
          </div>
          <SlidersHorizontal size={24} />
        </div>
        <form className="form-grid compact" onSubmit={(event) => void submit(event)}>
          <label>
            Nome
            <input name="name" required />
          </label>
          <label>
            Offerta
            <input name="offerName" required />
          </label>
          <label>
            Fonte
            <select name="sourceKind" defaultValue="tutte">
              <option value="tutte">Tutte</option>
              <option value="collaboratore">Collaboratore</option>
              <option value="frontline">Frontline</option>
              <option value="sede">Sede</option>
            </select>
          </label>
          <label>
            Cliente
            <select name="customerType" defaultValue="tutti">
              <option value="tutti">Tutti</option>
              <option value="RES">Residenziale</option>
              <option value="BUS">Business</option>
            </select>
          </label>
          <label>
            Calcolo
            <select name="calculationType" defaultValue="fixed_amount">
              <option value="fixed_amount">Gettone</option>
              <option value="margin_percentage">Percentuale margine</option>
            </select>
          </label>
          <label>
            Importo
            <input name="amount" inputMode="decimal" defaultValue="0" />
          </label>
          <label>
            Percentuale
            <input name="percentage" inputMode="decimal" />
          </label>
          <label>
            Valida da
            <input name="effectiveFrom" type="date" defaultValue={today()} required />
          </label>
          <label className="wide-field">
            Note
            <textarea name="notes" />
          </label>
          <button className="primary-button wide-field" type="submit">
            Salva regola
          </button>
        </form>
      </section>
      <section className="table-section">
        <div className="section-heading">
          <h2>Regole attive</h2>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nome</th>
                <th>Fonte</th>
                <th>Cliente</th>
                <th>Offerta</th>
                <th>Calcolo</th>
                <th>Valida da</th>
              </tr>
            </thead>
            <tbody>
              {store.commissionRules.map((rule) => (
                <tr key={rule.id}>
                  <td>{rule.name}</td>
                  <td>{rule.sourceKind}</td>
                  <td>{rule.customerType}</td>
                  <td>{rule.offerName}</td>
                  <td>
                    {rule.calculationType === "fixed_amount"
                      ? formatEuro(rule.amount)
                      : `${formatNumber(rule.percentage ?? 0)}%`}
                  </td>
                  <td>{formatDate(rule.effectiveFrom)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function savedQuoteInput(quote: EnergyQuote) {
  const input = quote.inputSnapshot as Partial<EnergyQuoteInput>;
  return defaultEnergyQuoteInput({
    ...input,
    selectedOfferCode: quote.selectedOfferCode,
    cteZone: input.cteZone || savedQuoteCteZone(quote)
  });
}

function SavedQuotesView({ store, user, mutateStore, kanban = false }: ViewProps & { kanban?: boolean }) {
  const [search, setSearch] = useState("");
  const [commodity, setCommodity] = useState("tutti");
  const [selected, setSelected] = useState<EnergyQuote>();
  const detailDialog = useRef<HTMLDialogElement>(null);
  const detailTitleId = useId();
  const [reopened, setReopened] = useState<EnergyQuote>();
  const [preparingId, setPreparingId] = useState<string>();
  const [editingRequest, setEditingRequest] = useState(false);
  useEffect(() => {
    const dialog = detailDialog.current;
    if (selected && dialog && !dialog.open) dialog.showModal();
  }, [selected]);

  const preparing = store.pendingEnergyQuotes.find((quote) => quote.id === preparingId);
  const preparedQuote = preparing?.completedQuoteId ? store.energyQuotes.find((quote) => quote.id === preparing.completedQuoteId) : undefined;
  const reopenedPending = reopened && store.pendingEnergyQuotes.find((quote) => quote.id === reopened.pendingQuoteId || quote.completedQuoteId === reopened.id);
  const quotes = store.energyQuotes.filter((quote) => (!isPersonalUser(user) || quote.createdBy === user.id)
    && (commodity === "tutti" || quote.commodity === commodity)
    && `${savedQuoteName(quote)} ${quote.customerFirstName} ${quote.customerLastName} ${quote.customerPhone ?? ""} ${quote.selectedOfferName} ${quote.sourceName ?? ""}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.quoteDate.localeCompare(a.quoteDate) || b.createdAt.localeCompare(a.createdAt));
  if (reopened) return <><section className="panel print-hidden"><button className="secondary-button" onClick={() => setReopened(undefined)}>Torna all’archivio</button><p>{reopened.inputSnapshot.calculationModel === "fixed_excel" ? "Nuovo preventivo dai dati salvati con il modello Fisso." : "Nuovo preventivo dai dati salvati: il confronto usa le offerte attive e le variabili attuali."}</p></section><PreventivatoreView key={reopened.id} store={store} user={user} mutateStore={mutateStore} initialInput={savedQuoteInput(reopened)} revisionOf={reopenedPending?.id} /></>;
  if (preparing) return <>
    <section className={kanban ? "panel quote-board-editor-bar print-hidden" : "panel print-hidden"}>
      <button className="secondary-button" type="button" onClick={() => setPreparingId(undefined)}>{kanban ? "Torna al Kanban" : "Torna ai preventivi"}</button>
      {kanban ? <button className="secondary-button" type="button" aria-expanded={editingRequest} onClick={() => setEditingRequest((open) => !open)}>Dati pratica</button> : <>
        <h2>{`${preparing.firstName} ${preparing.lastName}`.trim() || "Cliente senza nome"}</h2>
        {preparing.notes && <p className="pending-quote-note-cell">{preparing.notes}</p>}
        <QuoteBillAttachments quote={preparing} />
      </>}
    </section>
    {kanban && editingRequest && <PendingQuotesPanel store={store} user={user} mutateStore={mutateStore} onPrepare={prepare}
      requestToEdit={preparing} onCloseRequest={() => setEditingRequest(false)} />}
    <PreventivatoreView key={preparing.id} store={store} user={user} mutateStore={mutateStore}
      pendingQuoteId={preparing.id}
      initialInput={kanban && preparedQuote
        ? {
          ...savedQuoteInput(preparedQuote),
          firstName: preparedQuote.customerFirstName, lastName: preparedQuote.customerLastName, phone: preparedQuote.customerPhone,
          commodity: preparedQuote.commodity, customerType: preparedQuote.customerType, sourceId: preparedQuote.sourceId
        }
        : { ...(preparedQuote ? savedQuoteInput(preparedQuote) : createDefaultQuoteInput(false)), firstName: preparing.firstName, lastName: preparing.lastName,
          phone: preparing.phone, commodity: preparing.commodity, customerType: preparing.customerType, sourceId: preparing.sourceId }} />
  </>;
  function prepare(quote: PendingEnergyQuote) {
    setEditingRequest(false);
    setPreparingId(quote.id);
    window.scrollTo({ top: 0 });
  }
  if (kanban) return <PendingQuotesPanel store={store} user={user} mutateStore={mutateStore} onPrepare={prepare} kanban />;
  const archiveAgencyEstimate = selected && user.role === "admin" ? estimateAgencyQuoteCommission(
    store.managedOffers.find(offer => offer.code === selected.selectedOfferCode) ?? {
      code: selected.selectedOfferCode, commodity: selected.commodity,
      customerType: selected.customerType, offerEasy: selected.selectedOfferName,
    }, selected.annualConsumption, store.agencyCommissionTariffs,
  ) : undefined;
  const archivedCte = selected && resolveQuoteCte(selected);
  const detail = selected && <>
    <p>Data: {formatDate(selected.quoteDate)}</p>
    <div className="operations-detail"><p>Telefono: <strong>{selected.customerPhone || "—"}</strong></p><p>Fonte: <strong>{selected.sourceName || "—"}</strong></p>
      <p>Fornitura: <strong>{commodityLabels[selected.commodity]} · {selected.customerType}</strong></p><p>Offerta: <strong>{selected.selectedOfferName}</strong></p>
      <p>Consumo periodo: <strong>{selected.inputSnapshot.calculationModel === "fixed_excel" && selected.commodity === "gas" ? "Non disponibile" : `${selected.totalConsumption} ${selected.commodity === "luce" ? "kWh" : "Smc"}`}</strong></p><p>Consumo annuo: <strong>{selected.annualConsumption} {selected.commodity === "luce" ? "kWh" : "Smc"}</strong></p>
      <p>Spesa attuale: <strong>{selected.calculationSnapshot?.selectedOffer?.quotaConsumiKnown === false && selected.totalConsumption === 0 ? "Non disponibile" : formatEuro(selected.currentSpend)}</strong></p><p>Quota consumi proposta: <strong>{selected.calculationSnapshot?.selectedOffer?.quotaConsumiKnown === false ? "Da verificare" : formatEuro(selected.quotaConsumi)}</strong></p>
      <p>Risparmio annuo: <strong>{formatEuro(selected.annualSaving)}</strong></p>
      {archiveAgencyEstimate ? <div className="print-hidden">
        <p>Stima provvigione 1° anno <strong>{formatEuro(archiveAgencyEstimate.firstYear)}</strong></p>
        <p>Stima provvigione 2° anno <strong>{formatEuro(archiveAgencyEstimate.secondYear)}</strong></p>
      </div> : !isPersonalUser(user) && <p>Provvigione agenzia: <strong>{selected.calculationSnapshot?.selectedOffer?.commissionKnown === false ? "Da confermare" : formatEuro(selected.agencyCommission)}</strong></p>}
      {selected.calculationSnapshot?.selectedOffer && <><p>PCV proposta: <strong>{formatEuro(selected.calculationSnapshot.selectedOffer.pcv)}/mese</strong></p><p>{quotePriceTitle(selected.calculationSnapshot.selectedOffer)}: <strong>{quotePriceText(selected.calculationSnapshot.selectedOffer, selected.commodity)}</strong></p></>}
    </div>
    {!selected.calculationSnapshot && <p className="muted-text">Preventivo storico: sono disponibili i valori salvati, senza il dettaglio completo della tariffa.</p>}
  </>;
  return <>
    {user.role !== "operativo" && <PendingQuotesPanel store={store} user={user} mutateStore={mutateStore} onPrepare={prepare} />}
    <section className="table-section operations-table print-hidden"><h2>Preventivi salvati ({quotes.length})</h2>
      <div className="operations-filters"><label>Cerca preventivo, cliente, telefono, fonte o offerta<input value={search} onChange={(event) => setSearch(event.target.value)} /></label><label>Fornitura<select value={commodity} onChange={(event) => setCommodity(event.target.value)}><option value="tutti">Tutte</option><option value="luce">Luce</option><option value="gas">Gas</option></select></label></div>
      <div className="table-wrap"><table><thead><tr><th>Data</th><th>Cliente</th><th>Telefono</th><th>Fonte</th><th>Fornitura</th><th>Offerta</th><th>Risparmio annuo</th><th>Azioni</th></tr></thead><tbody>
        {quotes.map((quote) => <tr key={quote.id}><td>{formatDate(quote.quoteDate)}</td><td>{quote.customerFirstName} {quote.customerLastName}<small>{savedQuoteName(quote)}</small></td><td>{quote.customerPhone || "—"}</td><td>{quote.sourceName || "—"}</td><td>{commodityLabels[quote.commodity]}</td><td>{quote.selectedOfferName}</td><td>{formatEuro(quote.annualSaving)}</td><td><button type="button" className="secondary-button" aria-haspopup="dialog" onClick={() => setSelected(quote)}>Visualizza</button></td></tr>)}
        {!quotes.length && <tr><td colSpan={8} className="empty-state">Nessun preventivo trovato.</td></tr>}
      </tbody></table></div>
    </section>
    {selected && <>
      <dialog ref={detailDialog} className="panel saved-quote-dialog print-hidden" aria-labelledby={detailTitleId}
        onClose={() => setSelected(undefined)}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}>
        <div className="panel-heading saved-quote-dialog-heading">
          <h2 id={detailTitleId}>{savedQuoteName(selected)}</h2>
          <button type="button" className="secondary-button" onClick={() => detailDialog.current?.close()}>Chiudi dettaglio</button>
        </div>
        {detail}
        {archivedCte && hasQuoteCte(archivedCte) && <section className="print-hidden" aria-label="Documenti del preventivo">
          <h3>Documenti del preventivo</h3>
          <CteDocumentButton className="secondary-button" provider={archivedCte.provider} file={archivedCte.file} label="Scarica CTE del preventivo" />
        </section>}
        <div className="operations-actions">
          <button type="button" className="print-button" onClick={() => printEnergyQuote(savedQuoteName(selected))}>Stampa / salva PDF</button>
          {user.role === "admin" && <a className="secondary-button" href={`/agency-commissions/?quote=${encodeURIComponent(selected.id)}`}>Apri pratica provvigionale</a>}
          <button type="button" className="secondary-button" onClick={() => {
            detailDialog.current?.close();
            setSelected(undefined);
            setReopened(selected);
          }}>Crea nuovo da questi dati</button>
        </div>
      </dialog>
      {selected.calculationSnapshot ? (
        <QuotePrintPage calculation={selected.calculationSnapshot} input={defaultEnergyQuoteInput(selected.inputSnapshot as Partial<EnergyQuoteInput>)} selectedOffer={selected.calculationSnapshot.selectedOffer} />
      ) : (
        <section className="panel quote-archive-print">
          <h2>{savedQuoteName(selected)}</h2>
          {detail}
        </section>
      )}
    </>}
  </>;
}

function quoteCustomerIdentity(input: Pick<EnergyQuoteInput, "firstName" | "lastName" | "commodity" | "customerType" | "sourceId">) {
  const name = `${input.firstName} ${input.lastName}`.trim().replace(/\s+/g, " ").toLocaleLowerCase("it");
  return JSON.stringify([name, input.commodity, input.customerType, input.sourceId]);
}

type QuoteSave = { quote: EnergyQuoteDraft; snapshot: string; identity: string; linkedId?: string; printButton?: HTMLButtonElement };
type QuoteSavePrompt = QuoteSave & { matches: EnergyQuote[] };

function PreventivatoreView({ store, user, mutateStore, initialInput, pendingQuoteId, revisionOf }: ViewProps & { initialInput?: EnergyQuoteInput; pendingQuoteId?: string; revisionOf?: string }) {
  const [automatic, setAutomatic] = useState(!initialInput);
  const [reading, setReading] = useState(false);
  const [imported, setImported] = useState<{
    bill: ParsedBill; profileConfirmed: boolean;
    previous: EnergyQuoteInput; numbers: Partial<Record<QuoteNumberField, string>>;
  }>();
  const [saving, setSaving] = useState(false);
  const [savePrompt, setSavePrompt] = useState<QuoteSavePrompt>();
  const saveDialog = useRef<HTMLDialogElement>(null);
  const saveDialogTitleId = useId();
  const lastSavedQuote = useRef<{ snapshot: string; identity: string; pendingId: string }>(undefined);
  const originalRevision = useRef(revisionOf);
  useEffect(() => {
    if (savePrompt && !saveDialog.current?.open) saveDialog.current?.showModal();
  }, [savePrompt]);
  const [quoteInput, setQuoteInput] = useState<EnergyQuoteInput>(() => ({
    ...(initialInput ?? createDefaultQuoteInput()),
    sourceId: isPersonalUser(user) ? user.sourceId : initialInput?.sourceId
  }));
  const catalogModelRef = useRef<{ input: EnergyQuoteInput; numbers: Partial<Record<QuoteNumberField, string>> }>(undefined);
  const fixedModelRef = useRef<{ input: EnergyQuoteInput; numbers: Partial<Record<QuoteNumberField, string>> }>(undefined);
  const [quoteNumberInputs, setQuoteNumberInputs] = useState<Partial<Record<QuoteNumberField, string>>>(() => initialInput?.lightBandsComplete
    ? Object.fromEntries((["f1Month1", "f2Month1", "f3Month1", "f1Month2", "f2Month2", "f3Month2"] as const).map(key => [key, String(initialInput[key]).replace(".", ",")]))
    : {});
  const bandsComplete = (quoteInput.secondMonthKey
    ? ["f1Month1", "f2Month1", "f3Month1", "f1Month2", "f2Month2", "f3Month2"]
    : ["f1Month1", "f2Month1", "f3Month1"]).every(key => {
      const field = key as QuoteNumberField;
      const raw = quoteNumberInputs[field] ?? formatInputNumber(quoteInput[field] ?? 0);
      const normalized = raw.trim().replace(/\./g, "").replace(",", ".");
      return /^\d+(?:\.\d+)?$/.test(normalized) && Number.isFinite(Number(normalized));
    });
  const calculation = useMemo(
    () => calculateEnergyQuote({ ...quoteInput, lightBandsComplete: bandsComplete }, store.marketVariables, store.managedOffers),
    [quoteInput, bandsComplete, store.marketVariables, store.managedOffers]
  );
  const isFixedExcel = quoteInput.calculationModel === "fixed_excel";
  const isFixedCatalog = quoteInput.calculationModel === "catalog_fixed";
  const currentFixedBands = !isFixedExcel && quoteInput.commodity === "luce" && quoteInput.currentLightPricing === "fixed_bands";
  const offerChoices = calculation.offers.filter((offer) => offer.customerType === quoteInput.customerType);
  const comparisonOffers = [...offerChoices].sort((a, b) => Number(a.available === false) - Number(b.available === false) || b.annualSaving - a.annualSaving);
  const selectedOffer = calculation.selectedOffer;
  const selectedCatalogOffer = store.managedOffers.find(offer => offer.code === selectedOffer?.code);
  const cteZones = cteZonesForOffer(selectedOffer?.code);
  const cteZoneReady = !cteZones.length || cteZones.some(({ code }) => code === quoteInput.cteZone);
  const selectedMetTerms = selectedCatalogOffer?.met;
  const alperiaIndexedPower = Boolean(selectedCatalogOffer?.alperia?.indexedFallbackSpreads);
  const dynamicMonthOptions = previousQuoteMonthOptions(quoteInput.quoteDate);
  const profileConfirmed = imported?.profileConfirmed ?? true;
  const missing = imported && !isFixedExcel
    ? missingBillFields(quoteInput, profileConfirmed, quoteNumberValue("currentPcv"), bandsComplete) : [];
  const canCompareBill = imported && profileConfirmed && imported.bill.billed !== 0;
  const canRank = automatic && canCompareBill && !isFixedExcel && !missing.length;
  const ranking = useMemo(() => canRank
    ? rankBillOffers({ ...quoteInput, lightBandsComplete: bandsComplete }, store) : undefined,
    [canRank, quoteInput, bandsComplete, store]);
  const hasRequiredQuoteData =
    !missing.length &&
    calculation.source.currentAveragePrice > 0 &&
    (quoteInput.currentPcv > 0 || ((isFixedCatalog || currentFixedBands) && quoteInput.currentPcv === 0)) &&
    calculation.source.totalConsumption > 0 &&
    (quoteInput.commodity === "luce" || quoteInput.gasAnnualConsumption > 0);
  const quoteReady = Boolean(selectedOffer) && calculation.ready && (isFixedExcel || hasRequiredQuoteData);
  const agencyEstimate = user.role === "admin" && quoteReady && selectedCatalogOffer
    ? estimateAgencyQuoteCommission(selectedCatalogOffer, calculation.source.annualConsumption, store.agencyCommissionTariffs)
    : undefined;
  const selectedAnnualSaving = quoteReady && selectedOffer ? selectedOffer.annualSaving : undefined;
  const periodComparison = quotePeriodComparison(calculation, quoteInput);
  const periodSaving = quoteReady ? periodComparison.saving : undefined;
  const hasAnnualExtraCost = selectedAnnualSaving !== undefined && selectedAnnualSaving < 0;
  const hasPeriodExtraCost = periodSaving !== undefined && periodSaving < 0;

  function applyBill(bill: ParsedBill) {
    const { input, numbers } = importBill(bill, quoteInput, dynamicMonthOptions);
    const complete = !missingBillFields(input, Boolean(bill.customerType), bill.pcv === undefined ? "" : String(bill.pcv).replace(".", ","), Boolean(input.lightBandsComplete)).length;
    const best = complete ? rankBillOffers(input, store).offers[0] : undefined;
    setImported({ bill, profileConfirmed: Boolean(bill.customerType), previous: imported?.previous ?? quoteInput, numbers: imported?.numbers ?? quoteNumberInputs });
    setQuoteInput(best ? chooseBillOffer(input, best) : input);
    setQuoteNumberInputs(numbers);
  }

  function confirmProfile(customerType: QuoteCustomerType) {
    if (!imported) return;
    const input = { ...quoteInput, customerType, lightBandsComplete: bandsComplete };
    const best = missingBillFields(input, true, quoteNumberValue("currentPcv"), bandsComplete).length ? undefined : rankBillOffers(input, store).offers[0];
    setQuoteInput(best ? chooseBillOffer(input, best) : input);
    setImported({ ...imported, profileConfirmed: true });
  }

  function updateQuote<K extends keyof EnergyQuoteInput>(key: K, value: EnergyQuoteInput[K]) {
    if (key === "commodity" && imported && value !== quoteInput.commodity) {
      // Cambiando fornitura in manuale, non riutilizzare i kWh come Smc o viceversa.
      setImported(undefined);
      setQuoteNumberInputs({});
      setQuoteInput(defaultEnergyQuoteInput({
        commodity: value as QuoteCommodity, customerType: quoteInput.customerType, calculationModel: quoteInput.calculationModel,
        firstName: quoteInput.firstName, lastName: quoteInput.lastName, phone: quoteInput.phone,
        quoteDate: quoteInput.quoteDate, sourceId: quoteInput.sourceId, monthKey: dynamicMonthOptions[0]
      }));
      return;
    }
    if (key === "customerType" && !profileConfirmed) setImported(current => current && ({ ...current, profileConfirmed: true }));
    setQuoteInput((current) => {
      const chosen = key === "selectedOfferCode" ? store.managedOffers.find(offer => offer.code === value) : undefined;
      return { ...current, [key]: value, ...(chosen?.requiresBands ? { lightConsumptionMode: "fasce" as const } : {}) };
    });
  }

  function quoteNumberValue(key: QuoteNumberField) {
    if (key.startsWith("currentFixed") || key === "currentOtherVariablePrice") {
      return quoteNumberInputs[key] ?? (quoteInput[key] === undefined ? "" : String(quoteInput[key]).replace(".", ","));
    }
    return quoteNumberInputs[key] ?? formatInputNumber(quoteInput[key] ?? 0);
  }

  function updateQuoteNumber(key: QuoteNumberField, value: string) {
    setQuoteNumberInputs((current) => ({ ...current, [key]: value }));
    updateQuote(key, key.startsWith("currentFixed") || key === "currentOtherVariablePrice" ? parseQuoteUnitPrice(value)
      : key.startsWith("excel") && !value.trim() ? undefined : parseEuro(value));
  }

  function updateCurrentLightPricing(mode: "average" | "fixed_bands") {
    if (currentFixedBands && mode === "average" && quoteInput.lightConsumptionMode === "totale") {
      const first = quoteInput.f1Month1 + quoteInput.f2Month1 + quoteInput.f3Month1;
      const second = quoteInput.f1Month2 + quoteInput.f2Month2 + quoteInput.f3Month2;
      setQuoteInput(current => ({ ...current, currentLightPricing: mode, consumptionMonth1: first, consumptionMonth2: second }));
      setQuoteNumberInputs(current => ({ ...current, consumptionMonth1: String(first).replace(".", ","), consumptionMonth2: String(second).replace(".", ",") }));
    } else {
      updateQuote("currentLightPricing", mode);
    }
  }

  function selectCalculationModel(model: "catalog" | "catalog_fixed" | "fixed_excel") {
    if ((quoteInput.calculationModel ?? "catalog") === model) return;
    if (!isFixedExcel && model !== "fixed_excel") {
      setQuoteInput(current => ({ ...current, calculationModel: model, selectedOfferCode: undefined }));
      return;
    }
    const snapshot = { input: quoteInput, numbers: quoteNumberInputs };
    if (isFixedExcel) fixedModelRef.current = snapshot;
    else catalogModelRef.current = snapshot;
    const target = model === "fixed_excel" ? fixedModelRef.current : catalogModelRef.current;
    setQuoteInput({ ...(target?.input ?? quoteInput), calculationModel: model,
      ...(target ? {} : { selectedOfferCode: undefined, ...(model === "fixed_excel" ? {
        lightConsumptionMode: "fasce" as const,
        gasAnnualConsumption: quoteNumberInputs.gasAnnualConsumption?.trim() ? quoteInput.gasAnnualConsumption : 0
      } : {}) }),
      firstName: quoteInput.firstName, lastName: quoteInput.lastName, phone: quoteInput.phone, sourceId: quoteInput.sourceId });
    setQuoteNumberInputs(target?.numbers ?? quoteNumberInputs);
  }

  function updateSecondMonthKey(value: string) {
    setQuoteInput((current) => ({
      ...current,
      secondMonthKey: value,
      ...(value
        ? {}
        : {
            consumptionMonth2: 0,
            f1Month2: 0,
            f2Month2: 0,
            f3Month2: 0
          })
    }));

    if (!value) {
      setQuoteNumberInputs((current) => {
        const rest = { ...current };
        delete rest.consumptionMonth2;
        delete rest.f1Month2;
        delete rest.f2Month2;
        delete rest.f3Month2;
        return rest;
      });
    }
  }

  function resultValue(value: string) {
    return quoteReady ? value : "-";
  }

  async function persistQuote(plan: QuoteSave, replacement?: EnergyQuote) {
    let linkedId = plan.linkedId;
    setSaving(true);
    try {
      const saved = await mutateStore((draft) => {
        if (replacement) {
          linkedId = replaceSavedQuoteInBoard(draft, user, plan.quote, replacement, pendingQuoteId);
        } else {
          const archived = addEnergyQuoteToStore(draft, plan.quote);
          linkedId = recordSavedQuoteInBoard(draft, user, archived, linkedId);
        }
      }, [
        replacement ? "Preventivo sostituito." : "Preventivo salvato.",
        plan.quote.cteAttachment ? "" : "CTE da verificare."
      ].filter(Boolean).join(" "));
      if (!saved) return;
      if (linkedId) lastSavedQuote.current = { snapshot: plan.snapshot, identity: plan.identity, pendingId: linkedId };
    } finally {
      setSaving(false);
    }
    if (plan.printButton?.isConnected) {
      printEnergyQuote(energyQuoteName(plan.quote.commodity, plan.quote.customerFirstName, plan.quote.customerLastName));
    }
  }

  async function saveQuote(printButton?: HTMLButtonElement) {
    if (!selectedOffer || !quoteReady || !cteZoneReady || saving || savePrompt) {
      return;
    }

    const sourceId = isPersonalUser(user) ? user.sourceId : quoteInput.sourceId;
    const quote: EnergyQuoteDraft = {
      calculationSnapshot: calculation,
      quoteDate: quoteInput.quoteDate,
      sourceId,
      sourceName: store.sources.find((source) => source.id === sourceId)?.name,
      customerFirstName: quoteInput.firstName,
      customerLastName: quoteInput.lastName,
      customerPhone: quoteInput.phone,
      commodity: quoteInput.commodity,
      customerType: quoteInput.customerType,
      selectedOfferCode: selectedOffer.code,
      selectedOfferName: selectedOffer.offerName,
      currentAveragePrice: calculation.source.currentAveragePrice,
      currentSpread: calculation.source.currentSpread,
      currentPcv: calculation.source.currentPcv,
      currentSpend: calculation.source.currentSpend,
      totalConsumption: calculation.source.totalConsumption,
      annualConsumption: calculation.source.annualConsumption,
      quotaConsumi: selectedOffer.quotaConsumi,
      annualDifference: selectedOffer.annualDifference,
      annualSaving: selectedOffer.annualSaving,
      agencyCommission: selectedOffer.agencyCommission,
      inputSnapshot: {
        ...quoteInput,
        lightBandsComplete: bandsComplete,
        sourceId
      },
      createdBy: user.id
    };
    const attachment = findQuoteCte(quote, selectedCatalogOffer);
    if (attachment) quote.cteAttachment = attachment;
    const snapshot = JSON.stringify(quote);
    if (printButton?.isConnected && lastSavedQuote.current?.snapshot === snapshot) {
      printEnergyQuote(energyQuoteName(quote.commodity, quote.customerFirstName, quote.customerLastName));
      return;
    }
    const identity = quoteCustomerIdentity({ ...quoteInput, sourceId });
    const initialIdentity = initialInput && quoteCustomerIdentity({ ...initialInput, sourceId: isPersonalUser(user) ? user.sourceId : initialInput.sourceId });
    const linkedId = pendingQuoteId
      ?? (lastSavedQuote.current?.identity === identity ? lastSavedQuote.current.pendingId : undefined)
      ?? (initialIdentity === identity ? originalRevision.current : undefined);
    const plan = { quote, snapshot, identity, linkedId, printButton };
    const matches = matchingSavedQuotes(store, user, quote);
    if (matches.length) {
      setSavePrompt({ ...plan, matches });
      return;
    }
    await persistQuote(plan);
  }

  function resolveSavePrompt(plan: QuoteSavePrompt, replacement?: EnergyQuote) {
    saveDialog.current?.close();
    setSavePrompt(undefined);
    void persistQuote(plan, replacement);
  }

  function clearQuote() {
    setImported(undefined);
    const request = pendingQuoteId ? initialInput : undefined;
    setQuoteInput({
      ...createDefaultQuoteInput(false),
      ...(request && {
        firstName: request.firstName,
        lastName: request.lastName,
        phone: request.phone,
        commodity: request.commodity,
        customerType: request.customerType
      }),
      sourceId: isPersonalUser(user) ? user.sourceId : request?.sourceId
    });
    setQuoteNumberInputs({});
    catalogModelRef.current = undefined;
    fixedModelRef.current = undefined;
    lastSavedQuote.current = undefined;
    originalRevision.current = undefined;
  }

  return (
    <>
      {savePrompt && <dialog ref={saveDialog} className="panel saved-quote-dialog quote-save-dialog print-hidden" aria-labelledby={saveDialogTitleId}
        onClose={() => setSavePrompt(undefined)} onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}>
        <h2 id={saveDialogTitleId}>Sostituire il preventivo?</h2>
        <p>Hai già un preventivo per <strong>{savePrompt.quote.customerFirstName} {savePrompt.quote.customerLastName}</strong> · {commodityLabels[savePrompt.quote.commodity]} · {savePrompt.quote.customerType === "RES" ? "Residenziale" : "Business"}.</p>
        <form onSubmit={(event) => {
          event.preventDefault();
          const id = new FormData(event.currentTarget).get("existingQuote");
          const match = savePrompt.matches.find((quote) => quote.id === id);
          if (match) resolveSavePrompt(savePrompt, match);
        }}>
          <label>Preventivo da sostituire
            <select name="existingQuote" defaultValue={store.pendingEnergyQuotes.find((quote) => quote.id === savePrompt.linkedId && savePrompt.matches.some((match) => match.id === quote.completedQuoteId))?.completedQuoteId ?? savePrompt.matches[0].id}>
              {savePrompt.matches.map((quote) => <option value={quote.id} key={quote.id}>
                {quote.selectedOfferName} · {formatDateTime(quote.updatedAt ?? quote.createdAt)}{quote.sourceName ? ` · ${quote.sourceName}` : ""}
              </option>)}
            </select>
          </label>
          <div className="operations-actions">
            <button type="button" className="secondary-button" onClick={() => saveDialog.current?.close()}>Annulla</button>
            <button type="button" className="secondary-button" onClick={() => resolveSavePrompt(savePrompt)}>Salva come nuovo</button>
            <button type="submit" className="primary-button">Sostituisci preventivo</button>
          </div>
        </form>
      </dialog>}
      {saving && <p className="muted-text print-hidden" role="status">Salvataggio preventivo…</p>}
      {!isFixedExcel && <div inert={saving}>
        <QuoteBillMode automatic={automatic} onMode={setAutomatic} busy={reading} onBusy={setReading}
          attachments={pendingQuoteId ? store.pendingEnergyQuotes.find(q => q.id === pendingQuoteId)?.attachments : undefined}
          bill={imported?.bill} input={quoteInput} profileConfirmed={profileConfirmed} onProfile={confirmProfile}
          missing={missing} ranking={ranking} selected={selectedOffer?.code}
          onSelect={offer => setQuoteInput(chooseBillOffer(quoteInput, offer))}
          onImport={applyBill} onUndo={() => {
            if (!imported) return;
            setQuoteInput(imported.previous);
            setQuoteNumberInputs(imported.numbers);
            setImported(undefined);
          }}/>
      </div>}
      {(isFixedExcel || !automatic || canCompareBill) && <>
      <section className="quote-workbench" inert={saving || reading} aria-label="Confronto offerte">
        <div className="quote-command-bar print-hidden" role="group" aria-label="Opzioni preventivo">
          <div className="quote-segment-group" role="group" aria-label="Tipologia fornitura">
            <button
              type="button"
              aria-pressed={quoteInput.commodity === "luce"}
              disabled={automatic && Boolean(imported) && quoteInput.commodity !== "luce"}
              onClick={() => updateQuote("commodity", "luce")}
            >
              <Zap size={16} aria-hidden="true" />
              Luce
            </button>
            <button
              className="gas"
              type="button"
              aria-pressed={quoteInput.commodity === "gas"}
              disabled={automatic && Boolean(imported) && quoteInput.commodity !== "gas"}
              onClick={() => updateQuote("commodity", "gas")}
            >
              <Flame size={16} aria-hidden="true" />
              Gas
            </button>
          </div>

          <div className="quote-segment-group" role="group" aria-label="Tipo cliente">
            <button
              type="button"
              aria-pressed={profileConfirmed && quoteInput.customerType === "RES"}
              onClick={() => updateQuote("customerType", "RES")}
            >
              <Home size={16} aria-hidden="true" /> Residenziale
            </button>
            <button
              type="button"
              aria-pressed={profileConfirmed && quoteInput.customerType === "BUS"}
              onClick={() => updateQuote("customerType", "BUS")}
            >
              <BriefcaseBusiness size={16} aria-hidden="true" /> Business
            </button>
          </div>

          <div className="quote-segment-group quote-price-mode" role="group" aria-label="Tipo di prezzo dell’offerta">
            <button type="button" aria-pressed={isFixedCatalog} onClick={() => selectCalculationModel("catalog_fixed")}>
              <LockKeyhole size={16} aria-hidden="true" /> Fisso
            </button>
            <button type="button" aria-pressed={!isFixedExcel && !isFixedCatalog} onClick={() => selectCalculationModel("catalog")}>
              <TrendingUp size={16} aria-hidden="true" /> Variabile
            </button>
            {initialInput?.calculationModel === "fixed_excel" && <button type="button" aria-pressed={isFixedExcel} onClick={() => selectCalculationModel("fixed_excel")}>
              <LockKeyhole size={16} aria-hidden="true" /> Fisso Excel storico
            </button>}
          </div>
        </div>

        <div className="quote-workbench-grid">
          <div className="quote-sheet">
            <div className="quote-sheet-title">
              <div>
                <span className="quote-kicker">Dati preventivo</span>
                <strong>{quoteInput.firstName || quoteInput.lastName ? `${quoteInput.firstName} ${quoteInput.lastName}`.trim() : "Nuovo cliente"}</strong>
              </div>
              <Calculator size={22} />
            </div>

            <div className="quote-band">
              <div className="quote-band-title">Anagrafica</div>
              <div className="quote-line-grid five">
                <label>
                  Data
                  <input
                    type="date"
                    value={quoteInput.quoteDate}
                    onChange={(event) => updateQuote("quoteDate", event.target.value)}
                  />
                </label>
                <label>
                  Fonte
                  {isPersonalUser(user) ? (
                    <input
                      readOnly
                      value={store.sources.find((source) => source.id === user.sourceId)?.name ?? "Collaboratore"}
                    />
                  ) : (
                    <select value={quoteInput.sourceId ?? ""} onChange={(event) => updateQuote("sourceId", event.target.value)}>
                      <option value="">Nessuna</option>
                      {store.sources.filter((source) => source.active).map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.name}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
                <label>
                  Nome
                  <input value={quoteInput.firstName} onChange={(event) => updateQuote("firstName", event.target.value)} />
                </label>
                <label>
                  Cognome
                  <input value={quoteInput.lastName} onChange={(event) => updateQuote("lastName", event.target.value)} />
                </label>
                <label>
                  Cellulare
                  <input value={quoteInput.phone ?? ""} onChange={(event) => updateQuote("phone", event.target.value)} />
                </label>
              </div>
            </div>

            {isFixedExcel ? <FixedExcelInputs input={quoteInput} offers={offerChoices} selectedOffer={selectedOffer} monthOptions={dynamicMonthOptions}
              onChange={updateQuote} onNumber={updateQuoteNumber}
              numberValue={(field) => quoteNumberInputs[field] ?? (quoteInput[field] === undefined ? "" : String(quoteInput[field]).replace(".", ","))} /> : <>
            <div className="quote-band">
              <div className="quote-band-title">Bolletta attuale</div>
              {quoteInput.commodity === "luce" && <div className="quote-line-grid two secondary">
                <label>Tariffa attuale
                  <select value={quoteInput.currentLightPricing ?? "average"}
                    onChange={event => updateCurrentLightPricing(event.target.value as "average" | "fixed_bands")}>
                    <option value="average">Uso il prezzo medio della bolletta</option>
                    <option value="fixed_bands">Fissa a fasce: inserisco i prezzi F1/F2/F3</option>
                  </select>
                </label>
              </div>}
              <div className="quote-line-grid five">
                <label>
                  Mese 1
                  <select value={quoteInput.monthKey} onChange={(event) => updateQuote("monthKey", event.target.value)}>
                    {!quoteInput.monthKey && <option value="">Seleziona il mese</option>}
                    {dynamicMonthOptions.map((monthKey) => (
                      <option key={monthKey} value={monthKey}>
                        {formatMonthKey(monthKey)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Mese 2 opzionale
                  <select
                    value={quoteInput.secondMonthKey ?? ""}
                    onChange={(event) => updateSecondMonthKey(event.target.value)}
                  >
                    <option value="">Nessun mese 2</option>
                    {dynamicMonthOptions.map((monthKey) => (
                      <option key={monthKey} value={monthKey}>
                        {formatMonthKey(monthKey)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Tariffa preventivata
                  <select
                    value={selectedOffer?.code ?? ""}
                    onChange={(event) => updateQuote("selectedOfferCode", event.target.value)}
                  >
                    {offerChoices.map((offer) => (
                      <option key={offer.code} value={offer.code}>
                        {quoteOfferDisplayName(offer)} - {offer.customerType}
                      </option>
                    ))}
                  </select>
                </label>
                {cteZones.length > 0 && <label>Ambito tariffario della fornitura
                  <select value={quoteInput.cteZone ?? ""} onChange={(event) => updateQuote("cteZone", event.target.value)}>
                    <option value="">Seleziona l’ambito per allegare la CTE</option>
                    {cteZones.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
                  </select>
                </label>}
                <label>
                  <span className="quote-field-caption">
                    <strong>Quota Fissa</strong>
                    <span>
                      {quoteInput.commodity === "luce"
                        ? "di cui spesa per vendita energia elettrica"
                        : "di cui spesa per vendita di gas naturale"}
                    </span>
                  </span>
                  <input
                    inputMode="decimal"
                    value={quoteNumberValue("currentPcv")}
                    onChange={(event) => updateQuoteNumber("currentPcv", event.target.value)}
                  />
                </label>
                <label>
                  <span className="quote-field-caption">
                    <strong>{currentFixedBands ? "Prezzo medio calcolato" : "Quota Consumi"} ({quoteInput.commodity === "luce" ? "€/kWh" : "€/Smc"})</strong>
                    <span>
                      {quoteInput.commodity === "luce"
                        ? "di cui spesa per vendita energia elettrica"
                        : "di cui spesa per vendita di gas naturale"}
                    </span>
                  </span>
                  <input
                    inputMode="decimal"
                    readOnly={currentFixedBands}
                    value={currentFixedBands ? (calculation.ready ? formatSpread(calculation.source.currentAveragePrice, 6) : "") : quoteNumberValue("currentAveragePrice")}
                    onChange={(event) => updateQuoteNumber("currentAveragePrice", event.target.value)}
                  />
                </label>
              </div>

              <div className="quote-line-grid four secondary">
                {quoteInput.commodity === "luce" && (
                  <>
                    <label>
                      {currentFixedBands ? "Calcolo offerta proposta" : "Calcolo consumi"}
                      <select
                        value={quoteInput.lightConsumptionMode}
                        disabled={selectedOffer?.requiresBands && quoteInput.lightConsumptionMode === "fasce"}
                        onChange={(event) => updateQuote("lightConsumptionMode", event.target.value as LightConsumptionMode)}
                      >
                        <option value="totale">{currentFixedBands ? "Monorario: totale F1+F2+F3" : "Totale mensile"}</option>
                        <option value="fasce">Fasce F1/F2/F3</option>
                      </select>
                    </label>
                    <label>
                      Perdite
                      <select
                        value={quoteInput.lightLossMode}
                        onChange={(event) => updateQuote("lightLossMode", event.target.value as LightLossMode)}
                      >
                        <option value="bassa">Bassa tensione</option>
                        <option value="media_alta">Media/alta tensione</option>
                      </select>
                    </label>
                  </>
                )}
                {quoteInput.commodity === "gas" && (
                  <label>
                    <span className="field-label-row">
                      Consumo annuo gas
                      <span className="field-info" tabIndex={0}>
                        <Info size={13} />
                        <span className="field-info-tooltip">Se non e disponibile, usa 300 Smc.</span>
                      </span>
                    </span>
                    <input
                      inputMode="decimal"
                      value={quoteNumberValue("gasAnnualConsumption")}
                      onChange={(event) => updateQuoteNumber("gasAnnualConsumption", event.target.value)}
                    />
                  </label>
                )}
                {quoteInput.commodity === "gas" && (selectedMetTerms || selectedCatalogOffer?.alperia) && <label>PCS gas (GJ/Smc)<input inputMode="decimal" value={quoteNumberValue("gasPcs")} onChange={event => updateQuoteNumber("gasPcs", event.target.value)} /></label>}
                {selectedOffer?.offerName.includes("CER MAKE") && <label>Adesione a CER convenzionata<select value={quoteInput.cerMember ? "yes" : "no"} onChange={event => updateQuote("cerMember", event.target.value === "yes")}><option value="no">Da confermare</option><option value="yes">Adesione confermata</option></select></label>}
                {alperiaIndexedPower && <label>Misura per l’indicizzazione Alperia<select value={quoteInput.lightHourlyMeter ? "quarter" : "monthly"} onChange={event => updateQuote("lightHourlyMeter", event.target.value === "quarter")}><option value="quarter">Quartoraria</option><option value="monthly">Solo per fasce o monoraria</option></select></label>}
                {quoteInput.commodity === "luce" && selectedOffer?.offerName.startsWith("MET ") && (quoteInput.customerType === "RES" || Boolean(selectedMetTerms?.nonHourlySurcharge)) && <label>Rilevazione almeno oraria<select value={quoteInput.lightHourlyMeter === false ? "no" : "yes"} onChange={event => updateQuote("lightHourlyMeter", event.target.value === "yes")}><option value="yes">Contatore con rilevazione oraria</option><option value="no">Contatore senza rilevazione oraria</option></select></label>}
              </div>

              {selectedOffer?.requiresBands && <p className="muted-text">Questa tariffa richiede F1, F2 e F3 per ogni mese. Compila tutte le fasce, scrivendo 0 dove non ci sono consumi.</p>}

              {quoteInput.commodity === "luce" && (quoteInput.lightConsumptionMode === "fasce" || currentFixedBands) ? (
                <div className="quote-band-consumptions">
                  <h3>{currentFixedBands ? "Prezzi e consumi della bolletta attuale" : "Consumi per fascia (kWh)"}</h3>
                  <p className="muted-text">{currentFixedBands
                    ? "Copia i prezzi fissi F1, F2 e F3 dalla bolletta: valgono per tutti i mesi selezionati. Il costo attuale viene calcolato da questi prezzi e dai tuoi consumi, senza usare il PUN."
                    : "Inserisci i kWh della bolletta in ogni fascia, scrivendo 0 dove non ci sono consumi. Il prezzo medio va nel campo Quota Consumi."}</p>
                  {currentFixedBands && <>
                    <div className="quote-line-grid two">
                      <label>Perdite nei prezzi attuali
                        <select required value={quoteInput.currentFixedPricesIncludeLosses === undefined ? "" : quoteInput.currentFixedPricesIncludeLosses ? "included" : "excluded"}
                          onChange={event => updateQuote("currentFixedPricesIncludeLosses", event.target.value === "" ? undefined : event.target.value === "included")}>
                          <option value="">Indica come sono esposti in bolletta</option>
                          <option value="included">Già incluse nei prezzi F1/F2/F3</option>
                          <option value="excluded">Escluse: aggiungi le perdite</option>
                        </select>
                      </label>
                      <label>Altri costi variabili attuali (€/kWh)
                        <input inputMode="decimal" required value={quoteNumberValue("currentOtherVariablePrice")}
                          onChange={event => updateQuoteNumber("currentOtherVariablePrice", event.target.value)} />
                      </label>
                    </div>
                    <p className="muted-text">Aggiungi solo i corrispettivi di vendita non già inclusi nei prezzi F1/F2/F3, ad esempio dispacciamento e sbilanciamento. Usa importi in €/kWh già comprensivi delle eventuali perdite; scrivi 0 se assenti. La PCV resta nel campo Quota Fissa.</p>
                  </>}
                  {([1, 2] as const).filter(month => month === 1 || quoteInput.secondMonthKey).map(month => (
                    <fieldset className="quote-consumption-month" key={month}>
                      <legend>Consumi {formatMonthKey(month === 1 ? quoteInput.monthKey : quoteInput.secondMonthKey ?? "")}</legend>
                      <div className="quote-line-grid three">
                        {(["f1", "f2", "f3"] as const).map(band => {
                          const key = `${band}Month${month}` as "f1Month1" | "f2Month1" | "f3Month1" | "f1Month2" | "f2Month2" | "f3Month2";
                          const priceKey = `currentFixed${band.toUpperCase()}Price` as "currentFixedF1Price" | "currentFixedF2Price" | "currentFixedF3Price";
                          return <div className="quote-band-entry" key={key}>
                            {currentFixedBands && month === 1 && <label>
                              Prezzo attuale {band.toUpperCase()} (€/kWh)
                              <input inputMode="decimal" required value={quoteNumberValue(priceKey)}
                                onChange={event => updateQuoteNumber(priceKey, event.target.value)} />
                            </label>}
                            <label>
                              Consumo {band.toUpperCase()} (kWh)
                              <input inputMode="decimal" required
                                aria-label={`Consumo ${band.toUpperCase()} mese ${month} (kWh)`}
                                value={quoteNumberValue(key)}
                                onChange={event => updateQuoteNumber(key, event.target.value)} />
                            </label>
                          </div>;
                        })}
                      </div>
                    </fieldset>
                  ))}
                </div>
              ) : (
                <div className="quote-line-grid two consumptions">
                  <label>
                    Consumo mese 1 ({quoteInput.commodity === "luce" ? "kWh" : "Smc"})
                    <input
                      inputMode="decimal"
                      value={quoteNumberValue("consumptionMonth1")}
                      onChange={(event) => updateQuoteNumber("consumptionMonth1", event.target.value)}
                    />
                  </label>
                  <label>
                    Consumo mese 2 opzionale ({quoteInput.commodity === "luce" ? "kWh" : "Smc"})
                    <input
                      inputMode="decimal"
                      disabled={!quoteInput.secondMonthKey}
                      value={quoteNumberValue("consumptionMonth2")}
                      onChange={(event) => updateQuoteNumber("consumptionMonth2", event.target.value)}
                    />
                  </label>
                </div>
              )}
            </div>

            </>}
          </div>

          <aside className="quote-summary-card">
            <div>
              <p className="eyebrow">Risultato</p>
              <h2>{selectedOffer ? quoteOfferDisplayName(selectedOffer) : "Preventivo"}</h2>
            </div>
            <div className="quote-summary-tags">
              <span className={`status-badge ${quoteInput.commodity}`}>{commodityLabels[quoteInput.commodity]}</span>
              <span className={`status-badge ${quoteInput.customerType.toLowerCase()}`}>{quoteInput.customerType}</span>
            </div>

            <div className={`quote-saving-box ${hasAnnualExtraCost ? "loss" : "saving"}`}>
              <span>{hasAnnualExtraCost ? "Maggior costo annuo stimato" : "Risparmio annuo stimato"}</span>
              <strong>{selectedAnnualSaving !== undefined ? formatEuro(Math.abs(selectedAnnualSaving)) : "-"}</strong>
              <small>Confronto su base annua</small>
            </div>

            <div className="quote-metric-grid">
              {quoteInput.commodity === "luce" && <div className={`quote-metric-row ${hasPeriodExtraCost ? "loss" : "saving"}`}>
                <span>{hasPeriodExtraCost ? "Maggior costo nel periodo" : "Risparmio nel periodo"}</span>
                <strong>{periodSaving !== undefined ? formatEuro(Math.abs(periodSaving)) : "-"}</strong>
              </div>}
              <div className="quote-metric-row current">
                <span>Quota consumi attuale</span>
                <strong>{resultValue(isFixedExcel && quoteInput.commodity === "gas" && calculation.source.totalConsumption === 0 ? "Non disponibile" : formatEuro(calculation.source.currentSpend))}</strong>
              </div>
              {currentFixedBands && calculation.source.currentBandCosts && <dl className="quote-current-band-costs">
                {(["f1", "f2", "f3", "other"] as const).map(band => <div key={band}>
                  <dt>{band === "other" ? "Altri costi attuali" : `Energia attuale ${band.toUpperCase()}`}</dt>
                  <dd>{resultValue(formatEuro(calculation.source.currentBandCosts![band]))}</dd>
                </div>)}
              </dl>}
              <div className="quote-metric-row current">
                <span>{isFixedExcel ? "Differenza annua" : isFixedCatalog || currentFixedBands ? "Prezzo medio attuale" : "Spread attuale stimato"}</span>
                <strong>{isFixedExcel ? resultValue(formatEuro(selectedOffer?.annualDifference ?? 0)) : isFixedCatalog || currentFixedBands
                  ? resultValue(`${formatSpread(calculation.source.currentAveragePrice, 6)} ${quoteInput.commodity === "luce" ? "€/kWh" : "€/Smc"}`)
                  : resultValue(`${formatSpread(calculation.source.currentSpread, 3)} ${quoteInput.commodity === "luce" ? "€/kWh" : "€/Smc"}`)}</strong>
              </div>
              <div className="quote-metric-row current">
                <span>PCV attuale</span>
                <strong>{resultValue(`${formatEuro(calculation.source.currentPcv)}/mese`)}</strong>
              </div>
              <div className="quote-metric-row current total">
                <span>Totale attuale nel periodo</span>
                <strong>{resultValue(periodComparison.currentCost === undefined ? "Non disponibile" : formatEuro(periodComparison.currentCost))}</strong>
              </div>
              <div className="quote-metric-row proposed">
                <span>Quota consumi proposta</span>
                <strong>{resultValue(selectedOffer?.quotaConsumiKnown === false ? "Da verificare" : selectedOffer ? formatEuro(selectedOffer.quotaConsumi) : "-")}</strong>
              </div>
              <div className="quote-metric-row proposed">
                <span>{quotePriceTitle(selectedOffer)}</span>
                <strong>{resultValue(selectedOffer ? quotePriceText(selectedOffer, quoteInput.commodity) : "-")}</strong>
              </div>
              <div className="quote-metric-row proposed">
                <span>PCV proposta</span>
                <strong>{resultValue(selectedOffer ? `${formatEuro(selectedOffer.pcv)}/mese` : "-")}</strong>
              </div>
              <div className="quote-metric-row proposed total">
                <span>Totale proposto nel periodo</span>
                <strong>{resultValue(periodComparison.proposedCost === undefined ? "Da verificare" : formatEuro(periodComparison.proposedCost))}</strong>
              </div>
            </div>
            <p className="muted-text">Confronto su quota consumi e PCV{calculation.source.periodCount > 1 ? ` di ${calculation.source.periodCount} mesi` : " del mese"}. Esclusi trasporto, oneri di sistema e imposte.</p>

            <div className="quote-mini-list">
              <div>
                <span>Consumo periodo</span>
                <strong>{resultValue(isFixedExcel && quoteInput.commodity === "gas" ? "Non disponibile" : `${formatNumber(calculation.source.totalConsumption)} ${quoteInput.commodity === "luce" ? "kWh" : "Smc"}`)}</strong>
              </div>
              <div>
                <span>Consumo annuo</span>
                <strong>{resultValue(`${formatNumber(calculation.source.annualConsumption)} ${quoteInput.commodity === "luce" ? "kWh" : "Smc"}`)}</strong>
              </div>
            </div>

            <div className="quote-actions">
              <button className="secondary-button" type="button" disabled={!quoteReady || !cteZoneReady || saving} onClick={() => void saveQuote()}>
                <Save size={18} />
                Salva
              </button>
              <button className="print-button" type="button" disabled={!quoteReady || !cteZoneReady || saving} onClick={(event) => void saveQuote(event.currentTarget)}>
                <Upload size={18} />
                Stampa
              </button>
              <button className="secondary-button quote-clear-button" type="button" disabled={saving} onClick={clearQuote}>
                <Eraser size={18} aria-hidden="true" />
                Pulisci campi
              </button>
            </div>
            {agencyEstimate && <div className="quote-mini-list print-hidden">
              <div><span>Stima provvigione 1° anno</span><strong>{formatEuro(agencyEstimate.firstYear)}</strong></div>
              <div><span>Stima provvigione 2° anno</span><strong>{formatEuro(agencyEstimate.secondYear)}</strong></div>
            </div>}
            {calculation.warnings.length > 0 && <div role="alert">{calculation.warnings.map(message => <p key={message}>{message}</p>)}</div>}
            {selectedOffer?.notices?.map(message => <p className="muted-text" key={message}>{message}</p>)}
          </aside>
        </div>
      </section>
      <section className="table-section quote-table-section" inert={saving || reading}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Confronto</p>
            <h2>Risparmio per offerta</h2>
          </div>
        </div>
        <div className="table-wrap">
          <table className="quote-offers-table">
            <thead>
              <tr>
                <th>Offerta</th>
                <th>Cliente</th>
                <th>PCV</th>
                <th>Prezzo / spread</th>
                <th>Quota consumi</th>
                <th>Risparmio annuo</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {comparisonOffers.map((offer) => (
                <tr className={offer.code === selectedOffer?.code ? "selected-row" : ""} key={offer.code}>
                  <td>{quoteOfferDisplayName(offer)}</td>
                  <td>{offer.customerType}</td>
                  <td>{offer.tariffKnown === false ? "Da verificare" : formatEuro(offer.pcv)}</td>
                  <td>{quotePriceText(offer, quoteInput.commodity)}</td>
                  <td>{offer.available === false ? "Da completare" : resultValue(offer.quotaConsumiKnown === false ? "Da verificare" : formatEuro(offer.quotaConsumi))}{offer.issues?.map(issue => <small key={issue}>{issue}</small>)}</td>
                  <td className={offer.annualSaving >= 0 ? "saving-cell" : "extra-cost-cell"}>
                    {quoteReady && offer.available !== false ? formatSavingImpact(offer.annualSaving) : "-"}
                  </td>
                  <td>
                    <button
                      className="secondary-button table-action-button"
                      type="button"
                      onClick={() => updateQuote("selectedOfferCode", offer.code)}
                    >
                      Scegli
                    </button>
                  </td>
                </tr>
              ))}
              {comparisonOffers.length === 0 && (
                <tr>
                  <td className="empty-state" colSpan={7}>Nessuna offerta disponibile per questa tipologia.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      {!isFixedExcel && !isPersonalUser(user) && <MarketVariablesPanel store={store} user={user} mutateStore={mutateStore} inert={saving} />}
      <QuotePrintPage calculation={calculation} input={quoteInput} selectedOffer={selectedOffer} />
      </>}
    </>
  );
}

function MarketVariablesPanel({ store, user, mutateStore, inert }: ViewProps & { inert: boolean }) {
  const [monthKey, setMonthKey] = useState(currentMonthKey());
  const latestVariables = store.marketVariables.filter(variable => marketVariableDefinitions.some(definition => definition.key === variable.key)).sort((a, b) => b.monthKey.localeCompare(a.monthKey) || a.label.localeCompare(b.label, "it")).slice(0, 24);

  async function saveVariables(event: FormEvent<HTMLFormElement>, commodity: Exclude<Commodity, "non_definito">) {
    const form = event.currentTarget;
    const data = formData(event);
    await mutateStore((draft) => {
      for (const definition of marketVariableDefinitions.filter((item) => item.commodity === commodity)) {
        const raw = String(data.get(definition.key) ?? "").trim();
        if (!raw) continue;
        const value = numberValue(data, definition.key);
        if (!Number.isFinite(value)) continue;
        upsertMarketVariableToStore(draft, {
          key: definition.key,
          monthKey,
          value,
          updatedBy: user.id
        });
      }
    }, commodity === "luce" ? "Variabili luce aggiornate." : "Variabili gas aggiornate.");
    for (const input of Array.from(form.querySelectorAll("input"))) {
      input.value = "";
    }
  }

  function existingValue(key: string) {
    return store.marketVariables.find((variable) => variable.key === key && variable.monthKey === monthKey)?.value ?? 0;
  }

  return (
    <section className="market-entry-grid" inert={inert}>
      <article className="market-entry-card">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Variabili</p>
            <h2>Luce</h2>
          </div>
          <Zap size={24} />
        </div>
        <label>
          Mese
          <input type="month" value={monthKey} onChange={(event) => setMonthKey(event.target.value)} />
        </label>
        <form className="market-entry-fields" onSubmit={(event) => void saveVariables(event, "luce")}>
          {marketVariableDefinitions.filter((definition) => definition.commodity === "luce").map((definition) => (
            <label key={definition.key}>
              {definition.label}
              <input name={definition.key} inputMode="decimal" defaultValue={formatInputNumber(existingValue(definition.key))} />
            </label>
          ))}
          <button className="primary-button wide-field" type="submit">
            Salva luce
          </button>
        </form>
      </article>
      <article className="market-entry-card gas">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Variabili</p>
            <h2>Gas</h2>
            <p className="muted-text">PSV medio mensile in €/Smc, inserito manualmente per i calcoli gas.</p>
          </div>
          <Flame size={24} />
        </div>
        <label>
          Mese
          <input type="month" value={monthKey} onChange={(event) => setMonthKey(event.target.value)} />
        </label>
        <form className="market-entry-fields" onSubmit={(event) => void saveVariables(event, "gas")}>
          {marketVariableDefinitions.filter((definition) => definition.commodity === "gas").map((definition) => (
            <label key={definition.key}>
              {definition.label}
              <input name={definition.key} inputMode="decimal" defaultValue={formatInputNumber(existingValue(definition.key))} />
            </label>
          ))}
          <button className="primary-button wide-field" type="submit">
            Salva gas
          </button>
        </form>
      </article>
      <details className="table-section market-recap market-entry-grid-contained">
        <summary className="recap-summary">
          <strong>Recap variabili mercato</strong>
          <Info size={20} />
        </summary>
        <div className="table-wrap">
          <table className="market-variables-table">
            <thead>
              <tr>
                <th>Mese</th>
                <th>Tipologia</th>
                <th>Voce</th>
                <th>Valore</th>
                <th>Aggiornato</th>
              </tr>
            </thead>
            <tbody>
              {latestVariables.map((variable) => (
                <tr key={variable.id}>
                  <td>{formatMonthKey(variable.monthKey)}</td>
                  <td>{commodityLabels[variable.commodity]}</td>
                  <td>{variable.label}</td>
                  <td>{formatSpread(variable.value, 6)} {variable.unit}</td>
                  <td>{formatDateTime(variable.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function PrintMMark() {
  return (
    <svg
      aria-hidden="true"
      className="print-watermark"
      focusable="false"
      preserveAspectRatio="xMidYMid meet"
      viewBox="0 0 297.13 300.31"
    >
      <path d="M151.13 137.8c-13.04-9.23-26-18.55-39.1-27.69-2.54-1.77-3.72-3.66-3.56-6.86.27-5.03.07-10.08.07-15.42-10.31 0-19.9-.36-29.44.11-8.35.41-12.06 4.53-13.12 13.03-.25 1.94-.42 3.92-.42 5.88-.02 40.73-.02 81.47 0 122.2 0 1.72.19 3.44.29 5.02h42.91v-73.03c1.99 1.33 3.2 2.09 4.36 2.92 8.59 6.19 17.11 12.51 25.79 18.57 9.87 6.88 15.69 5.93 22.77-3.72 7.26-9.89 14.31-19.93 21.42-29.92.53-.74.8-1.66 1.27-2.67-4.79-3.5-9.37-6.86-14.22-10.41-8.58 9.25-8.73 9.28-19.03 1.99M191.3 234.02h42.41c.07-1.36.16-2.33.16-3.3 0-41.58.01-83.17-.02-124.75 0-1.96-.24-3.93-.56-5.87-1.28-7.67-4.38-11.44-11.97-11.93-9.83-.65-19.75-.16-30.02-.16v146.01ZM148.99 0C65.04-.17.75 64.1 0 147.49c-.77 85.76 60.75 152.53 148.47 152.82 85.03.28 148.65-64.19 148.65-150.08S233.66.17 148.99 0M70.61 41.85c27.16-20.18 58.2-26.87 91.35-23.97 28.5 2.49 53.88 13 75.17 32.65 21.68 20.01 34.53 45.01 39.3 74.11 5.83 35.59.93 69.52-18.51 100.27-21.39 33.82-52.67 52.28-91.83 57.08-31.8 3.9-61.97-1.53-89.21-19.13-32.97-21.3-50.95-52.45-56.78-91.17-.42-2.76-.75-5.53-.94-8.31-.3-4.42-.44-8.85-.69-14.16.96-43.27 16.14-80.61 52.15-107.36" />
    </svg>
  );
}

function QuotePrintPage({
  calculation,
  input,
  selectedOffer
}: {
  calculation: ReturnType<typeof calculateEnergyQuote>;
  input: EnergyQuoteInput;
  selectedOffer: ReturnType<typeof calculateEnergyQuote>["selectedOffer"];
}) {
  const saving = selectedOffer?.annualSaving ?? 0;
  const periodComparison = quotePeriodComparison(calculation, input, selectedOffer);
  const consumptionUnitPrice = quoteConsumptionUnitPrice(calculation, selectedOffer);
  const annualOnly = periodComparison.annualOnly;
  const proposedCostKnown = selectedOffer?.quotaConsumiKnown !== false;
  const currentCostKnown = input.calculationModel !== "fixed_excel" || calculation.source.totalConsumption > 0;
  const unit = input.commodity === "luce" ? "kWh" : "Smc";
  const averageUnit = input.commodity === "luce" ? "€/kWh" : "€/Smc";
  const commodityLabel = commodityLabels[input.commodity];
  const profileLabel = customerTypeLabel(input.customerType);
  const clientName = [input.firstName, input.lastName].filter(Boolean).join(" ") || "Cliente";
  const periodLabel = input.calculationModel === "fixed_excel" && input.commodity === "gas" ? "Confronto sul consumo annuo" : formatQuotePeriodLabel(input.monthKey, input.secondMonthKey);
  const currentOfferCost = periodComparison.currentCost;
  const proposedOfferCost = periodComparison.proposedCost;
  const billImpact = periodComparison.saving;
  const impactClass = selectedOffer && saving < 0 ? "loss" : "saving";

  return (
    <section className="quote-print-page">
      <header className="quote-print-header">
        <div className="print-header-stripes" />
        <Image
          className="print-service-logo"
          src="/mancini-luce-gas-logo.svg"
          alt="Mancini Service Luce e Gas"
          width={336}
          height={192}
          priority
        />
        <div className="print-title-block">
          <span>Preventivo</span>
          <h2>{printCommodityTitle(input.commodity)}</h2>
          <p>{input.quoteDate ? formatDate(input.quoteDate) : "-"}</p>
        </div>
      </header>

      <section className="print-client-row">
        <div>
          <p className="print-eyebrow sky">Cliente</p>
          <h1>{clientName}</h1>
        </div>
        <div className="print-client-meta">
          <div>
            <span>Tipologia</span>
            <strong>{commodityLabel}</strong>
          </div>
          <div>
            <span>Profilo</span>
            <strong>{profileLabel}</strong>
          </div>
          <div>
            <span>Cellulare</span>
            <strong>{input.phone || "-"}</strong>
          </div>
        </div>
      </section>

      <section className={`print-saving-hero ${impactClass}`}>
        <PrintMMark />
        <div>
          <p className="print-eyebrow green">{saving >= 0 ? "Risparmio annuo stimato" : "Maggior costo annuo stimato"}</p>
          <strong>{selectedOffer ? formatPrintMainImpact(saving) : "-"}</strong>
          <span>
            passando a <b>Mancini Service Luce &amp; Gas · {selectedOffer ? quoteOfferDisplayName(selectedOffer) : "Offerta selezionata"}</b>
          </span>
        </div>
        <aside className={billImpact !== undefined && billImpact < 0 ? "loss" : "saving"}>
          <p>{billImpact !== undefined && billImpact < 0 ? "Maggior costo" : "Risparmio"}{annualOnly ? " annuo" : " nel periodo"}</p>
          <strong>{billImpact !== undefined ? formatEuro(Math.abs(billImpact)) : "Da verificare"}</strong>
          <span>{periodLabel}</span>
        </aside>
      </section>

      <section className="print-offer-comparison">
        <article className="print-offer-card old">
          <p className="print-card-kicker">Offerta attuale</p>
          <h3>Fornitore in essere</h3>
          <div className="print-offer-cost">
            {currentCostKnown && currentOfferCost !== undefined ? formatEuro(currentOfferCost) : "Non disponibile"} <span>/ periodo</span>
          </div>
          <dl>
            <div>
              <dt>Costo energia</dt>
              <dd>{currentCostKnown ? formatEuro(calculation.source.currentSpend) : "Non disponibile"}</dd>
            </div>
            <div>
              <dt>PCV</dt>
              <dd>{formatEuro(calculation.source.currentPcv)}/mese</dd>
            </div>
            <div>
              <dt>Prezzo medio</dt>
              <dd>{formatSpread(calculation.source.currentAveragePrice, 6)} {averageUnit}</dd>
            </div>
          </dl>
        </article>

        <article className="print-offer-card new">
          <PrintMMark />
          <div className="print-new-card-head">
            <p className="print-card-kicker">Mancini Service<br />Luce &amp; Gas</p>
            <span>La tua nuova offerta</span>
          </div>
          <h3>{selectedOffer ? quoteOfferDisplayName(selectedOffer) : "-"}</h3>
          <div className="print-offer-cost">
            {!proposedCostKnown || proposedOfferCost === undefined ? "Da verificare" : formatEuro(proposedOfferCost)} <span>/ periodo</span>
          </div>
          <dl>
            <div>
              <dt>Costo energia</dt>
              <dd>{!proposedCostKnown ? "Da verificare" : selectedOffer ? formatEuro(selectedOffer.quotaConsumi) : "-"}</dd>
            </div>
            <div>
              <dt>PCV</dt>
              <dd>{selectedOffer ? `${formatEuro(selectedOffer.pcv)}/mese` : "-"}</dd>
            </div>
            <div>
              <dt>Prezzo medio</dt>
              <dd>{consumptionUnitPrice === undefined ? "Da verificare" : `${formatSpread(consumptionUnitPrice, 6)} ${averageUnit}`}</dd>
            </div>
          </dl>
        </article>
      </section>

      <section className="print-consumption-strip">
        <p className="print-eyebrow muted">Consumi analizzati</p>
        <div>
          <article>
            <span>Periodo bolletta</span>
            <strong>{periodLabel}</strong>
          </article>
          <article>
            <span>Consumo totale</span>
            <strong>{input.calculationModel === "fixed_excel" && input.commodity === "gas" ? "Non disponibile" : <>{formatNumber(calculation.source.totalConsumption)} <small>{unit}</small></>}</strong>
          </article>
          <article>
            <span>Consumo annuo stimato</span>
            <strong>{formatNumber(calculation.source.annualConsumption)} <small>{unit}</small></strong>
          </article>
          <article>
            <span>Prezzo medio attuale</span>
            <strong>{formatSpread(calculation.source.currentAveragePrice, 6)} <small>{averageUnit}</small></strong>
          </article>
        </div>
      </section>

      <section className="print-why-section">
        <p className="print-eyebrow muted">Perché Mancini Service Luce &amp; Gas</p>
        <div>
          <article>
            <span className="print-why-icon"><BarChart3 size={17} /></span>
            <h3>Prezzo trasparente</h3>
            <p>Prezzo e PCV dichiarati in chiaro: sai esattamente cosa paghi, senza sorprese in bolletta.</p>
          </article>
          <article>
            <span className="print-why-icon"><UsersRound size={17} /></span>
            <h3>Un solo riferimento</h3>
            <p>Luce, gas e protezioni gestiti dalla stessa squadra che già ti segue, in agenzia.</p>
          </article>
          <article>
            <span className="print-why-icon"><Zap size={17} /></span>
            <h3>Passaggio senza pensieri</h3>
            <p>Al cambio fornitore pensiamo noi: nessuna interruzione, nessuna pratica da seguire.</p>
          </article>
        </div>
      </section>

      <footer className="quote-print-footer">
        <div className="print-whatsapp-bar">
          <span className="print-whatsapp-icon">
            <MessageCircle />
          </span>
          <div>
            <p>Servizio clienti WhatsApp</p>
            <strong>348 906 8756</strong>
          </div>
          <small>Scrivici per attivare l&apos;offerta o per qualsiasi chiarimento: ti ricontattiamo noi.</small>
        </div>
        <p className="print-disclaimer">
          <span />
          Il confronto comprende quota consumi e PCV del periodo; sono esclusi trasporto, oneri di sistema e imposte.{" "}
          Stima indicativa basata sui dati inseriti e sui valori di mercato disponibili al momento del preventivo. Gli importi non costituiscono proposta contrattuale e possono variare in funzione dei consumi effettivi, degli oneri di sistema e delle condizioni economiche applicate dal fornitore.
          {" "}{selectedOffer?.notices?.filter(message => !message.includes("Provvigione") && !message.startsWith("Prezzo 0,")).join(" ")}
        </p>
      </footer>
    </section>
  );
}

function LockedPanel() {
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Accesso</p>
          <h2>Area riservata</h2>
        </div>
      </div>
      <p className="muted-text">Il tuo ruolo non consente di aprire questa sezione.</p>
    </section>
  );
}
