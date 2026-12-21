import * as catalog from "../../data/cte-contracts.json";
import type { OfferCatalogItem } from "./offers";
import type { EnergyQuote, QuoteCteAttachment } from "./types";

export type CteProvider = QuoteCteAttachment["provider"];
type CteDocument = { file: string; zone?: string; zoneCode?: string };
type CteVersion = QuoteCteAttachment & { code: string; validFrom?: string; validUntil?: string; zoneCode?: string };
export type CteOffer = {
  code: string;
  provider: "alperia" | "met";
  name: string;
  audience: string;
  commodity: string;
  price: string;
  validFrom: string;
  validUntil?: string;
  documents: CteDocument[];
  enrollmentForm?: string;
};

type CteCatalog = {
  offers: CteOffer[];
  contracts: { provider: "alperia" | "met"; audience: string; name: string; file: string }[];
  history: CteVersion[];
};
export const cteCatalog = catalog as CteCatalog;

type CteQuote = Pick<EnergyQuote, "selectedOfferCode" | "quoteDate" | "inputSnapshot"> &
  Partial<Pick<EnergyQuote, "createdAt" | "updatedAt">>;

const archive: CteVersion[] = [
  ...cteCatalog.offers.flatMap((offer) => offer.documents.map((document) => ({
    ...document, provider: offer.provider, code: offer.code, validFrom: offer.validFrom, validUntil: offer.validUntil,
  }))),
  ...cteCatalog.history
];

export function cteAssetId(provider: CteProvider, file: string) {
  return encodeURIComponent(`${provider}/${file}`);
}

const attachmentFiles = new Set(archive.map(({ provider, file }) => cteAssetId(provider, file)));

export const cteAssets = [
  ...archive,
  ...cteCatalog.contracts,
  ...cteCatalog.offers.flatMap(({ provider, enrollmentForm }) => enrollmentForm ? [{ provider, file: enrollmentForm }] : [])
];

export function hasQuoteCte(attachment?: QuoteCteAttachment) {
  return Boolean(attachment && attachmentFiles.has(cteAssetId(attachment.provider, attachment.file)));
}

export function cteZonesForOffer(code?: string) {
  return cteCatalog.offers.find((offer) => offer.code === code)?.documents.flatMap((document) =>
    document.zoneCode && document.zone ? [{ code: document.zoneCode, name: document.zone }] : []
  ) ?? [];
}

export function savedQuoteCteZone(quote: Pick<EnergyQuote, "selectedOfferCode" | "cteAttachment">) {
  const attachment = quote.cteAttachment;
  if (!attachment) return undefined;
  return archive.find((document) => document.code === quote.selectedOfferCode &&
    document.provider === attachment.provider && document.file === attachment.file)?.zoneCode;
}

export function findQuoteCte(quote: CteQuote, tariff?: OfferCatalogItem, supplyZone = quote.inputSnapshot?.cteZone): QuoteCteAttachment | undefined {
  const versions = archive.filter((document) => document.code === quote.selectedOfferCode &&
    (!document.zoneCode || document.zoneCode === supplyZone));
  const source = tariff?.met?.sourceFile ?? tariff?.alperia?.sourceFile;
  const captureDate = (quote.updatedAt ?? quote.createdAt)?.slice(0, 10) ?? quote.quoteDate;
  const named = source ? versions.filter((document) => {
    const requestedFile = document.zoneCode ? source.replace(/_[A-Z]{3}\.pdf$/, `_${document.zoneCode}.pdf`) : source;
    return document.file.endsWith(`/${requestedFile}`);
  }) : [];
  const candidates = named.length ? named : versions.filter((document) => !document.validFrom || document.validFrom <= captureDate);
  const dated = candidates.filter((document) => (!document.validFrom || document.validFrom <= quote.quoteDate) &&
    (!document.validUntil || quote.quoteDate <= document.validUntil));
  const match = named.length === 1 ? named[0] : dated.length === 1 ? dated[0] : undefined;
  return match && { provider: match.provider, file: match.file };
}

export function resolveQuoteCte(quote: CteQuote & { cteAttachment?: QuoteCteAttachment }) {
  return quote.cteAttachment ?? findQuoteCte(quote);
}
