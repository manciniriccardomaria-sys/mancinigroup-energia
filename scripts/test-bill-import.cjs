const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
  }).outputText, filename);
};

const { parseQuoteBill } = require("../src/lib/quote-bill-parser.ts");
const { importBill, missingBillFields, rankBillOffers, chooseBillOffer } = require("../src/lib/quote-bill-import.ts");
const { calculateEnergyQuote, defaultEnergyQuoteInput } = require("../src/lib/quote-calculator.ts");
const { defaultQuoteOffers } = require("../src/lib/offers.ts");

const previous = defaultEnergyQuoteInput({ quoteDate: "2026-12-30", firstName: "Prova", phone: "123", sourceId: "test",
  currentSpend: 123, gasAnnualConsumption: 300, f1Month2: 99, currentFixedF1Price: 1, currentLightPricing: "fixed_bands" });
const light = [
  "Tipologia di cliente: Domestico non residente", "Tensione di alimentazione: 230 V",
  "Periodo di riferimento: dal 01/05/2026 al 31/05/2026", "Consumo fatturato: 350 kWh",
  "Quota per consumi", "350 kWh x 0,48 €/kWh 168,00 €",
  "di cui spesa per la rete e gli oneri di sistema 0,06 €/kWh 21,00 €",
  "di cui spesa per vendita energia elettrica 0,42 €/kWh 147,00 €",
  "Quota fissa", "di cui spesa per la vendita di energia elettrica 11,00 €/mese 11,00 €",
  "Totale da pagare 200,00 €", "Consumo annuo 2.800 kWh", "Valori PUN - periodo di riferimento: 01/06/2025 - 31/05/2026 (ultimi 12 mesi)",
  "Energia F1 0 0,321 €/kWh", "Energia F2 200 0,423 €/kWh", "Energia F3 150 0,405 €/kWh"
];
const months = ["2026-05", "2026-04"];
const parsed = parseQuoteBill(light);
assert.equal(parsed.customerType, "RES");
assert.equal(parsed.lightLossMode, "bassa");
assert.equal(parsed.price, .42);
assert.equal(parsed.pcv, 11);
assert.equal(parsed.billed, 350);
assert.deepEqual(parsed.months, [{ key: "2026-05", total: 350, bands: [0, 200, 150] }]);
const { input, numbers } = importBill(parsed, previous, months);
assert.equal(input.currentSpend, 0);
assert.equal(input.gasAnnualConsumption, 0);
assert.equal(input.currentFixedF1Price, undefined);
assert.equal(input.f1Month2, 0);
assert.equal(input.firstName, "Prova");
assert.equal(input.sourceId, "test");
assert.equal(input.lightConsumptionMode, "fasce");
assert.equal(numbers.f1Month1, "0");
assert.deepEqual(missingBillFields(input, true, "11", true), []);
assert.deepEqual(missingBillFields(input, false, "", true), ["tipo cliente", "quota fissa mensile"]);
assert.throws(() => importBill(parsed, previous, ["2026-06"]), /Periodo/);
assert.equal(parseQuoteBill(light.slice(1)).customerType, undefined);
assert.equal(parseQuoteBill([...light, "Tipologia cliente: altri usi"]).customerType, undefined);
assert.equal(parseQuoteBill(["Tipo cliente: Business", ...light.slice(1)]).customerType, "BUS");
assert.equal(parseQuoteBill(["Tipo cliente: domestico", "Consumo fatturato 31 Smc"]).customerType, "RES");
assert.equal(parseQuoteBill([...light, "Energia F2 210 kWh"]).months[0].bands, undefined);
assert.equal(parseQuoteBill([...light, "PCV 13 €/mese"]).pcv, undefined);
assert.equal(parseQuoteBill(light.filter(l => !l.includes("vendita"))).price, undefined);
assert.equal(parseQuoteBill(light.filter(l => !l.includes("vendita"))).pcv, undefined);
assert.throws(() => parseQuoteBill([""]), /scansioni/);
assert.throws(() => parseQuoteBill([...light, "Consumo fatturato 48 Smc"]), /più forniture/);
assert.throws(() => parseQuoteBill([...light, "POD IT001E12345678", "POD IT001E12345679"]), /più forniture/);
assert.throws(() => parseQuoteBill([...light, "Consumo fatturato 400 kWh"]), /discordanti/);
assert.throws(() => parseQuoteBill(["Periodo gennaio - marzo 2026", "Consumo fatturato 100 Smc"]), /uno o due/);

const gas = ["Tipologia cliente: Altri usi", "Periodo di fatturazione", "01/04/26 – 31/05/26",
  "Consumo fatturato 1.150 Smc", "Consumo annuo: 5.555,5 Smc", "P.C.S.: 0,03910 GJ/Smc",
  "Quota consumi", "di cui spesa per la vendita di gas naturale 1.380,00 €",
  "Quota fissa", "di cui spesa per vendita gas naturale 20,00 €"];
