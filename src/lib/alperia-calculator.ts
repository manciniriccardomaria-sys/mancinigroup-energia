import { lightLossesForOffer, type OfferCatalogItem } from "./offers";

function price(value: number) {
  return value.toLocaleString("it-IT", { maximumFractionDigits: 6 });
}

function contractDate(date: string) {
  return date.split("-").reverse().join("/");
}

export function alperiaQuoteNotices(offer: OfferCatalogItem, quoteDate: string, annualConsumption: number) {
  const terms = offer.alperia!;
  const outsideValidity = quoteDate && (quoteDate < terms.validFrom || quoteDate > terms.validThrough);
  const notices = [outsideValidity
    ? `Data del preventivo fuori dal periodo di sottoscrizione (dal ${contractDate(terms.validFrom)} al ${contractDate(terms.validThrough)}).`
    : `Sottoscrizione fino al ${contractDate(terms.validThrough)}.`];
  if (terms.annualLimitExclusive !== undefined && annualConsumption >= terms.annualLimitExclusive) {
    const unit = offer.commodity === "luce" ? "kWh" : "Smc";
    notices.push(`Consumo annuo fuori soglia. L’offerta è sottoscrivibile sotto ${price(terms.annualLimitExclusive)} ${unit} annui.`);
  }

  if (terms.fixedMonths) {
    const index = offer.fixedPrices ? "PUN per fasce" : "PUN mensile";
    const fixedPortion = terms.monthlyFixedKwh ? ` fino a ${price(terms.monthlyFixedKwh)} kWh/mese` : "";
    notices.push(`Prezzo fisso${fixedPortion} per ${terms.fixedMonths} mesi, poi ${index} con perdite + ${price(terms.renewalSpread ?? 0)} €/kWh.`);
  }
  if (terms.indexedRenewal) {
    const { afterMonths, spread, fallbackSpread } = terms.indexedRenewal;
    notices.push(offer.commodity === "gas"
      ? `Dal mese ${afterMonths + 1} lo spread PSV passa a ${price(spread)} €/Smc. La stima riguarda i primi 12 mesi.`
      : `Dal mese ${afterMonths + 1} lo spread PUN passa a ${price(spread)} €/kWh quartorario o ${price(fallbackSpread ?? spread)} €/kWh sugli altri misuratori. La stima riguarda i primi 12 mesi.`);
  }
  if (terms.eligibilityNotice) notices.push(terms.eligibilityNotice);
  if (terms.earlyExitNotice) notices.push(terms.earlyExitNotice);
  return notices;
}

export function alperiaGasPrice(offer: OfferCatalogItem, psv: number, pcs: number) {
  const { gasQac = 0, gasCarbon = 0 } = offer.alperia!;
  return (psv + offer.spread + gasQac) * (pcs / 0.03852) + gasCarbon;
}

export function alperiaPriceLabel(offer: OfferCatalogItem, lossFactor = 1.1, mode?: "fasce" | "totale", spread = offer.spread) {
  const terms = offer.alperia!;
  if (offer.commodity === "gas") {
    const components = [`PSV + ${price(offer.spread)}`];
    if (terms.gasQac) components.push(`${price(terms.gasQac)} QAC`);
    if (terms.gasCarbon) components.push(`${price(terms.gasCarbon)} CO₂`);
    return `${components.join(" + ")} €/Smc`;
  }

  const losses = lightLossesForOffer(offer);
  if (terms.monthlyFixedKwh) {
    const fixedPrice = (offer.fixedPrice ?? 0) * (losses.fixedPrice ? lossFactor : 1);
    const indexSpread = spread * (losses.spread ? lossFactor : 1);
    return `Misto: ${price(fixedPrice)} €/kWh fino a ${price(terms.monthlyFixedKwh)} kWh/mese, PUN + ${price(indexSpread)} €/kWh oltre`;
  }
  if (offer.pricingType === "fixed") {
    const fixed = (value: number) => price(value * (losses.fixedPrice ? lossFactor : 1));
    const mono = fixed(offer.fixedPrice ?? 0);
    if (!offer.fixedPrices || mode === "totale") return `${mono} €/kWh monorario`;
    const bands = Object.entries(offer.fixedPrices).map(([band, value]) => `${band.toUpperCase()} ${fixed(value)}`);
    if (!mode) bands.push(`mono ${mono}`);
    return `${bands.join(" · ")} €/kWh`;
  }

  const indexed = (value: number) => price(value * (losses.spread ? lossFactor : 1));
  if (mode || !terms.indexedFallbackSpreads) return `PUN + ${indexed(spread)} €/kWh`;
  const { bands, mono } = terms.indexedFallbackSpreads;
  return `PUN + ${indexed(spread)} quartorario · ${indexed(bands)} fasce · ${indexed(mono)} mono (€/kWh)`;
}
