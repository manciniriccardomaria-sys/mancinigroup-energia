import { calculateEnergyQuote, defaultEnergyQuoteInput, type EnergyQuoteInput, type QuoteOfferResult } from "./quote-calculator";
import type { ParsedBill } from "./quote-bill-parser";
import type { StoreData } from "./types";

type Catalog = Pick<StoreData, "managedOffers" | "marketVariables">;

export function chooseBillOffer(input: EnergyQuoteInput, offer: QuoteOfferResult): EnergyQuoteInput {
  return { ...input, calculationModel: offer.pricingType === "fixed" ? "catalog_fixed" : "catalog", selectedOfferCode: offer.code };
}

export function importBill(bill: ParsedBill, previous: EnergyQuoteInput, monthOptions: string[]) {
  if (bill.months.some(m => !monthOptions.includes(m.key))) {
    throw new Error("Periodo fuori dai 12 mesi disponibili. Carica una bolletta più recente o verifica la data del preventivo in modalità manuale.");
  }
  const [first, second] = bill.months;
  const hasBands = Boolean(first?.bands && (!second || second.bands));
  const input = defaultEnergyQuoteInput({
    firstName: previous.firstName, lastName: previous.lastName, phone: previous.phone,
    quoteDate: previous.quoteDate, sourceId: previous.sourceId,
    commodity: bill.commodity, customerType: bill.customerType ?? previous.customerType,
    calculationModel: "catalog", monthKey: first?.key ?? "", secondMonthKey: second?.key ?? "",
    currentAveragePrice: bill.price, currentPcv: bill.pcv, currentLightPricing: "average",
    lightLossMode: bill.lightLossMode, lightConsumptionMode: hasBands ? "fasce" : "totale",
    lightBandsComplete: hasBands, gasAnnualConsumption: bill.annual, gasPcs: bill.pcs,
    consumptionMonth1: first?.total, consumptionMonth2: second?.total,
    f1Month1: first?.bands?.[0], f2Month1: first?.bands?.[1], f3Month1: first?.bands?.[2],
    f1Month2: second?.bands?.[0], f2Month2: second?.bands?.[1], f3Month2: second?.bands?.[2]
  });
  // Lo zero esplicito deve restare distinguibile da un campo non letto.
  const numbers: Partial<Record<keyof EnergyQuoteInput, string>> = {};
  if (bill.pcv === 0) numbers.currentPcv = "0";
  for (const [i, m] of bill.months.entries()) {
    if (m.total === 0) numbers[i ? "consumptionMonth2" : "consumptionMonth1"] = "0";
    if (m.bands) for (const band of [1, 2, 3] as const) {
      numbers[`f${band}Month${i ? 2 : 1}`] = String(m.bands[band - 1]).replace(".", ",");
    }
  }
  return { input, numbers };
}

export function missingBillFields(input: EnergyQuoteInput, profileConfirmed: boolean, pcv: string, bandsComplete: boolean) {
  const missing: string[] = [];
  if (!profileConfirmed) missing.push("tipo cliente");
  if (!input.monthKey || input.monthKey === input.secondMonthKey) missing.push("periodo");
  if (!/^\d+(?:,\d+)?$/.test(pcv.trim())) missing.push("quota fissa mensile");
  const fixedBands = input.commodity === "luce" && input.currentLightPricing === "fixed_bands";
  if (!fixedBands && !(input.currentAveragePrice > 0)) missing.push("quota consumi");
  if (input.commodity === "luce" && (input.lightConsumptionMode === "fasce" || fixedBands)) {
    if (!bandsComplete) missing.push("fasce F1, F2 e F3");
  } else {
    if (!(input.consumptionMonth1 > 0)) missing.push("consumo mese 1");
    if (input.secondMonthKey && !(input.consumptionMonth2 > 0)) missing.push("consumo mese 2");
  }
  if (input.commodity === "gas" && !(input.gasAnnualConsumption > 0)) missing.push("consumo annuo gas");
  return missing;
}

// Senza filtro di prezzo il calcolatore ufficiale confronta insieme fisso e variabile.
export function rankBillOffers(input: EnergyQuoteInput, { managedOffers, marketVariables }: Catalog) {
  const all = { ...input, calculationModel: undefined, selectedOfferCode: undefined };
  const calculation = calculateEnergyQuote(all, marketVariables, managedOffers);
  const annual = calculation.source.annualConsumption;
  const available = calculation.offers.filter(offer => {
    const item = managedOffers.find(o => o.code === offer.code);
    if (!item || item.active === false || item.commodity !== input.commodity || item.customerType !== input.customerType ||
        offer.available === false || offer.tariffKnown === false || offer.quotaConsumiKnown === false ||
        !Number.isFinite(offer.annualSaving) || (input.currentPcv === 0 && offer.pricingType !== "fixed" && input.currentLightPricing !== "fixed_bands")) return false;
    const terms = item.alperia;
    if (terms?.validFrom && input.quoteDate < terms.validFrom || terms?.validThrough && input.quoteDate > terms.validThrough) return false;
    if (terms && "annualLimitExclusive" in terms && typeof terms.annualLimitExclusive === "number" && annual >= terms.annualLimitExclusive) return false;
    if (item.met?.minAnnualConsumption !== undefined && annual < item.met.minAnnualConsumption) return false;
    if (item.met?.maxAnnualConsumption !== undefined && annual > item.met.maxAnnualConsumption) return false;
    return true;
  }).sort((a, b) => b.annualSaving - a.annualSaving);
  if (!available.length) return { offers: [], message: "Nessuna offerta compatibile con i dati inseriti." };
  // Il primo elemento del catalogo può avere requisiti aggiuntivi. Verifica la prima offerta idonea.
  const checked = calculateEnergyQuote(chooseBillOffer(input, available[0]), marketVariables, managedOffers);
  if (!checked.ready || !input.quoteDate) return { offers: [], message: "Verifica i dati e gli indici del periodo prima di confrontare le offerte." };
  const offers = available.filter(o => o.annualSaving > 0).slice(0, 3);
  return { offers, message: offers.length ? "" : "Nessuna offerta compatibile offre un risparmio annuo stimato." };
}
