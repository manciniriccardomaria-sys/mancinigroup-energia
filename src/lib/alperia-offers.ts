import type { OfferCatalogItem } from "./offers";

export type AlperiaTerms = {
  sourceFile: string;
  validFrom: string;
  validThrough: string;
  annualLimitExclusive?: number;
  fixedMonths?: number;
  renewalSpread?: number;
  earlyExitNotice?: string;
  indexedFallbackSpreads?: { bands: number; mono: number };
  commercialPerKwh?: number;
  gasQac?: number;
  gasCarbon?: number;
};

type Tariff = Pick<OfferCatalogItem, "spread" | "fixedPrice" | "fixedPrices" | "fixedAgencyCommission"> &
  Pick<Partial<OfferCatalogItem>, "pricingType">;

function alperiaOffer(
  code: string,
  name: string,
  commodity: OfferCatalogItem["commodity"],
  customerType: OfferCatalogItem["customerType"],
  yearlyPcv: number,
  tariff: Tariff,
  terms: Omit<AlperiaTerms, "sourceFile" | "validFrom" | "validThrough">
) {
  const fixed = tariff.pricingType === "fixed";
  const validFrom = fixed ? "2026-12-11" : commodity === "luce" && customerType === "RES"
    ? "2026-07-11" : customerType === "RES" ? "2026-11-11" : "2026-04-01";
  return {
    code,
    supplier: "ALPERIA",
    offerEasy: `Alperia ${name}`,
    commodity,
    customerType,
    pcv: yearlyPcv / 12,
    pricingType: "variable",
    ...tariff,
    ...(commodity === "luce" && {
      lightLosses: {
        punMono: true, punBands: true, spread: true, fixedPrice: true, dispatching: true, capacity: true
      }
    }),
    alperia: {
      sourceFile: `ALPERIA_${name.toUpperCase().replaceAll(" ", "_")}_${code}${commodity === "gas" && customerType === "RES" ? "_NOR" : ""}.pdf`,
      validFrom,
      validThrough: fixed ? "2026-12-22" : "2027-01-10",
      ...terms
    }
  } satisfies OfferCatalogItem;
}

const businessFixedTerms = {
  annualLimitExclusive: 100_000,
  fixedMonths: 24,
  earlyExitNotice: "Possibile onere di recesso nei primi 24 mesi, calcolato sul consumo residuo secondo la CTE."
};
const businessFixedPrices = {
  pricingType: "fixed",
  fixedPrice: 0.175,
  fixedPrices: { f1: 0.166, f2: 0.175, f3: 0.156 },
  spread: 0
} as const;
const businessGasTerms = { annualLimitExclusive: 200_000, gasQac: 0.08, gasCarbon: 0.019 };

// Prezzi luce netti delle perdite. Gli spread di rinnovo sono quelli finali esposti nelle CTE.
export const alperiaOfferCatalog: OfferCatalogItem[] = [
  alperiaOffer("045427ENFML01XX5985831X261211XVE", "Smile Safety", "luce", "RES", 109,
    { pricingType: "fixed", fixedPrice: 0.144, spread: 0, fixedAgencyCommission: 30 },
    { fixedMonths: 36, renewalSpread: 0.022, earlyExitNotice: "Possibile onere di recesso fino a 8 € per mese residuo del periodo fisso." }),
  alperiaOffer("045427ENFML07XX4775571X261211XVE", "Smile Standard", "luce", "RES", 120,
    { pricingType: "fixed", fixedPrice: 0.165, spread: 0, fixedAgencyCommission: 50 },
    { fixedMonths: 24, renewalSpread: 0.0253 }),
  alperiaOffer("045427ENVOL02XX3295026X260711XVE", "Home Standard", "luce", "RES", 109,
    { spread: 0.0135 }, { indexedFallbackSpreads: { bands: 0.0165, mono: 0.0185 } }),
  alperiaOffer("045427ENVOL02XX3275021X260711XVE", "Home Clear", "luce", "RES", 181,
    { spread: 0 }, { indexedFallbackSpreads: { bands: 0.003, mono: 0.005 } }),
  alperiaOffer("045427GNVML02XX2815015X261111XVE", "Gas Home Standard", "gas", "RES", 144,
    { spread: 0.05 }, {}),
  alperiaOffer("045427ENFFL04XX5005671X261211XVE", "Power Fix Caldaro", "luce", "BUS", 132,
    businessFixedPrices, { ...businessFixedTerms, renewalSpread: 0.022 }),
  alperiaOffer("045427ENFFL04XX4995669X261211XVE", "Power Fix Braies", "luce", "BUS", 189,
    businessFixedPrices, { ...businessFixedTerms, renewalSpread: 0.0319, commercialPerKwh: 0.006 }),
  alperiaOffer("045427ENVOL01XX3175056X260401XVE", "Power Index Vernago", "luce", "BUS", 149,
    { spread: 0.0079 }, { annualLimitExclusive: 4_000_000, indexedFallbackSpreads: { bands: 0.0109, mono: 0.0129 } }),
  alperiaOffer("045427ENVOL01XX3195058X260401XVE", "Power Index Carezza", "luce", "BUS", 149,
    { spread: 0.0139 }, { annualLimitExclusive: 4_000_000, indexedFallbackSpreads: { bands: 0.0169, mono: 0.0189 } }),
  alperiaOffer("045427GNVML01XX2895030X260401XVE", "Gas Index Carezza", "gas", "BUS", 149,
    { spread: 0.04 }, businessGasTerms),
  alperiaOffer("045427GNVML01XX2935025X260401XVE", "Gas Index Braies", "gas", "BUS", 149,
    { spread: 0.08 }, businessGasTerms)
];
