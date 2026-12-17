import { defaultQuoteOffers, lightLossesForOffer, type LightLossConfiguration, type OfferCatalogItem } from "./offers";
import type { Commodity, MarketVariable } from "./types";
import { calculateMetOffer, metCommission, metMonthlyPcv, offerPriceLabel } from "./met-calculator";
import { alperiaGasPrice, alperiaPriceLabel, alperiaQuoteNotices } from "./alperia-calculator";
import { calculateFixedExcelQuote } from "./fixed-excel-calculator";

// Fonte formule: fogli SIMULATORE_LUCE e SIMULATORE_GAS. Il foglio veloce non guida il calcolo.
export type QuoteCommodity = Exclude<Commodity, "non_definito">;
export type QuoteCustomerType = "RES" | "BUS";
export type LightConsumptionMode = "totale" | "fasce";
export type LightLossMode = "bassa" | "media_alta";

export type EnergyQuoteInput = {
  calculationModel?: "catalog" | "catalog_fixed" | "fixed_excel";
  excelCurrentMonoPrice?: number;
  excelCurrentF1Price?: number;
  excelCurrentF2Price?: number;
  excelCurrentF3Price?: number;
  excelConsumptionF1?: number;
  excelConsumptionF2?: number;
  excelConsumptionF3?: number;
  excelMonoConsumption?: number;
  quoteDate: string;
  sourceId?: string;
  firstName: string;
  lastName: string;
  phone?: string;
  commodity: QuoteCommodity;
  customerType: QuoteCustomerType;
  selectedOfferCode?: string;
  cteZone?: string;
  monthKey: string;
  secondMonthKey?: string;
  currentAveragePrice: number;
  currentSpend: number;
  currentPcv: number;
  currentLightPricing?: "average" | "fixed_bands";
  currentFixedF1Price?: number;
  currentFixedF2Price?: number;
  currentFixedF3Price?: number;
  currentFixedPricesIncludeLosses?: boolean;
  currentOtherVariablePrice?: number;
  lightConsumptionMode: LightConsumptionMode;
  lightLossMode: LightLossMode;
  consumptionMonth1: number;
  consumptionMonth2: number;
  f1Month1: number;
  f2Month1: number;
  f3Month1: number;
  f1Month2: number;
  f2Month2: number;
  f3Month2: number;
  gasAnnualConsumption: number;
  gasPcs?: number;
  supplyStartDate?: string;
  cerMember?: boolean;
  lightBandsComplete?: boolean;
  lightHourlyMeter?: boolean;
};

export type QuoteOfferResult = {
  code: string;
  offerName: string;
  customerType: QuoteCustomerType;
  pcv: number;
  spread: number;
  pricingType?: "fixed" | "variable";
  fixedPrice?: number;
  quotaConsumi: number;
  annualDifference: number;
  annualSaving: number;
  agencyCommission: number;
  lightLosses?: LightLossConfiguration;
  priceLabel?: string;
  available?: boolean;
  issues?: string[];
  notices?: string[];
  requiresBands?: boolean;
  commissionKnown?: boolean;
  quotaConsumiKnown?: boolean;
  tariffKnown?: boolean;
  excelDifferenceCell?: string;
  annualDifferenceExact?: number;
  selected: boolean;
};

export type EnergyQuoteCalculation = {
  ready: boolean;
  warnings: string[];
  source: {
    currentAveragePrice: number;
    currentSpend: number;
    currentSpread: number;
    currentPcv: number;
    totalConsumption: number;
    averageMonthlyConsumption: number;
    annualConsumption: number;
    periodCount: number;
    currentBandCosts?: { f1: number; f2: number; f3: number; other: number };
  };
  selectedOffer?: QuoteOfferResult;
  offers: QuoteOfferResult[];
};

export function quoteSavingForPeriod(annualSaving: number, periodMonths: number): number {
  return annualSaving / (12 / periodMonths);
}

const LIGHT_IMBALANCE = 0.0014;
const LIGHT_LOW_VOLTAGE_LOSS = 1.1;
const LIGHT_MEDIUM_HIGH_LOSS = 1.038;
const LIGHT_COMMISSION_BASE_SPREAD = 0.006;
const GAS_SYSTEM_OFFSET = 0.026;
const GAS_COMMISSION_BASE_SPREAD = 0.06;
const AGENCY_RATE = 0.6;


