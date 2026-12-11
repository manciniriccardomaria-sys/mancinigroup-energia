const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, filename);
};

const { defaultQuoteOffers, isAlperiaOffer, normalizeManagedOffers } = require('../src/lib/offers.ts');
const { calculateEnergyQuote, defaultEnergyQuoteInput } = require('../src/lib/quote-calculator.ts');

const offers = defaultQuoteOffers().filter(isAlperiaOffer);
assert.deepEqual(offers.map(offer => offer.offerEasy), [
  'Alperia Smile Safety', 'Alperia Smile Standard', 'Alperia Home Standard', 'Alperia Home Clear',
  'Alperia Gas Home Standard', 'Alperia Power Fix Caldaro', 'Alperia Power Fix Braies',
  'Alperia Power Index Vernago', 'Alperia Power Index Carezza', 'Alperia Gas Index Carezza', 'Alperia Gas Index Braies'
]);
const old = { ...offers[0], id: 'legacy', code: '045427ENFML04XX4975666X261111XVE', alperia: undefined };
const normalized = normalizeManagedOffers([old, { ...offers[0], active: false }]).filter(isAlperiaOffer);
assert.equal(normalized.length, 11);
assert.equal(normalized.find(offer => offer.code === offers[0].code).active, false);
assert.ok(!normalized.some(offer => offer.id === 'legacy'));

const monthKey = '2026-11';
const indexes = { pun_mono: 0.1, pun_f1: 0.15, pun_f2: 0.12, pun_f3: 0.08,
  dispacciamento: 0.01088, mercato_capacita: 0.0059, psv: 0.4 };
const variables = Object.entries(indexes).map(([key, value]) => ({ key, value, monthKey }));
const base = { quoteDate: '2026-12-11', monthKey, consumptionMonth1: 100, currentAveragePrice: 1, currentPcv: 20,
  gasAnnualConsumption: 1000, f1Month1: 30, f2Month1: 50, f3Month1: 20 };
function calc(name, settings = {}) {
  const offer = offers.find(item => item.offerEasy === `Alperia ${name}`);
  const input = defaultEnergyQuoteInput({ ...base, customerType: offer.customerType, commodity: offer.commodity,
    calculationModel: offer.pricingType === 'fixed' ? 'catalog_fixed' : 'catalog',
    selectedOfferCode: offer.code, ...settings });
  return calculateEnergyQuote(input, variables, offers);
}
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `Atteso ${expected}, ricevuto ${actual}`);
const power = (name, settings) => calc(name, settings).selectedOffer.quotaConsumi;
const grid = 100 * (0.01088 + 0.0059);
close(power('Smile Safety'), 100 * 0.1584 + grid * 1.1);
close(power('Smile Standard', { lightLossMode: 'media_alta' }), (100 * 0.165 + grid) * 1.038);
assert.equal(calc('Smile Standard').selectedOffer.pcv, 10);
const mixedPUN = 30 * 0.15 + 50 * 0.12 + 20 * 0.08;
close(power('Home Standard', { lightConsumptionMode: 'fasce' }), (mixedPUN + 100 * 0.0135 + grid) * 1.1);
close(power('Home Standard', { lightConsumptionMode: 'fasce', lightHourlyMeter: false }), (mixedPUN + 100 * 0.0165 + grid) * 1.1);
close(power('Home Clear', { lightHourlyMeter: false }), (100 * (0.1 + 0.005) + grid) * 1.1);
close(power('Power Index Vernago', { lightHourlyMeter: false }), (100 * (0.1 + 0.0129) + grid) * 1.1);
close(power('Power Index Carezza', { lightHourlyMeter: false }), (100 * (0.1 + 0.0189) + grid) * 1.1);
const fixedBands = (30 * 0.166 + 50 * 0.175 + 20 * 0.156 + grid) * 1.1;
close(power('Power Fix Caldaro', { lightConsumptionMode: 'fasce' }), fixedBands);
close(power('Power Fix Braies', { lightConsumptionMode: 'fasce' }), fixedBands + 0.6);
close(power('Power Fix Braies'), 100 * 0.1925 + grid * 1.1 + 0.6);
assert.equal(calc('Smile Safety').selectedOffer.agencyCommission, 30);
assert.equal(calc('Power Fix Braies').selectedOffer.commissionKnown, false);
assert.equal(calc('Power Fix Caldaro', { consumptionMonth1: 9000 }).ready, false);
assert.equal(calc('Smile Safety', { quoteDate: '2026-12-23' }).ready, false);
assert.equal(calc('Gas Home Standard', { quoteDate: '2027-01-10' }).ready, true);
close(calc('Gas Home Standard').selectedOffer.quotaConsumi, 45);
close(calc('Gas Index Carezza').selectedOffer.quotaConsumi, 53.9);
close(calc('Gas Index Braies').selectedOffer.quotaConsumi, 57.9);
close(calc('Gas Index Carezza', { gasPcs: 0.03852 * 1.05 }).selectedOffer.quotaConsumi, 100 * (0.52 * 1.05 + 0.019));
assert.equal(calc('Gas Index Carezza', { gasAnnualConsumption: 200000 }).ready, false);
assert.equal(calc('Gas Index Carezza', { gasPcs: 0 }).ready, false);
close(calc('Gas Index Carezza').selectedOffer.annualDifference, (0.539 - 1) * 1000 + 149 - 240);
console.log('Catalogo e calcoli Alperia verificati.');
