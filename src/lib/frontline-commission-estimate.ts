import {
  defaultAgencyScenario, estimateAgencyCommission, resolveAlperiaAgencyOffer, resolveMetAgencyOffer,
  type AgencyOffer,
} from "./agency-commissions";
import { isAlperiaOffer, isMetOffer, type ManagedOffer } from "./offers";

function businessGettone(agency: number) {
  const agencyCents = Math.round(agency * 100);
  const increments = Math.floor(agencyCents * 30 / 100 / 500);
  return agency < 30 ? 0 : Math.min(100, increments * 5);
}

function residentialGettone(agency: number) {
  if (agency >= 50) return 25;
  if (agency >= 37.5) return 20;
  if (agency >= 30) return 15;
  return agency >= 20 ? 10 : 0;
}

export function estimateFrontlineSplit(offer: AgencyOffer, annualVolume: number) {
  const estimate = estimateAgencyCommission(offer, {
    ...defaultAgencyScenario(offer.commodity), annualVolume, sepa: false,
  });
  const residential = offer.segment === "Retail" || offer.segment === "Residenziale";
  const firstGettone = residential ? residentialGettone(estimate.firstYear) : businessGettone(estimate.firstYear);
  const secondGettone = residential ? (estimate.secondYear >= 30 ? 10 : 0) : businessGettone(estimate.secondYear);
  const year = (agency: number, frontline: number) => ({
    agency, frontline, remainder: (Math.round(agency * 100) - frontline * 100) / 100,
  });
  return {
    first: year(estimate.firstYear, firstGettone),
    second: year(estimate.secondYear, secondGettone),
    warnings: estimate.warnings,
  };
}

export function activeFrontlineOffers(tariffs: ManagedOffer[], catalog: AgencyOffer[], date: string) {
  return tariffs.flatMap<{ tariff: ManagedOffer; supplier: "Alperia" | "MET"; offer?: AgencyOffer }>(tariff => {
    if (!tariff.active) return [];
    if (isAlperiaOffer(tariff)) {
      const { validFrom, validThrough } = tariff.alperia ?? {};
      if ((validFrom && date < validFrom) || (validThrough && date > validThrough)) return [];
      return [{ tariff, supplier: "Alperia", offer: resolveAlperiaAgencyOffer(tariff, catalog) }];
    }
    if (!isMetOffer(tariff)) return [];
    return [{ tariff, supplier: "MET", offer: resolveMetAgencyOffer(tariff, catalog) }];
  });
}

export function defaultFrontlineVolume(tariff: ManagedOffer, offer?: AgencyOffer) {
  const residential = tariff.customerType === "RES";
  const base = tariff.commodity === "luce" ? (residential ? 2700 : 30000) : (residential ? 1000 : 5000);
  return Math.max(base, tariff.met?.minAnnualConsumption ?? 0, offer?.kind === "met-volume" ? offer.minimum : 0);
}