function round2(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function safeNumber(value: number) {
  return Number.isFinite(value) ? value : 0;
}

function marketValue(variables: MarketVariable[], key: string, monthKey: string, warnings: string[]) {
  const match = variables.find((variable) => variable.key === key && variable.monthKey === monthKey);

  if (!match) {
    warnings.push(`Manca ${key} per ${monthKey}.`);
    return 0;
  }

  return match.value;
}

function activeMonths(input: EnergyQuoteInput) {
  return [input.monthKey, input.secondMonthKey].filter((monthKey): monthKey is string => Boolean(monthKey));
}

function lightLossFactor(mode: LightLossMode) {
  return mode === "media_alta" ? LIGHT_MEDIUM_HIGH_LOSS : LIGHT_LOW_VOLTAGE_LOSS;
}

function lightMonthConsumption(input: EnergyQuoteInput, index: 0 | 1) {
  if (input.lightConsumptionMode === "fasce" || input.currentLightPricing === "fixed_bands") {
    return index === 0
      ? {
          total: input.f1Month1 + input.f2Month1 + input.f3Month1,
          f1: input.f1Month1,
          f2: input.f2Month1,
          f3: input.f3Month1
        }
      : {
          total: input.f1Month2 + input.f2Month2 + input.f3Month2,
          f1: input.f1Month2,
          f2: input.f2Month2,
          f3: input.f3Month2
        };
  }

  const total = index === 0 ? input.consumptionMonth1 : input.consumptionMonth2;

  return {
    total,
    f1: 0,
    f2: 0,
    f3: 0
  };
}

function customerTypeRank(customerType: QuoteCustomerType) {
  return customerType === "RES" ? 0 : 1;
}

export function selectableQuoteOffers(commodity: QuoteCommodity, catalog: OfferCatalogItem[]) {
  const seen = new Set<string>();
  const sourceOffers = catalog;

  return sourceOffers
    .filter((offer) => offer.commodity === commodity && offer.active !== false)
    .filter((offer) => {
      const key = `${offer.customerType}|${offer.offerEasy}|${offer.pcv}|${offer.spread}|${offer.pricingType}|${offer.fixedPrice}|${JSON.stringify(offer.fixedPrices)}|${JSON.stringify(offer.met)}|${JSON.stringify(offer.alperia)}|${JSON.stringify(lightLossesForOffer(offer))}`;

      if (seen.has(key)) {
        return false;
      }

      seen.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        customerTypeRank(a.customerType) - customerTypeRank(b.customerType) ||
        a.offerEasy.localeCompare(b.offerEasy, "it") ||
        a.spread - b.spread
    );
}

function selectedOffer(
  offers: OfferCatalogItem[],
  selectedOfferCode: string | undefined,
  preferredCustomerType: QuoteCustomerType
) {
  return (
    offers.find((offer) => offer.code === selectedOfferCode) ??
    offers.find((offer) => offer.customerType === preferredCustomerType && !offer.alperia) ??
    offers.find((offer) => offer.customerType === preferredCustomerType) ??
    offers[0]
  );
}

function calculateLightQuote(input: EnergyQuoteInput, variables: MarketVariable[], catalog: OfferCatalogItem[]) {
  const warnings: string[] = [];
  const currentFixedBands = input.currentLightPricing === "fixed_bands";
  if ((input.lightConsumptionMode === "fasce" || currentFixedBands) && input.lightBandsComplete === false) {
    warnings.push("Compila i consumi F1, F2 e F3 di ogni mese, inserendo 0 dove non ci sono consumi.");
  }
  const lossFactor = lightLossFactor(input.lightLossMode);
  const months = activeMonths(input);
  const monthConsumptions = months.map((monthKey, index) => {
    const consumption = lightMonthConsumption(input, index as 0 | 1);

    if (
      !currentFixedBands &&
      input.lightConsumptionMode === "totale" &&
      index === 0 &&
      input.secondMonthKey &&
      input.consumptionMonth1 > 0 &&
      input.consumptionMonth2 <= 0
    ) {
      return {
        monthKey,
        consumption: {
          ...consumption,
          total: input.consumptionMonth1 / 2
        }
      };
    }

    if (
      !currentFixedBands &&
      input.lightConsumptionMode === "totale" &&
      index === 1 &&
      input.secondMonthKey &&
      input.consumptionMonth1 > 0 &&
      input.consumptionMonth2 <= 0
    ) {
      return {
        monthKey,
        consumption: {
          ...consumption,
          total: input.consumptionMonth1 / 2
        }
      };
    }

    return {
      monthKey,
      consumption
    };
  });
  const totalConsumption = monthConsumptions.reduce((sum, item) => sum + item.consumption.total, 0);
  const periodCount = months.length || 1;
  const monthMarketValues = monthConsumptions.map((item) => ({
    consumption: item.consumption,
    capacity: marketValue(variables, "mercato_capacita", item.monthKey, warnings),
    dispatching: marketValue(variables, "dispacciamento", item.monthKey, warnings),
    punMono: marketValue(variables, "pun_mono", item.monthKey, warnings),
    punF1: marketValue(variables, "pun_f1", item.monthKey, warnings),
    punF2: marketValue(variables, "pun_f2", item.monthKey, warnings),
    punF3: marketValue(variables, "pun_f3", item.monthKey, warnings)
  }));
  function periodMarketCost(losses: LightLossConfiguration, imbalance = LIGHT_IMBALANCE) {
    let punPeriodCost = 0;
    const marketCost = monthMarketValues.reduce((sum, item) => {
      const { consumption, capacity, dispatching, punMono, punF1, punF2, punF3 } = item;
      const punCost = input.lightConsumptionMode === "fasce"
        ? (consumption.f1 * punF1 + consumption.f2 * punF2 + consumption.f3 * punF3) * (losses.punBands ? lossFactor : 1)
        : consumption.total * punMono * (losses.punMono ? lossFactor : 1);
      punPeriodCost += punCost;
      return sum + punCost +
        consumption.total * (losses.capacity ? lossFactor : 1) * capacity +
        consumption.total * (losses.dispatching ? lossFactor : 1) * dispatching +
        consumption.total * imbalance;
    }, 0);
    return { marketCost, punPeriodCost };
  }
  const { marketCost } = periodMarketCost(lightLossesForOffer({}));
  let currentBandCosts: EnergyQuoteCalculation["source"]["currentBandCosts"];
  if (currentFixedBands) {
    const prices = { f1: input.currentFixedF1Price, f2: input.currentFixedF2Price, f3: input.currentFixedF3Price };
    for (const band of ["f1", "f2", "f3"] as const) {
      const price = prices[band];
      if (price === undefined || !Number.isFinite(price) || price < 0) warnings.push(`Inserisci il prezzo fisso attuale ${band.toUpperCase()} in €/kWh, anche se zero.`);
    }
    if (typeof input.currentFixedPricesIncludeLosses !== "boolean") warnings.push("Indica se i prezzi fissi attuali comprendono le perdite di rete.");
    if (input.currentOtherVariablePrice === undefined || !Number.isFinite(input.currentOtherVariablePrice) || input.currentOtherVariablePrice < 0) {
      warnings.push("Inserisci gli altri costi variabili attuali in €/kWh, scrivendo 0 se assenti.");
    }
    if (monthConsumptions.some(({ consumption }) => [consumption.f1, consumption.f2, consumption.f3].some(value => !Number.isFinite(value) || value < 0))) {
      warnings.push("I consumi per fascia della bolletta attuale devono essere numeri non negativi.");
    }
    const priceFactor = input.currentFixedPricesIncludeLosses === false ? lossFactor : 1;
    currentBandCosts = {
      f1: monthConsumptions.reduce((sum, { consumption }) => sum + consumption.f1 * (prices.f1 ?? 0) * priceFactor, 0),
      f2: monthConsumptions.reduce((sum, { consumption }) => sum + consumption.f2 * (prices.f2 ?? 0) * priceFactor, 0),
      f3: monthConsumptions.reduce((sum, { consumption }) => sum + consumption.f3 * (prices.f3 ?? 0) * priceFactor, 0),
      // Importo unitario già comprensivo delle perdite applicabili: non maggiorarlo di nuovo.
      other: totalConsumption * (input.currentOtherVariablePrice ?? 0)
    };
  }
  const currentSpend = currentBandCosts
    ? currentBandCosts.f1 + currentBandCosts.f2 + currentBandCosts.f3 + currentBandCosts.other
    : input.currentSpend > 0 ? input.currentSpend : input.currentAveragePrice * totalConsumption;
  const effectiveAveragePrice = totalConsumption > 0 ? currentSpend / totalConsumption : input.currentAveragePrice;
  const currentSpread =
    totalConsumption > 0 ? (currentSpend - marketCost) / (totalConsumption * lossFactor) : 0;
  const averageMonthlyConsumption = totalConsumption / periodCount;
  const annualConsumption = averageMonthlyConsumption * 12;
  const offers = selectableQuoteOffers("luce", catalog).filter((offer) => offer.customerType === input.customerType);
  const offerToSelect = selectedOffer(offers, input.selectedOfferCode, input.customerType);
  const results = offers.map((offer) => {
    const fixed = offer.pricingType === "fixed";
    const losses = lightLossesForOffer(offer);
    // Le CTE Alperia riportano dispacciamento e capacità, entrambi su consumi con perdite.
    const offerMarket = periodMarketCost(losses, offer.alperia ? 0 : LIGHT_IMBALANCE);
    const alperia = offer.alperia;
    const alperiaNotices = alperia ? alperiaQuoteNotices(offer, input.quoteDate, annualConsumption) : undefined;
    const fallbackSpreads = alperia?.indexedFallbackSpreads;
    const quartHourly = Boolean(fallbackSpreads) && input.lightHourlyMeter === true;
    const usesBands = input.lightConsumptionMode === "fasce";
    const spread = fallbackSpreads && !quartHourly ? (usesBands ? fallbackSpreads.bands : fallbackSpreads.mono) : offer.spread;
    if (quartHourly) {
      alperiaNotices?.push(`Stima quartoraria con PUN mensile ${usesBands ? "per fasce" : "monorario"}, secondo i consumi inseriti.`);
    }
    const commercialPerKwh = alperia?.commercialPerKwh ?? 0;
    if (commercialPerKwh) alperiaNotices?.push(`La quota consumi include la CVS variabile di ${commercialPerKwh.toLocaleString("it-IT", { maximumFractionDigits: 6 })} €/kWh.`);
    const met = offer.met ? calculateMetOffer(offer, input, monthConsumptions, variables, lossFactor, annualConsumption) : undefined;
    const issues = [...(met?.issues ?? [])];
    if (!met && offer.requiresBands && (input.lightConsumptionMode !== "fasce" || input.lightBandsComplete === false)) {
      issues.push("Compila i consumi F1, F2 e F3 per questa tariffa.");
    }
    if (!met && offer.requiresBands && monthConsumptions.some(item =>
      [item.consumption.f1, item.consumption.f2, item.consumption.f3].some(value => !Number.isFinite(value) || value < 0))) {
      issues.push("I consumi delle tre fasce devono essere numeri non negativi.");
    }
    const pcv = offer.met ? metMonthlyPcv(offer, annualConsumption) : offer.pcv;
    const bandPrices = offer.fixedPrices && (!alperia || usesBands) ? offer.fixedPrices : undefined;
    const monthlyFixedKwh = alperia?.monthlyFixedKwh;
    const mixedEnergyCost = monthlyFixedKwh ? monthMarketValues.reduce((sum, { consumption, punMono }) => {
      const fixedKwh = Math.min(consumption.total, monthlyFixedKwh);
      const fixedPrice = (offer.fixedPrice ?? 0) * (losses.fixedPrice ? lossFactor : 1);
      const indexPrice = punMono * (losses.punMono ? lossFactor : 1) + spread * (losses.spread ? lossFactor : 1);
      return sum + fixedKwh * fixedPrice + (consumption.total - fixedKwh) * indexPrice;
    }, 0) : undefined;
    const quotaConsumi = met ? met.quotaConsumi : mixedEnergyCost !== undefined
      ? mixedEnergyCost + offerMarket.marketCost - offerMarket.punPeriodCost + totalConsumption * commercialPerKwh : (fixed
      ? (bandPrices ? monthConsumptions.reduce((sum, item) => sum +
          item.consumption.f1 * bandPrices.f1 + item.consumption.f2 * bandPrices.f2 + item.consumption.f3 * bandPrices.f3, 0)
          : totalConsumption * (offer.fixedPrice ?? 0)) * (losses.fixedPrice ? lossFactor : 1) + offerMarket.marketCost - offerMarket.punPeriodCost
      : offerMarket.marketCost + totalConsumption * (losses.spread ? lossFactor : 1) * spread) + totalConsumption * commercialPerKwh;
    // Le quote consumi includono già le perdite previste per ogni componente.
    // Annualizzare la differenza in euro, senza rimuovere di nuovo quelle perdite.
    const annualDifference =
      (met ? met.annualConsumptionCost - currentSpend / (totalConsumption || 1) * annualConsumption :
        ((quotaConsumi - currentSpend) / (totalConsumption || 1)) * annualConsumption) +
      (pcv - input.currentPcv) * 12;
    const commission = offer.met ? metCommission(offer, annualConsumption) : undefined;
    const agencyCommission = offer.met ? commission ?? 0 : alperia ? offer.fixedAgencyCommission ?? 0 :
      offer.fixedAgencyCommission ?? (offer.pcv * 12 * (offer.commissionRate ?? AGENCY_RATE) +
      Math.max(0, (fixed ? 0 : offer.spread) - (offer.commissionBaseSpread ?? LIGHT_COMMISSION_BASE_SPREAD)) * annualConsumption * (offer.commissionRate ?? AGENCY_RATE));

    return {
      code: offer.code,
      offerName: offer.offerEasy,
      customerType: offer.customerType,
      pcv,
      spread,
      pricingType: offer.pricingType ?? "variable",
      fixedPrice: offer.fixedPrice,
      quotaConsumi,
      annualDifference: round2(annualDifference),
      annualSaving: round2(-annualDifference),
      agencyCommission: round2(agencyCommission),
      lightLosses: losses,
      priceLabel: alperia ? alperiaPriceLabel(offer, lossFactor, input.lightConsumptionMode, spread)
        : met?.priceLabel ?? (offer.fixedPrices ? offerPriceLabel(offer, lossFactor) : undefined),
      available: issues.length === 0,
      issues: [...new Set(issues)],
      notices: alperiaNotices ?? met?.notices,
      requiresBands: offer.requiresBands,
      commissionKnown: offer.met ? commission !== undefined : !alperia || offer.fixedAgencyCommission !== undefined,
      selected: offer.code === offerToSelect?.code
    };
  });

  const selectedResult = results.find((offer) => offer.selected);
  warnings.push(...(selectedResult?.issues ?? []));
  return {
    ready: totalConsumption > 0 && currentSpend > 0 && offers.length > 0 && warnings.length === 0,
    warnings: [...new Set(warnings)],
    source: {
      currentAveragePrice: effectiveAveragePrice,
      currentSpend: round2(currentSpend),
      currentSpread,
      currentPcv: input.currentPcv,
      totalConsumption,
      averageMonthlyConsumption,
      annualConsumption,
      periodCount,
      ...(currentBandCosts ? { currentBandCosts: {
        f1: round2(currentBandCosts.f1), f2: round2(currentBandCosts.f2),
        f3: round2(currentBandCosts.f3), other: round2(currentBandCosts.other)
      } } : {})
    },
    selectedOffer: results.find((offer) => offer.selected),
    offers: results
  };
}

function calculateGasQuote(input: EnergyQuoteInput, variables: MarketVariable[], catalog: OfferCatalogItem[]) {
  const warnings: string[] = [];
  const hasAnnualConsumption = input.gasAnnualConsumption > 0;

  if (!hasAnnualConsumption) {
    warnings.push("Inserisci il consumo annuo gas. Se non lo conosci, usa 300 Smc.");
  }

  const months = activeMonths(input);
  const monthConsumptions = months
    .map((monthKey, index) => ({
      monthKey,
      consumption: index === 0 ? input.consumptionMonth1 : input.consumptionMonth2
    }))
    .filter((item) => item.consumption > 0);
  const totalConsumption = monthConsumptions.reduce((sum, item) => sum + item.consumption, 0);
  const periodCount = monthConsumptions.length || 1;
  const psvCost = monthConsumptions.reduce(
    (sum, item) => sum + item.consumption * marketValue(variables, "psv", item.monthKey, warnings),
    0
  );
  const currentSpend =
    input.currentSpend > 0 ? input.currentSpend : input.currentAveragePrice * totalConsumption;
  const effectiveAveragePrice = totalConsumption > 0 ? currentSpend / totalConsumption : input.currentAveragePrice;
  const weightedPsv = totalConsumption > 0 ? psvCost / totalConsumption : 0;
  const currentSpread = effectiveAveragePrice - weightedPsv - GAS_SYSTEM_OFFSET;
  const averageMonthlyConsumption = totalConsumption / periodCount;
  const annualConsumption = hasAnnualConsumption ? input.gasAnnualConsumption : 0;
  const offers = selectableQuoteOffers("gas", catalog).filter((offer) => offer.customerType === input.customerType);
  const offerToSelect = selectedOffer(offers, input.selectedOfferCode, input.customerType);
  const results = offers.map((offer) => {
    const fixed = offer.pricingType === "fixed";
    const met = offer.met ? calculateMetOffer(offer, input, monthConsumptions.map(item => ({ monthKey: item.monthKey, consumption: { total: item.consumption } })), variables, 1, annualConsumption) : undefined;
    const pcv = offer.met ? metMonthlyPcv(offer, annualConsumption) : offer.pcv;
    const effectiveSpread = fixed ? (offer.fixedPrice ?? 0) - weightedPsv : offer.spread;
    const alperia = offer.alperia;
    const alperiaNotices = alperia ? alperiaQuoteNotices(offer, input.quoteDate, annualConsumption) : undefined;
    const pcs = input.gasPcs ?? 0.03852;
    const validPcs = Number.isFinite(pcs) && pcs > 0;
    const issues = alperia ? (validPcs ? [] : ["Inserisci un PCS gas positivo in GJ/Smc."]) : met?.issues;
    if (pcs === 0.03852) alperiaNotices?.push("PCS al riferimento CTE di 0,03852 GJ/Smc. Verifica il valore in bolletta.");
    const alperiaPrice = alperia ? alperiaGasPrice(offer, weightedPsv, validPcs ? pcs : 0.03852) : undefined;
    const annualDifference = alperiaPrice !== undefined
      ? (alperiaPrice - effectiveAveragePrice) * annualConsumption + (pcv - input.currentPcv) * 12
      : met
      ? met.annualConsumptionCost - currentSpend / (totalConsumption || 1) * annualConsumption + (pcv - input.currentPcv) * 12
      : input.calculationModel === "catalog_fixed"
      ? ((fixed ? offer.fixedPrice ?? 0 : weightedPsv + offer.spread) - effectiveAveragePrice) * annualConsumption + (offer.pcv - input.currentPcv) * 12
      : (effectiveSpread - currentSpread) * annualConsumption + (offer.pcv - input.currentPcv) * 12;
    const commission = offer.met ? metCommission(offer, annualConsumption) : undefined;
    const agencyCommission = offer.met ? commission ?? 0 : alperia ? offer.fixedAgencyCommission ?? 0 :
      offer.fixedAgencyCommission ?? (offer.pcv * 12 * (offer.commissionRate ?? AGENCY_RATE) +
      Math.max(0, (fixed ? 0 : offer.spread) - (offer.commissionBaseSpread ?? GAS_COMMISSION_BASE_SPREAD)) * annualConsumption * (offer.commissionRate ?? AGENCY_RATE));

    return {
      code: offer.code,
      offerName: offer.offerEasy,
      customerType: offer.customerType,
      pcv,
      spread: offer.spread,
      pricingType: offer.pricingType ?? "variable",
      fixedPrice: offer.fixedPrice,
      quotaConsumi: alperiaPrice !== undefined ? totalConsumption * alperiaPrice : met ? met.quotaConsumi : fixed ? totalConsumption * (offer.fixedPrice ?? 0) : psvCost + totalConsumption * offer.spread,
      annualDifference: round2(annualDifference),
      annualSaving: round2(-annualDifference),
      agencyCommission: round2(agencyCommission),
      priceLabel: alperia ? alperiaPriceLabel(offer) : met?.priceLabel,
      available: !issues?.length,
      issues,
      notices: alperiaNotices ?? met?.notices,
      commissionKnown: offer.met ? commission !== undefined : !alperia || offer.fixedAgencyCommission !== undefined,
      selected: offer.code === offerToSelect?.code
    };
  });

  const selectedResult = results.find((offer) => offer.selected);
  warnings.push(...(selectedResult?.issues ?? []));
  return {
    ready: totalConsumption > 0 && currentSpend > 0 && offers.length > 0 && warnings.length === 0,
    warnings: [...new Set(warnings)],
    source: {
      currentAveragePrice: effectiveAveragePrice,
      currentSpend: round2(currentSpend),
      currentSpread,
      currentPcv: input.currentPcv,
      totalConsumption,
      averageMonthlyConsumption,
      annualConsumption,
      periodCount
    },
    selectedOffer: results.find((offer) => offer.selected),
    offers: results
  };
}

export function calculateEnergyQuote(
  input: EnergyQuoteInput,
  variables: MarketVariable[],
  catalog: OfferCatalogItem[] = defaultQuoteOffers()
): EnergyQuoteCalculation {
  if (input.calculationModel === "fixed_excel") return calculateFixedExcelQuote(input);
  // La stessa selezione si applica alla schermata e al ricalcolo lato server.
  const offers = input.calculationModel === "catalog_fixed"
    ? catalog.filter(offer => offer.pricingType === "fixed")
    : input.calculationModel === "catalog"
    ? catalog.filter(offer => offer.pricingType !== "fixed")
    : catalog;
  return input.commodity === "gas"
    ? calculateGasQuote(input, variables, offers)
    : calculateLightQuote(input, variables, offers);
}

export function defaultEnergyQuoteInput(input?: Partial<EnergyQuoteInput>): EnergyQuoteInput {
  return {
    calculationModel: input?.calculationModel,
    excelCurrentMonoPrice: input?.excelCurrentMonoPrice,
    excelCurrentF1Price: input?.excelCurrentF1Price,
    excelCurrentF2Price: input?.excelCurrentF2Price,
    excelCurrentF3Price: input?.excelCurrentF3Price,
    excelConsumptionF1: input?.excelConsumptionF1,
    excelConsumptionF2: input?.excelConsumptionF2,
    excelConsumptionF3: input?.excelConsumptionF3,
    excelMonoConsumption: input?.excelMonoConsumption,
    quoteDate: input?.quoteDate ?? new Date().toISOString().slice(0, 10),
    sourceId: input?.sourceId,
    firstName: input?.firstName ?? "",
    lastName: input?.lastName ?? "",
    phone: input?.phone ?? "",
    commodity: input?.commodity ?? "luce",
    customerType: input?.customerType ?? "RES",
    selectedOfferCode: input?.selectedOfferCode,
    cteZone: input?.cteZone,
    monthKey: input?.monthKey ?? "",
    secondMonthKey: input?.secondMonthKey ?? "",
    currentAveragePrice: safeNumber(input?.currentAveragePrice ?? 0),
    currentSpend: safeNumber(input?.currentSpend ?? 0),
    currentPcv: safeNumber(input?.currentPcv ?? 0),
    currentLightPricing: input?.currentLightPricing,
    currentFixedF1Price: input?.currentFixedF1Price,
    currentFixedF2Price: input?.currentFixedF2Price,
    currentFixedF3Price: input?.currentFixedF3Price,
    currentFixedPricesIncludeLosses: input?.currentFixedPricesIncludeLosses,
    currentOtherVariablePrice: input?.currentOtherVariablePrice,
    lightConsumptionMode: input?.lightConsumptionMode ?? "totale",
    lightLossMode: input?.lightLossMode ?? "bassa",
    consumptionMonth1: safeNumber(input?.consumptionMonth1 ?? 0),
    consumptionMonth2: safeNumber(input?.consumptionMonth2 ?? 0),
    f1Month1: safeNumber(input?.f1Month1 ?? 0),
    f2Month1: safeNumber(input?.f2Month1 ?? 0),
    f3Month1: safeNumber(input?.f3Month1 ?? 0),
    f1Month2: safeNumber(input?.f1Month2 ?? 0),
    f2Month2: safeNumber(input?.f2Month2 ?? 0),
    f3Month2: safeNumber(input?.f3Month2 ?? 0),
    gasAnnualConsumption: safeNumber(input?.gasAnnualConsumption ?? 0),
    gasPcs: safeNumber(input?.gasPcs ?? 0.03852),
    supplyStartDate: input?.supplyStartDate,
    cerMember: input?.cerMember ?? false,
    lightBandsComplete: input?.lightBandsComplete,
    lightHourlyMeter: input?.lightHourlyMeter ?? true
  };
}
