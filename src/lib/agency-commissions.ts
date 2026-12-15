import { slugify } from "./normalize";
import type { OfferCatalogItem } from "./offers";
import type { Commodity } from "./types";

type Supply = Exclude<Commodity, "non_definito">;
export type AgencySupplier = "Alperia" | "MET" | "AGF Energy";
export type AgencyPricingType = NonNullable<OfferCatalogItem["pricingType"]>;

type OfferBase = {
  id: string;
  supplier: AgencySupplier;
  commodity: Supply;
  segment: string;
  name: string;
  source: string;
};

type AlperiaOffer = OfferBase & {
  kind: "alperia";
  supplier: "Alperia";
  acquisition: number;
  secondYearFee: number;
  upfrontVolume: number;
  firstYearMonthly: number;
  firstYearConsumption: number;
  laterMonthly: number;
  laterConsumption: number;
  postMonthly: number;
};
type MetResidentialOffer = OfferBase & { kind: "met-residential"; acquisition: number; monthly: number };
type MetBandOffer = OfferBase & {
  kind: "met-band"; acquisition: number[]; monthly: number[]; sepa: number[];
};
type MetVolumeOffer = OfferBase & {
  kind: "met-volume";
  minimum: number; acquisition: number; upfrontVolume: number; recurringVolume: number; fidelity: number; sepa: number;
};
type AgfOffer = OfferBase & { kind: "agf"; share: number; baseSpread: number };
export type AgencyOffer = AlperiaOffer | MetResidentialOffer | MetBandOffer | MetVolumeOffer | AgfOffer;

export type AlperiaOutcome = "regolare" | "azzeramento" | "solo_fisso";
export type AgencyScenario = {
  points: number;
  annualVolume: number;
  firstPaidVolume?: number;
  secondPaidVolume?: number;
  actualFirstVolume?: number;
  activeMonths: number;
  firstPaidMonths?: number;
  secondPaidMonths?: number;
  firstPostMonths: number;
  secondPostMonths: number;
  firstSupplement: number;
  secondSupplement: number;
  outcome: AlperiaOutcome;
  sepa: boolean;
  pcv: number;
  spread: number;
};

export type AgencyCommissionCase = {
  id: string;
  customerId: string;
  customerName: string;
  podPdr: string;
  sourceId: string;
  quoteId?: string;
  offer: AgencyOffer;
  scenario: AgencyScenario;
  startDate: string;
  notes: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  archivedAt?: string;
};

export const agencyMovementLabels = {
  maturato: "Maturato da estratto",
  storno: "Storno su estratto",
  incasso: "Incasso",
  rimborso: "Rimborso al fornitore",
} as const;
export type AgencyMovementKind = keyof typeof agencyMovementLabels;
export type AgencyCommissionMovement = {
  id: string;
  caseId: string;
  kind: AgencyMovementKind;
  amount: number;
  date: string;
  reference: string;
  createdAt: string;
  createdBy: string;
};

type Component = { name: string; firstYear: number; secondYear: number };
export type AgencyEstimate = {
  firstYear: number;
  secondYear: number;
  total: number;
  post: number;
  components: Component[];
  warnings: string[];
};

const round = (amount: number) => Math.sign(amount) * Math.round(Math.abs(amount) * 100 + 1e-9) / 100;

export type AgencyQuoteTariff = {
  code: string;
  commodity: Supply;
  customerType: string;
  offerEasy: string;
  supplier?: string;
  alperia?: { sourceFile?: string };
};

export function isAlperiaTariff(tariff: AgencyQuoteTariff) {
  return Boolean(tariff.alperia || tariff.supplier?.toUpperCase() === "ALPERIA" || tariff.code.startsWith("045427"));
}

export function resolveAlperiaAgencyOffer(tariff: AgencyQuoteTariff, catalog: AgencyOffer[]) {
  if (!isAlperiaTariff(tariff)) return undefined;
  const label = `${tariff.alperia?.sourceFile?.replace(/045427[\w]+/g, "") ?? ""} ${tariff.offerEasy}`;
  const words = slugify(label).split("-");
  const normalized = words.join(" ");
  const segment = words.some(word => ["condo", "condominio", "condomini"].includes(word)) ? "Condo"
    : tariff.customerType === "RES" ? "Retail" : tariff.customerType === "BUS" ? "SME" : "";
  const matches = catalog.filter((offer): offer is AlperiaOffer =>
    offer.kind === "alperia" && offer.commodity === tariff.commodity && offer.segment === segment &&
    ` ${normalized} `.includes(` ${slugify(offer.name).replaceAll("-", " ")} `)
  );
  return matches.length === 1 ? matches[0] : undefined;
}

// Le CTE usano "Business Gas Fix", il prospetto usa "Business Fix Gas".
function metBusinessName(name: string) {
  return slugify(name).replace(/^met-/, "")
    .replace(/^business-(gas|power)-(fix|flex)\b/, "business-$2-$1")
    .replace(/-mesi$/, "");
}

function metCommissionName(name: string) {
  return metBusinessName(name).replace(/^4-home-/, "4home-")
    .replace(/^(4home-(?:power|gas)-(?:fix|flex))-(?:12|24|36)$/, "$1");
}

