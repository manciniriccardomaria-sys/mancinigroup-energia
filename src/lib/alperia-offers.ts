import type { OfferCatalogItem } from "./offers";

export type AlperiaTerms = {
  sourceFile: string;
  validFrom: string;
  validThrough: string;
  annualLimitExclusive?: number;
  fixedMonths?: number;
  renewalSpread?: number;
  indexedRenewal?: { afterMonths: number; spread: number; fallbackSpread?: number };
  monthlyFixedKwh?: number;
  earlyExitNotice?: string;
  eligibilityNotice?: string;
  indexedFallbackSpreads?: { bands: number; mono: number };
  commercialPerKwh?: number;
  gasQac?: number;
  gasCarbon?: number;
};

type Tariff = Pick<OfferCatalogItem, "spread" | "fixedPrice" | "fixedPrices" | "fixedAgencyCommission"> &
  Pick<Partial<OfferCatalogItem>, "pricingType" | "active">;

function alperiaOffer(
  code: string,
  name: string,
  commodity: OfferCatalogItem["commodity"],
  customerType: OfferCatalogItem["customerType"],
  yearlyPcv: number,
  tariff: Tariff,
  terms: Partial<Pick<AlperiaTerms, "sourceFile" | "validFrom" | "validThrough">> &
    Omit<AlperiaTerms, "sourceFile" | "validFrom" | "validThrough">
) {
  const fixed = tariff.pricingType === "fixed" || terms.monthlyFixedKwh !== undefined;
  const validFrom = fixed ? "2026-12-23" : commodity === "luce" && customerType === "RES"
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
        punMono: true, punBands: true, spread: !terms.monthlyFixedKwh, fixedPrice: true, dispatching: true, capacity: true
      }
    }),
    alperia: {
      sourceFile: `ALPERIA_${name.toUpperCase().replaceAll(" ", "_")}_${code}${commodity === "gas" && customerType === "RES" ? "_NOR" : ""}.pdf`,
      validFrom,
      validThrough: "2027-01-10",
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
const inactive = { active: false } as const;
const inactiveFixed = { ...inactive, pricingType: "fixed", spread: 0 } as const;
const historicNovember = { validFrom: "2026-11-11", validThrough: "2026-11-24" };
const historicDecember = { validFrom: "2026-11-25", validThrough: "2026-12-10" };
const previousDecember = { validFrom: "2026-12-11", validThrough: "2026-12-22" };

// Prezzi luce netti delle perdite. Gli spread di rinnovo sono quelli finali esposti nelle CTE.
export const alperiaOfferCatalog: OfferCatalogItem[] = [
  alperiaOffer("045427ENFML02XX5985831X261223XVE", "Smile Safety", "luce", "RES", 109,
    { pricingType: "fixed", fixedPrice: 0.136, spread: 0, fixedAgencyCommission: 30 },
    { fixedMonths: 36, renewalSpread: 0.022, earlyExitNotice: "Possibile onere di recesso fino a 8 € per mese residuo del periodo fisso." }),
  alperiaOffer("045427ENFML07XX4775571X261223XVE", "Smile Standard", "luce", "RES", 120,
    { pricingType: "fixed", fixedPrice: 0.165, spread: 0, fixedAgencyCommission: 50 },
    { fixedMonths: 24, renewalSpread: 0.0253 }),
  alperiaOffer("045427ENVOL02XX3295026X260711XVE", "Home Standard", "luce", "RES", 109,
    { spread: 0.0135 }, { indexedFallbackSpreads: { bands: 0.0165, mono: 0.0185 } }),
  alperiaOffer("045427ENVOL02XX3275021X260711XVE", "Home Clear", "luce", "RES", 181,
    { spread: 0 }, { indexedFallbackSpreads: { bands: 0.003, mono: 0.005 } }),
  alperiaOffer("045427GNVML02XX2815015X261111XVE", "Gas Home Standard", "gas", "RES", 144,
    { spread: 0.05 }, {}),
  alperiaOffer("045427ENFFL04XX5005671X261223XVE", "Power Fix Caldaro", "luce", "BUS", 132,
    businessFixedPrices, { ...businessFixedTerms, renewalSpread: 0.022 }),
  alperiaOffer("045427ENFFL04XX4995669X261223XVE", "Power Fix Braies", "luce", "BUS", 189,
    businessFixedPrices, { ...businessFixedTerms, renewalSpread: 0.0319, commercialPerKwh: 0.006 }),
  alperiaOffer("045427ENVOL01XX3175056X260401XVE", "Power Index Vernago", "luce", "BUS", 149,
    { spread: 0.0079 }, { annualLimitExclusive: 4_000_000, indexedFallbackSpreads: { bands: 0.0109, mono: 0.0129 } }),
  alperiaOffer("045427ENVOL01XX3195058X260401XVE", "Power Index Carezza", "luce", "BUS", 149,
    { spread: 0.0139 }, { annualLimitExclusive: 4_000_000, indexedFallbackSpreads: { bands: 0.0169, mono: 0.0189 } }),
  alperiaOffer("045427GNVML01XX2895030X260401XVE", "Gas Index Carezza", "gas", "BUS", 149,
    { spread: 0.04 }, businessGasTerms),
  alperiaOffer("045427GNVML01XX2935025X260401XVE", "Gas Index Braies", "gas", "BUS", 149,
    { spread: 0.08 }, businessGasTerms),
  alperiaOffer("045427ENVML04XX5015672X261223XVE", "Power Eco Neves", "luce", "BUS", 199,
    { fixedPrice: 0.162, spread: 0.0165 },
    { fixedMonths: 24, monthlyFixedKwh: 1000,
      renewalSpread: 0.0396, annualLimitExclusive: 1_000_000, commercialPerKwh: 0.006 }),
  alperiaOffer("045427ENFML04XX5075679X261223XVE", "Home Plus Fix", "luce", "RES", 180,
    { pricingType: "fixed", spread: 0, fixedPrice: 0.175 }, { fixedMonths: 36, renewalSpread: 0.0297,
      eligibilityNotice: "Solo per cambio fornitore o cambio offerta. Inclusi due interventi di assistenza ogni 12 mesi, fino a 300 € IVA inclusa per intervento." }),
  alperiaOffer("045427ENFML01XX6005833X261223XVE", "Smile Clear", "luce", "RES", 144,
    { pricingType: "fixed", spread: 0, fixedPrice: 0.149 }, { fixedMonths: 36, renewalSpread: 0.011,
      earlyExitNotice: "Possibile onere di recesso fino a 8 € per mese residuo del periodo fisso." }),

  alperiaOffer("045427GNVML02XX2755007X261111XVE", "Gas Home Clear", "gas", "RES", 180,
    { ...inactive, spread: 0.05 }, {}),
  alperiaOffer("045427GNVML01XX2795010X260401XVE", "Gas Home Pro", "gas", "RES", 120,
    { ...inactive, spread: 0.16 }, { validFrom: "2026-04-01" }),
  alperiaOffer("045427GNVML01XX2925034X260401XVE", "Gas Index Neves", "gas", "BUS", 189,
    { ...inactive, spread: 0.04 }, { ...businessGasTerms, indexedRenewal: { afterMonths: 12, spread: 0.08 } }),
  alperiaOffer("045427ENVOL02XX3265011X260711XVE", "Home Pro", "luce", "RES", 121,
    { ...inactive, spread: 0.024 }, { indexedFallbackSpreads: { bands: 0.027, mono: 0.029 } }),
  alperiaOffer("045427ENVOL01XX3225061X260401XVE", "Power Index Braies", "luce", "BUS", 149,
    { ...inactive, spread: 0.0156 }, { annualLimitExclusive: 4_000_000, commercialPerKwh: 0.006,
      indexedFallbackSpreads: { bands: 0.0186, mono: 0.0206 } }),
  alperiaOffer("045427ENVOL01XX3215060X260401XVE", "Power Index Neves", "luce", "BUS", 199,
    { ...inactive, spread: 0.0072 }, { annualLimitExclusive: 4_000_000, commercialPerKwh: 0.006,
      indexedFallbackSpreads: { bands: 0.0102, mono: 0.0122 },
      indexedRenewal: { afterMonths: 12, spread: 0.01716, fallbackSpread: 0.02046 } }),

  alperiaOffer("045427ENFML01XX5985831X261211XVE", "Smile Safety", "luce", "RES", 109,
    { ...inactiveFixed, fixedPrice: 0.144, fixedAgencyCommission: 30 },
    { ...previousDecember, fixedMonths: 36, renewalSpread: 0.022, earlyExitNotice: "Possibile onere di recesso fino a 8 € per mese residuo del periodo fisso." }),
  alperiaOffer("045427ENFML07XX4775571X261211XVE", "Smile Standard", "luce", "RES", 120,
    { ...inactiveFixed, fixedPrice: 0.165, fixedAgencyCommission: 50 },
    { ...previousDecember, fixedMonths: 24, renewalSpread: 0.0253 }),
  alperiaOffer("045427ENFFL04XX5005671X261211XVE", "Power Fix Caldaro", "luce", "BUS", 132,
    { ...businessFixedPrices, ...inactive }, { ...previousDecember, ...businessFixedTerms, renewalSpread: 0.022 }),
  alperiaOffer("045427ENFFL04XX4995669X261211XVE", "Power Fix Braies", "luce", "BUS", 189,
    { ...businessFixedPrices, ...inactive }, { ...previousDecember, ...businessFixedTerms, renewalSpread: 0.0319, commercialPerKwh: 0.006 }),
  alperiaOffer("045427ENVML04XX5015672X261211XVE", "Power Eco Neves", "luce", "BUS", 199,
    { ...inactive, fixedPrice: 0.162, spread: 0.0165 },
    { ...previousDecember, fixedMonths: 24, monthlyFixedKwh: 1000,
      renewalSpread: 0.0396, annualLimitExclusive: 1_000_000, commercialPerKwh: 0.006 }),
  alperiaOffer("045427ENFML04XX5075679X261211XVE", "Home Plus Fix", "luce", "RES", 180,
    { ...inactiveFixed, fixedPrice: 0.175 }, { ...previousDecember, fixedMonths: 36, renewalSpread: 0.0297 }),
  alperiaOffer("045427ENFML01XX6005833X261211XVE", "Smile Clear", "luce", "RES", 144,
    { ...inactiveFixed, fixedPrice: 0.149 }, { ...previousDecember, fixedMonths: 36, renewalSpread: 0.011,
      earlyExitNotice: "Possibile onere di recesso fino a 8 € per mese residuo del periodo fisso." }),

  alperiaOffer("045427ENFML04XX4975666X261111XVE", "Smile Safety", "luce", "RES", 109,
    { ...inactiveFixed, fixedPrice: 0.154 }, { ...historicNovember, sourceFile: "ALPERIA_SMILE_SAFETY_CTE.pdf",
      fixedMonths: 36, renewalSpread: 0.022 }),
  alperiaOffer("045427ENFML04XX4975666X261125XVE", "Smile Safety", "luce", "RES", 109,
    { ...inactiveFixed, fixedPrice: 0.154 }, { ...historicDecember, fixedMonths: 36, renewalSpread: 0.022 }),
  alperiaOffer("045427ENFML06XX4775571X261111XVE", "Smile Standard", "luce", "RES", 121,
    { ...inactiveFixed, fixedPrice: 0.175 }, { ...historicNovember, sourceFile: "ALPERIA_SMILE_STANDARD_CTE.pdf",
      fixedMonths: 24, renewalSpread: 0.0253 }),
  alperiaOffer("045427ENFML06XX4775571X261125XVE", "Smile Standard", "luce", "RES", 121,
    { ...inactiveFixed, fixedPrice: 0.175 }, { ...historicDecember, fixedMonths: 24, renewalSpread: 0.0253 })
];
