import type { Commodity } from "./types";

export function normalizePodPdr(value: string) {
  const normalized = value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();

  if (/^\d+$/.test(normalized)) {
    return normalized.replace(/^0+/, "") || "0";
  }

  return normalized;
}

export function detectCommodity(podPdr: string): Commodity {
  const normalized = normalizePodPdr(podPdr);

  if (normalized.startsWith("IT")) {
    return "luce";
  }

  if (/^\d{8,20}$/.test(normalized)) {
    return "gas";
  }

  return "non_definito";
}

export function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(new Date(value));
}

export function formatEuro(value: number) {
  return new Intl.NumberFormat("it-IT", {
    style: "currency",
    currency: "EUR"
  }).format(value);
}

export function parseEuro(value: string) {
  const normalized = value.replace(/\./g, "").replace(",", ".").replace(/[^0-9.-]/g, "");
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

// Prezzi unitari del preventivo: accetta sia virgola sia punto decimale,
// distinguendo un campo mancante da uno zero dichiarato e da un valore errato.
export function parseQuoteUnitPrice(value: string): number | undefined {
  let normalized = value.trim().replace(/[€\s]/g, "");
  if (!normalized) return undefined;
  if (normalized.includes(",")) normalized = normalized.replace(/\./g, "").replace(",", ".");
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return Number.NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function supplyAddressLines(address: string | undefined) {
  const value = address?.trim();
  if (!value) return [];

  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const postalAddress = value.match(/^(.+?)[,;\s]+(\d{5}[,\s]+\p{L}.*)$/su);
  const localitySeparator = Math.max(value.lastIndexOf(","), value.lastIndexOf(";"));
  const locality = value.slice(localitySeparator + 1).trim();

  const [street, city] = lines.length > 1
    ? [lines[0], lines.slice(1).join(" ")]
    : postalAddress
      ? [postalAddress[1], postalAddress[2]]
      : localitySeparator > 0 && /\p{L}/u.test(locality)
        ? [value.slice(0, localitySeparator), locality]
        : [value];
  if (!city) return [street];
  return [
    street.replace(/[,;]\s*$/, "").trim(),
    city.trim().replace(/^(\d{5})[,;]\s*/, "$1 ").replace(/,?\s*\(([A-Z]{2})\)$/i, " $1")
  ];
}