const partial = parseQuoteBill(gas);
assert.deepEqual(partial.months.map(m => m.total), [undefined, undefined]);
const incomplete = importBill(partial, previous, months).input;
assert.deepEqual(missingBillFields(incomplete, true, "10", true), ["consumo mese 1", "consumo mese 2"]);
const business = parseQuoteBill([...gas, "Aprile 2026 650 Smc", "Maggio 2026 500 Smc"]);
assert.equal(business.customerType, "BUS");
assert.equal(business.commodity, "gas");
assert.equal(business.annual, 5555.5);
assert.equal(business.pcs, .0391);
assert.equal(business.price, 1.2);
assert.equal(business.pcv, 10);
assert.deepEqual(business.months.map(m => m.total), [650, 500]);
assert.deepEqual(parseQuoteBill([...gas, "Aprile 2026 600 Smc", "Maggio 2026 500 Smc"]).months.map(m => m.total), [undefined, undefined]);
const gasInput = importBill(business, previous, months).input;
assert.equal(gasInput.gasPcs, .0391);
assert.equal(gasInput.consumptionMonth2, 500);

const marketVariables = months.flatMap(monthKey => Object.entries({ pun_mono: .14, pun_f1: .14, pun_f2: .16, pun_f3: .13,
  mercato_capacita: .01, dispacciamento: .01, psv: .4 }).map(([key, value]) => ({ key, monthKey, value })));
const managedOffers = defaultQuoteOffers();
const store = { managedOffers, marketVariables };
for (const base of [input, gasInput]) {
  for (const customerType of ["RES", "BUS"]) {
    const current = { ...base, customerType };
    const ranked = rankBillOffers(current, store).offers;
    assert.ok(ranked.length && ranked.length <= 3);
    for (const [i, offer] of ranked.entries()) {
      assert.equal(offer.customerType, customerType);
      assert.equal(managedOffers.find(o => o.code === offer.code).commodity, current.commodity);
      assert.ok(offer.annualSaving > 0 && (!i || ranked[i-1].annualSaving >= offer.annualSaving));
      const official = calculateEnergyQuote(chooseBillOffer(current, offer), marketVariables, managedOffers);
      assert.ok(official.ready);
      assert.equal(official.selectedOffer.annualSaving, offer.annualSaving);
    }
  }
}
assert.deepEqual(rankBillOffers(input, { ...store, marketVariables: [] }).offers, []);
assert.deepEqual(rankBillOffers({ ...input, currentAveragePrice: .001, currentPcv: 1 }, store).offers, []);
const dummy = { code: "test", offerEasy: "Test", commodity: "luce", customerType: "RES", spread: 0, pcv: 1 };
for (const extra of [{active: false}, {alperia:{validThrough:"2025-12-31", validFrom:"2025-01-01"}}, {alperia:{validFrom:"2026-01-01", validThrough:"2026-12-31", annualLimitExclusive: 4000}}, {requiresBands:true}]) {
  assert.deepEqual(rankBillOffers({...input, lightConsumptionMode:"totale", lightBandsComplete:false}, {marketVariables, managedOffers:[{...dummy,...extra}]}).offers, []);
}
// La colonna dei mesi di competenza si sovrappone alle righe dei dati di fornitura.
const competence = [
  "MESI DI COMPETENZA", "Data Scadenza 28/10/2026", "Mese Importo",
  "Consumo fatturato 0,00 kWh SETTEMBRE 2026 24,50 €", "Consumo Annuo 2.150 kWh",
  "MESI CONGUAGLIATI", "Tipologia cliente DOMESTICO", "AGOSTO 2026 1,20 €", "Tensione BT",
  "QUOTA PER CONSUMI", "0,00 kWh 0,0000 €/kWh 0,00 €",
  "di cui spesa per vendita energia elettrica 0,0000 €/kWh 0,00 €",
  "QUOTA FISSA", "di cui spesa per vendita energia elettrica 8,50 €/mese 8,50 €",
  "Consumo F1 0 Consumo F2 0 Consumo F3 0 Conguagli consumi in fattura 0,00 kWh",
  "Consumi ultimi 12 mesi 160,00 kWh"
];
const zero = parseQuoteBill(competence);
assert.equal(zero.billed, 0);
assert.equal(zero.price, 0);
assert.equal(zero.pcv, 8.5);
assert.equal(zero.lightLossMode, "bassa");
assert.deepEqual(zero.months, [{ key: "2026-09", total: 0, bands: [0, 0, 0] }]);
const zeroInput = importBill(zero, previous, ["2026-09"]).input;
assert.equal(zeroInput.consumptionMonth1, 0);
assert.equal(zeroInput.currentSpend, 0);
assert.equal(calculateEnergyQuote(zeroInput, marketVariables.map(v => ({...v, monthKey:"2026-09"})), managedOffers).ready, false);
const positive = parseQuoteBill(competence.map(line => line.replace("0,00 kWh", "240,00 kWh")
  .replace("0,0000 €/kWh", "0,2500 €/kWh").replace("F1 0 Consumo F2 0 Consumo F3 0", "F1 90 Consumo F2 50 Consumo F3 100")));
assert.deepEqual(positive.months, [{ key: "2026-09", total: 240, bands: [90, 50, 100] }]);
assert.equal(positive.price, .25);
assert.throws(() => parseQuoteBill([...competence, "Periodo di riferimento ottobre 2026"]), /periodi di fatturazione diversi/);
assert.deepEqual(parseQuoteBill(competence.filter(line => line !== "MESI DI COMPETENZA")).months, []);
console.log("Importazione bolletta e consigli verificati per luce/gas, RES/BUS, dati mancanti e offerte escluse.");
