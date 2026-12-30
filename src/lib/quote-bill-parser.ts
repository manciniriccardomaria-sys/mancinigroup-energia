import type { LightLossMode, QuoteCommodity, QuoteCustomerType } from "./quote-calculator";

type Bands = [number, number, number];
type Month = { key: string; total?: number; bands?: Bands };
export type ParsedBill = {
  commodity: QuoteCommodity;
  customerType?: QuoteCustomerType;
  lightLossMode?: LightLossMode;
  months: Month[];
  billed?: number;
  price?: number;
  pcv?: number;
  annual?: number;
  pcs?: number;
};

const number = String.raw`(?:0\.\d+|(?:[1-9]\d{0,2}(?:\.\d{3})+|\d+)(?:,\d+)?)`;
const monthNames = "gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre".split(" ");
const monthPattern = monthNames.map(name => name.slice(0, 3) + "(?:" + name.slice(3) + ")?").join("|");
const datePattern = String.raw`(?:\d{1,2}[/.-])?(?:\d{1,2}[/.-]20\d{2})|(?:\d{1,2} )?(?:${monthPattern})\.? ?(?:20\d{2})?`;
const periodPattern = new RegExp(String.raw`\b(?:periodo(?: di (?:riferimento|fatturazione|competenza|consumo|fornitura)| fatturato)?|consum[oi] (?:fatturat[oi]|dal)|bolletta(?: per| di)?) *[:.-]? *(?:dal? |del |dal: *)?(${datePattern})(?: *(?:al?|[-/]|e) *(${datePattern}))?\b`);
const sale = /\b(?:di cui )?(?:spesa (?:per )?(?:la )?)?vendita (?:di |dell['’] ?|del |della )?(?:l['’] ?)?(?:energia(?: elettrica)?|gas(?: naturale)?|materia (?:energia|gas))\b/;

function decimal(raw: string) {
  return Number(raw.startsWith("0.") ? raw : raw.replaceAll(".", "").replace(",", "."));
}

function unique<T>(values: T[]) {
  const set = new Set(values);
  return set.size === 1 ? values[0] : undefined;
}

function monthKey(raw: string, fallbackYear?: string) {
  const numeric = raw.match(/(\d{1,2})[/.-](20\d\d)$/);
  const month = numeric ? Number(numeric[1]) : monthNames.findIndex(name => raw.includes(name.slice(0, 3))) + 1;
  const year = raw.match(/20\d\d/)?.[0] ?? fallbackYear;
  if (month >= 1 && month <= 12 && year) return year + "-" + String(month).padStart(2, "0");
}

// Nelle fatture AGF la colonna "Mese / Importo" affianca i dati della fornitura.
// Le date di emissione e scadenza e i mesi conguagliati non sono mesi di competenza.
function competenceMonths(lines: string[]) {
  const keys = new Set<string>();
  const row = new RegExp(String.raw`\b((?:${monthPattern})\.? +20\d{2}) +-? *${number} *€`);
  let inTable = false;
  for (const line of lines) {
    if (/\bmes[ei] di competenza\b/.test(line)) inTable = true;
    if (!line || /mesi conguagliati|consumi storici|scontrino della fornitura/.test(line)) inTable = false;
    if (!inTable) continue;
    const match = line.match(row);
    const key = match && monthKey(match[1]);
    if (key) keys.add(key);
  }
  return [...keys].sort();
}