export function resolveMetAgencyOffer(tariff: AgencyQuoteTariff, catalog: AgencyOffer[]) {
  const name = metCommissionName(tariff.offerEasy);
  const matches = catalog.filter(offer => {
    if (offer.supplier !== "MET" || offer.commodity !== tariff.commodity ||
        (offer.segment === "Residenziale") !== (tariff.customerType === "RES")) return false;
    const level = metCommissionName(offer.name);
    if (level === name) return true;
    const common = level.match(/^(.*)-fix-flex(?:-24-36)?$/)?.[1];
    return Boolean(common && (name === `${common}-fix` || name === `${common}-flex`));
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export function agencyPricingTypes(offer: AgencyOffer, alperiaTypes: readonly AgencyPricingType[] = []): readonly AgencyPricingType[] {
  if (offer.kind === "alperia") return alperiaTypes;
  if (offer.kind === "agf") return ["variable"];
  const words = slugify(offer.name).split("-");
  if (words.includes("fix") && words.includes("flex")) return ["fixed", "variable"];
  if (words.some(word => ["flex", "dynamic", "flash", "index"].includes(word))) return ["variable"];
  if (words.some(word => ["fix", "cer", "year", "long", "2you", "4you", "one"].includes(word))) return ["fixed"];
  return [];
}

export function matchesAgencyPricing(
  offer: AgencyOffer, pricing: AgencyPricingType | "unlinked" | "", alperiaTypes?: readonly AgencyPricingType[],
) {
  if (!pricing) return true;
  const types = agencyPricingTypes(offer, alperiaTypes);
  return pricing === "unlinked" ? offer.kind === "alperia" && !types.length : types.includes(pricing);
}

export function defaultAgencyScenario(commodity: Supply): AgencyScenario {
  return {
    points: 1, annualVolume: commodity === "luce" ? 12000 : 8000, activeMonths: 24,
    firstPostMonths: 0, secondPostMonths: 0, firstSupplement: 0, secondSupplement: 0,
    outcome: "regolare", sepa: true, pcv: 12, spread: commodity === "luce" ? 0.0154 : 0.1,
  };
}

export function estimateAgencyQuoteCommission(
  tariff: AgencyQuoteTariff,
  annualVolume: number,
  catalog: AgencyOffer[],
) {
  const isMetBusinessFix = (tariff.supplier === "MET" || tariff.code.startsWith("026846")) &&
    /^business-fix-(gas|power)(-24)?$/.test(metBusinessName(tariff.offerEasy));
  const offer = isMetBusinessFix ? resolveMetAgencyOffer(tariff, catalog) : resolveAlperiaAgencyOffer(tariff, catalog);
  if (!offer) return undefined;
  const scenario = defaultAgencyScenario(offer.commodity);
  return estimateAgencyCommission(offer, { ...scenario, annualVolume, sepa: !isMetBusinessFix && scenario.sepa });
}

function alperiaComponents(offer: AlperiaOffer, input: AgencyScenario, add: (name: string, a: number, b?: number) => void) {
  const { activeMonths, annualVolume, outcome } = input;
  const coefficient = offer.commodity === "luce" ? 1 / 1000 : 1 / 100;
  const live = activeMonths > 0 && outcome !== "azzeramento";
  const ordinary = live && outcome === "regolare";
  const secondYear = ordinary && activeMonths > 12;
  const firstMonths = ordinary ? input.firstPaidMonths ?? Math.min(12, activeMonths) : 0;
  const secondMonths = secondYear ? input.secondPaidMonths ?? activeMonths - 12 : 0;
  const acquisition = live ? offer.acquisition : 0;
  const advance = ordinary ? offer.upfrontVolume * annualVolume * coefficient : 0;
  const deduction = activeMonths <= 3 ? 1 : activeMonths <= 6 ? 0.5 : 0;
  add("Gettone acquisizione e secondo anno", acquisition, secondYear ? offer.secondYearFee : 0);
  add("Gettone volumetrico", advance);
  add("Storno per durata", -(round(acquisition * input.points) + round(advance * input.points)) * deduction / input.points);
  add("Ricorsivo fisso", firstMonths * offer.firstYearMonthly, secondMonths * offer.laterMonthly);
  add("Ricorsivo a consumo",
    firstMonths ? (input.firstPaidVolume ?? annualVolume * firstMonths / 12) * offer.firstYearConsumption * coefficient : 0,
    secondMonths ? (input.secondPaidVolume ?? annualVolume * secondMonths / 12) * offer.laterConsumption * coefficient : 0);
  add("Conguaglio al mese 13", 0, ordinary && activeMonths >= 12
    ? ((input.actualFirstVolume ?? annualVolume) - annualVolume) * offer.upfrontVolume * coefficient : 0);
  if (offer.segment === "Personalizzata") {
    add("Integrazione scritta", ordinary ? input.firstSupplement : 0, secondYear ? input.secondSupplement : 0);
  }
  return {
    post: ordinary ? offer.postMonthly * (input.firstPostMonths + input.secondPostMonths) : 0,
    warnings: activeMonths === 12 && offer.upfrontVolume > 0 && ordinary
      ? ["Uscita a 12 mesi. Verificare la regolazione del conguaglio prevista al mese 13."] : [],
  };
}

function metComponents(offer: MetResidentialOffer | MetBandOffer | MetVolumeOffer, input: AgencyScenario,
  add: (name: string, a: number, b?: number) => void) {
  const volume = input.annualVolume;
  const light = offer.commodity === "luce";
  if (offer.kind === "met-residential") {
    add("Gettone annuale", offer.acquisition, offer.acquisition);
    add("Ricorrente", 12 * offer.monthly, 12 * offer.monthly);
    return [];
  }
  if (offer.kind === "met-band") {
    const bands = light ? [1000, 5000, 25000] : [1000, 2500, 10000, 20000];
    const band = bands.filter(boundary => volume > boundary).length;
    add("Gettone annuale", offer.acquisition[band], offer.acquisition[band]);
    add("Ricorrente", 12 * offer.monthly[band], 12 * offer.monthly[band]);
    add("SEPA una tantum", input.sepa ? offer.sepa[band] : 0);
    return volume > (light ? 50000 : 20000) ? ["Consumo oltre soglia. Offerta utilizzabile in deroga."] : [];
  }
  const billingUnits = volume / (light ? 1000 : 100);
  add("Gettone annuale", offer.acquisition, offer.acquisition);
  add("Gettone a volume", offer.upfrontVolume * billingUnits, offer.upfrontVolume * billingUnits);
  add("Ricorrente a volume", offer.recurringVolume * billingUnits, offer.recurringVolume * billingUnits);
  add("Fidelity", offer.fidelity * billingUnits, offer.fidelity * billingUnits);
  add("SEPA una tantum", input.sepa ? offer.sepa : 0);
  return volume < offer.minimum ? ["Consumo sotto soglia. Offerta utilizzabile in deroga."] : [];
}

export function validateAgencyScenario(offer: AgencyOffer, input: AgencyScenario) {
  if (!Number.isSafeInteger(input.points) || input.points < 1) return "Indica un numero intero di POD/PDR maggiore di zero.";
  if (![input.annualVolume, input.firstPaidVolume, input.secondPaidVolume, input.actualFirstVolume,
    input.firstSupplement, input.secondSupplement, input.pcv, input.spread].every(value =>
    value === undefined || Number.isFinite(value) && value >= 0)) return "Consumi e importi devono essere numeri non negativi.";
  if (offer.kind !== "alperia") return undefined;
  if (!Number.isInteger(input.activeMonths) || input.activeMonths < 0 || input.activeMonths > 24) {
    return "Indica una durata intera tra 0 e 24 mesi.";
  }
  const [maxFirst, maxSecond] = [Math.min(input.activeMonths, 12), Math.max(input.activeMonths - 12, 0)];
  const within = (value: number | undefined, max: number) =>
    value === undefined || Number.isInteger(value) && value >= 0 && value <= max;
  if (!within(input.firstPaidMonths, maxFirst) || !within(input.secondPaidMonths, maxSecond)) {
    return "I mesi saldati devono rientrare nella durata attiva di ogni anno.";
  }
  if (offer.postMonthly && (!within(input.firstPostMonths, maxFirst) || !within(input.secondPostMonths, maxSecond))) {
    return "I mesi Opzione Post devono rientrare nella durata attiva di ogni anno.";
  }
  return undefined;
}

export function estimateAgencyCommission(offer: AgencyOffer, input: AgencyScenario): AgencyEstimate {
  const components: Component[] = [];
  const add = (name: string, a: number, b = 0) => {
    if (a !== 0 || b !== 0) components.push({ name, firstYear: round(a * input.points), secondYear: round(b * input.points) });
  };
  let post = 0;
  let warnings: string[] = [];
  if (offer.kind === "alperia") {
    ({ post, warnings } = alperiaComponents(offer, input, add));
  } else if (offer.kind === "agf") {
    const fixed = input.pcv * 12 * offer.share;
    const consumption = Math.max(0, input.spread - offer.baseSpread) * input.annualVolume * offer.share;
    add("Quota fissa", fixed, fixed);
    add("Quota consumi", consumption, consumption);
  } else {
    warnings = metComponents(offer, input, add);
  }
  const firstYear = round(components.reduce((sum, item) => sum + item.firstYear, 0));
  const secondYear = round(components.reduce((sum, item) => sum + item.secondYear, 0));
  return { firstYear, secondYear, total: round(firstYear + secondYear), post: round(post * input.points), components, warnings };
}

export function summarizeAgencyMovements(movements: AgencyCommissionMovement[]) {
  let accrued = 0;
  let received = 0;
  for (const { kind, amount } of movements) {
    if (kind === "maturato") accrued += amount;
    if (kind === "storno") accrued -= amount;
    if (kind === "incasso") received += amount;
    if (kind === "rimborso") received -= amount;
  }
  return { accrued: round(accrued), received: round(received), balance: round(accrued - received) };
}