function period(lines: string[]) {
  const periods = new Set<string>();
  function addPeriod(first: string, last: string) {
    const delta = (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(last.slice(5)) - Number(first.slice(5));
    if (delta < 0 || delta > 1) throw new Error("Il periodo non è compatibile con il preventivo. Usa una bolletta di uno o due mesi.");
    periods.add(first === last ? first : first + "/" + last);
  }
  const months = competenceMonths(lines);
  if (months.length) addPeriod(months[0], months[months.length - 1]);
  for (const [i, line] of lines.entries()) {
    if (/storich|annuo|ultimi 12|indice|pun |psv |ricalcol/.test(line)) continue;
    if (!/periodo|consum|bolletta/.test(line)) continue;
    const match = (line + " " + (lines[i + 1] ?? "")).match(periodPattern);
    if (!match || match.index! >= line.length) continue;
    const last = monthKey(match[2] || match[1]);
    const first = monthKey(match[1], last?.slice(0, 4));
    if (!first || !last) continue;
    addPeriod(first, last);
  }
  if (periods.size > 1) throw new Error("Trovati periodi di fatturazione diversi. Inserisci i dati manualmente.");
  return [...periods][0]?.split("/") ?? [];
}

function identifySupply(text: string): QuoteCommodity {
  const pods = new Set(text.match(/\bit\d{3}e\d{8,9}\b/g));
  const pdrs = new Set([...text.matchAll(/\bp\.?d\.?r\.?\s*:?\s*(\d{14})\b/g)].map(m => m[1]));
  const light = pods.size > 0 || /\d *kwh\b|€ *\/ *kwh\b/.test(text);
  const gas = pdrs.size > 0 || /\d *smc\b|€ *\/ *smc\b/.test(text);
  if (pods.size + pdrs.size > 1 || (light && gas)) throw new Error("Rilevate più forniture. Usa un PDF per un solo POD o PDR.");
  if (!light && !gas) throw new Error("Fornitura non riconosciuta. Usa la bolletta PDF originale, con testo selezionabile.");
  return light ? "luce" : "gas";
}

function customerProfile(lines: string[]): QuoteCustomerType | undefined {
  const labeled: QuoteCustomerType[] = [];
  const standalone: QuoteCustomerType[] = [];
  for (const [i, line] of lines.entries()) {
    const label = /\b(?:tipologia (?:di |del |d['’])?(?:cliente|utenza|contratto|fornitura|uso)|tipo (?:di )?(?:cliente|utenza|contratto|uso)|categoria (?:di )?uso|tipo d['’]uso|uso) *[:=-]? */.exec(line);
    const value = label ? line.slice(label.index + label[0].length) || lines[i + 1] || "" : line;
    const target = label ? labeled : standalone;
    if (/^(?:altri usi|non domestic[oa]|usi diversi|(?:cliente )?business|industriale|imprese?|partita iva e altri usi)\b/.test(value)) target.push("BUS");
    else if (/^(?:cliente )?(?:domestic[oa]|residenziale)\b/.test(value) && !/condominio/.test(value)) target.push("RES");
  }
  return unique(labeled.length ? labeled : standalone);
}

function labeledQuantities(lines: string[], label: RegExp, unit: string) {
  const value = new RegExp(String.raw`^ *[:=]? *(?:di )?(${number}) *${unit}\b`);
  const numbers: number[] = [];
  for (const [i, line] of lines.entries()) {
    const match = label.exec(line);
    if (!match) continue;
    const tail = line.slice(match.index + match[0].length);
    const found = (tail + " " + (lines[i + 1] ?? "")).match(value);
    if (found) numbers.push(decimal(found[1]));
  }
  return numbers;
}

// Solo le voci di vendita dello scontrino. La riga principale include anche rete e oneri.
function sales(lines: string[], unit: string, billed: number | undefined, monthCount: number) {
  const prices: number[] = [];
  const fees: number[] = [];
  const rate = new RegExp(String.raw`(?:^|[^\d.,-])(${number}) *€ */ *(?:(?:pod|pdr|punto) */ *)?(${unit}|mese)\b`);
  const amount = new RegExp(String.raw`(?:^|[^\d.,-])(${number}) *€(?! *\/)`);
  let section = "";
  for (const [index, line] of lines.entries()) {
    if (/quota (?:per |sui )?consumi/.test(line)) section = "price";
    else if (/quota fissa/.test(line)) section = "fee";
    else if (!line || /quota potenza|totale bolletta/.test(line)) section = "";
    const label = line.match(sale) ?? line.match(/\bpcv\b|\bprezzo medio (?:di )?vendita\b/);
    if (!label) continue;
    let tail = line.slice(label.index! + label[0].length);
    const next = lines[index + 1];
    if (next && /^\d[\d.,]* *€/.test(next) && !tail.trim().replace(/^:/, "")) tail += " " + next;
    if (/rete|oneri|trasporto|[-−] *\d/.test(tail)) continue;
    const unitPrice = rate.exec(tail);
    if (unitPrice) {
      const price = decimal(unitPrice[1]);
      if (unitPrice[2] === "mese") fees.push(price);
      else if (price > 0 || billed === 0) prices.push(price);
    } else if (section && /di cui/.test(line) && !tail.includes("/") && !/\d *%/.test(tail)) {
      const total = tail.match(amount);
      if (!total) continue;
      if (section === "price" && billed) prices.push(+(decimal(total[1]) / billed).toFixed(8));
      if (section === "fee" && monthCount) fees.push(+(decimal(total[1]) / monthCount).toFixed(6));
    }
  }
  return { price: unique(prices), pcv: unique(fees) };
}

function readMonths(lines: string[], keys: string[], unit: string, billed?: number): Month[] {
  const monthLabel = new RegExp(String.raw`\b(${datePattern})\b`);
  const quantity = new RegExp(String.raw`^ *[:=-]? *(?:consum[oi](?: fatturat[oi])? *:? *)?(${number}) *${unit}\b`);
  const bandValue = new RegExp(String.raw`\bf([123]) *[:=]? *(${number})(?: *kwh\b| +(?=\d[\d.,]* *€ */ *kwh)| *(?=f[123]\b))`, "g");
  const bandRow = new RegExp([1, 2, 3].map(n => String.raw`\bconsumo f${n} *:? *(${number})(?![\d.,])`).join(" +"));
  const table = new RegExp(String.raw`^ *(${number}) +(${number}) +(${number})(?: +(${number}))? *(?:kwh)?$`);
  const months = keys.map((key): Month => {
    const totals: number[] = [];
    const bands: number[][] = [[], [], []];
    for (const [i, line] of lines.entries()) {
      if (/lettur|potenza|perdite|prezz|annuo|ricalcol/.test(line)) continue;
      const date = line.match(monthLabel);
      if (date && monthKey(date[0]) !== key) continue;
      const tail = date ? line.slice(date.index! + date[0].length) : line;
      if (date) {
        const match = tail.match(quantity);
        if (match && !/\d *€/.test(tail)) totals.push(decimal(match[1]));
      }
      if (unit !== "kwh" || (!date && keys.length > 1)) continue;
      const row = tail.match(bandRow);
      if (row && billed !== undefined && keys.length === 1) {
        bands.forEach((values, j) => values.push(decimal(row[j + 1])));
      }
      if (date && /\bf1 +f2 +f3\b/.test(lines[i - 1] ?? "") && !/lettur|prezz|\bdata\b/.test(lines[i - 1])) {
        const cells = tail.match(table);
        if (cells) {
          bands.forEach((values, j) => values.push(decimal(cells[j + 1])));
          if (cells[4]) totals.push(decimal(cells[4]));
        }
      }
      for (const match of tail.matchAll(bandValue)) bands[Number(match[1]) - 1].push(decimal(match[2]));
    }
    const parts = bands.map(unique);
    const sum = parts.every(v => v !== undefined) ? +(parts[0] + parts[1] + parts[2]).toFixed(6) : undefined;
    if (keys.length === 1 && billed !== undefined) totals.push(billed);
    if (totals.length && unique(totals) === undefined) return { key };
    const total = unique(totals) ?? sum;
    if (sum !== undefined && total !== undefined && Math.abs(sum - total) < 0.01) return { key, total, bands: parts as Bands };
    return { key, total };
  });
  if (months.length === 2 && billed !== undefined && months.every(m => m.total !== undefined)
    && Math.abs(months[0].total! + months[1].total! - billed) >= 0.01) return keys.map(key => ({ key }));
  return months;
}

export function parseQuoteBill(rawLines: string[]): ParsedBill {
  const lines = rawLines.map(s => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()
    .replace(/(\d) +([,.]) *(\d)/g, "$1$2$3").replace(/(\d[,]) +(\d)/g, "$1$2")
    .replace(/[–—]/g, "-").replace(/\beuro\b/g, "€").replace(/\bs ?m[3³]\b/g, "smc")
    .replace(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2})\b/g, "$1/$2/20$3"));
  const text = lines.join("\n");
  if (!/\d/.test(text)) throw new Error("Nessun testo leggibile. Usa il PDF originale del fornitore. Foto e scansioni non sono supportate.");
  const commodity = identifySupply(text);
  const unit = commodity === "luce" ? "kwh" : "smc";
  const keys = period(lines);
  const totals = labeledQuantities(lines, /\b(?:totale )?consum[oi] (?:total[ei] )?(?:fatturat[oi](?: nel periodo| in bolletta)?|del periodo|in bolletta|nel periodo)|\bquantità fatturata/, unit);
  const receipt = new RegExp(String.raw`^(?:quota (?:per )?consumi *)?(${number}) *${unit} *(?:(?:x|×) *)?[\d.,]+ *€ */ *${unit}\b`);
  for (const [i, line] of lines.entries()) {
    if (/quota (?:per )?consumi/.test(line) || /quota (?:per )?consumi/.test(lines[i - 1] ?? "")) {
      const row = line.match(receipt);
      if (row) totals.push(decimal(row[1]));
    }
  }
  if (new Set(totals).size > 1) throw new Error("Consumi fatturati discordanti. Verifica il periodo e inserisci i dati manualmente.");
  const billed = unique(totals);
  const months = readMonths(lines, keys, unit, billed);
  const { price, pcv } = sales(lines, unit, billed, keys.length);
  const annual = commodity === "gas" ? unique(labeledQuantities(lines, /\bconsum[oi] (?:annu[oi]|annuale|ultimi 12 mesi)(?: (?:di riferimento|stimato|aggiornato))?/, unit)) : undefined;
  if (billed === undefined && price === undefined && pcv === undefined && !months.some(m => m.total !== undefined) && annual === undefined)
    throw new Error("Dati della bolletta non riconosciuti. Carica un altro PDF o compila i campi manualmente.");
  const customerType = customerProfile(lines);
  const low = /\bbassa tensione\b|\btensione *:? *bt\b|\btensione[^\n]{0,40}\b(?:220|230|380|400) *v\b/.test(text);
  const high = /\b(?:media|alta) tensione\b|\btensione *:? *(?:mt|at)\b|\btensione[^\n]{0,40}\b[1-9]\d{0,2} *kv\b/.test(text);
  const lightLossMode = commodity === "gas" || low === high ? undefined : low ? "bassa" : "media_alta";
  const pcs = commodity === "gas" ? unique([...text.matchAll(/\b(?:p\.?c\.?s\.?|potere calorifico superiore)(?: convenzionale)?\s*[:=]?\s*(0[,.]0[34]\d{2,7})\s*(?:gj\s*\/\s*smc)?\b/g)]
    .map(m => Number(m[1].replace(",", ".")))) : undefined;
  return { commodity, customerType, lightLossMode, months, billed, price, pcv, annual, pcs };
}
