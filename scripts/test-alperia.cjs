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

const { cteCatalog, findQuoteCte, resolveQuoteCte } = require('../src/lib/quote-cte.ts');
const offers = defaultQuoteOffers().filter(isAlperiaOffer);
assert.deepEqual(offers.filter(offer => offer.active).map(offer => offer.offerEasy), [
  'Alperia Smile Safety', 'Alperia Smile Standard', 'Alperia Home Standard', 'Alperia Home Clear',
  'Alperia Gas Home Standard', 'Alperia Power Fix Caldaro', 'Alperia Power Fix Braies',
  'Alperia Power Index Vernago', 'Alperia Power Index Carezza', 'Alperia Gas Index Carezza', 'Alperia Gas Index Braies',
  'Alperia Power Eco Neves', 'Alperia Home Plus Fix', 'Alperia Smile Clear'
]);
assert.equal(offers.length, 31);
assert.equal(new Set(offers.map(offer => offer.code)).size, 31);
assert.equal(offers.filter(offer => offer.commodity === 'gas').length, 6);
assert.equal(offers.filter(offer => offer.alperia.validThrough < '2026-12-23' && !offer.active).length, 11);
const old = { ...offers[0], id: 'legacy', code: '045427-legacy', alperia: undefined };
const normalized = normalizeManagedOffers([old, { ...offers[0], active: false }]).filter(isAlperiaOffer);
assert.equal(normalized.length, 31);
assert.equal(normalized.find(offer => offer.code === offers[0].code).active, false);
assert.ok(!normalized.some(offer => offer.id === 'legacy'));

const monthKey = '2026-11';
const indexes = { pun_mono: 0.1, pun_f1: 0.15, pun_f2: 0.12, pun_f3: 0.08,
  dispacciamento: 0.01088, mercato_capacita: 0.0059, psv: 0.4 };
const variables = Object.entries(indexes).map(([key, value]) => ({ key, value, monthKey }));
const base = { quoteDate: '2026-12-23', monthKey, consumptionMonth1: 100, currentAveragePrice: 1, currentPcv: 20,
  gasAnnualConsumption: 1000, f1Month1: 30, f2Month1: 50, f3Month1: 20 };
function calc(name, settings = {}, enable = false) {
  const offer = offers.find(item => item.offerEasy === `Alperia ${name}`);
  const input = defaultEnergyQuoteInput({ ...base, customerType: offer.customerType, commodity: offer.commodity,
    calculationModel: offer.pricingType === 'fixed' ? 'catalog_fixed' : 'catalog',
    selectedOfferCode: offer.code, ...settings });
  return calculateEnergyQuote(input, variables, enable
    ? normalizeManagedOffers([{ ...offer, active: true }]) : offers);
}
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `Atteso ${expected}, ricevuto ${actual}`);
const power = (name, settings) => calc(name, settings).selectedOffer.quotaConsumi;
const grid = 100 * (0.01088 + 0.0059);
const current = offers.filter(offer => offer.code.endsWith('X261223XVE'));
assert.equal(current.length, 7);
assert.equal(offers.filter(offer => offer.active && offer.code.endsWith('X261211XVE')).length, 0);
for (const offer of current) {
  assert.ok(offer.active);
  const cte = cteCatalog.offers.find(item => item.code === offer.code);
  assert.equal(cte.name, offer.offerEasy);
  assert.equal(cte.price, offer.alperia.monthlyFixedKwh ? 'misto' : 'fisso');
  assert.equal(cte.audience, offer.customerType === 'RES' ? 'residenziale' : 'business');
  assert.equal(cte.validFrom, '2026-12-23');
  assert.equal(cte.validUntil, '2027-01-10');
  assert.equal(offer.alperia.validFrom, cte.validFrom);
  assert.equal(offer.alperia.validThrough, cte.validUntil);
  const expected = { provider: 'alperia', file: 'offerte/' + offer.alperia.sourceFile };
  const quote = { selectedOfferCode: offer.code, quoteDate: cte.validFrom };
  assert.deepEqual(findQuoteCte(quote, offer), expected);
  assert.deepEqual(resolveQuoteCte({ ...quote, quoteDate: cte.validUntil }), expected);
  const result = calc(offer.offerEasy.slice('Alperia '.length));
  assert.equal(result.ready, true);
  assert.equal(result.selectedOffer.code, offer.code);
}
close(power('Smile Clear'), 100 * 0.1639 + grid * 1.1);
close(power('Home Plus Fix'), 100 * 0.1925 + grid * 1.1);
assert.ok(calc('Home Plus Fix').selectedOffer.notices.some(text => text.includes('cambio fornitore')));
close(power('Smile Safety'), 100 * 0.1496 + grid * 1.1);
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
const pastQuote = calc('Power Fix Caldaro', { quoteDate: '2026-12-10', consumptionMonth1: 9000 });
assert.equal(pastQuote.ready, true);
assert.equal(pastQuote.selectedOffer.available, true);
assert.deepEqual(pastQuote.warnings, []);
assert.ok(pastQuote.selectedOffer.notices.some(notice => notice.includes('fuori dal periodo di sottoscrizione')));
assert.ok(pastQuote.selectedOffer.notices.some(notice => notice.includes('100.000 kWh')));
const expiredQuote = calc('Smile Safety', { quoteDate: '2027-01-11' });
assert.equal(expiredQuote.ready, true);
assert.ok(expiredQuote.selectedOffer.notices.some(notice => notice.includes('10/01/2027')));
assert.equal(calc('Gas Home Standard', { quoteDate: '2027-01-10' }).ready, true);
close(calc('Gas Home Standard').selectedOffer.quotaConsumi, 45);
close(calc('Gas Index Carezza').selectedOffer.quotaConsumi, 53.9);
close(calc('Gas Index Braies').selectedOffer.quotaConsumi, 57.9);
close(calc('Gas Index Carezza', { gasPcs: 0.03852 * 1.05 }).selectedOffer.quotaConsumi, 100 * (0.52 * 1.05 + 0.019));
const outsideGasTerms = calc('Gas Index Carezza', { quoteDate: '2027-01-11', gasAnnualConsumption: 200000 });
assert.equal(outsideGasTerms.ready, true);
assert.equal(outsideGasTerms.selectedOffer.available, true);
assert.deepEqual(outsideGasTerms.warnings, []);
assert.ok(outsideGasTerms.selectedOffer.notices.some(notice => notice.includes('10/01/2027')));
assert.ok(outsideGasTerms.selectedOffer.notices.some(notice => notice.includes('200.000 Smc')));
assert.equal(calc('Gas Index Carezza', { gasPcs: 0 }).ready, false);
close(calc('Gas Index Carezza').selectedOffer.annualDifference, (0.539 - 1) * 1000 + 149 - 240);
assert.ok(!calc('Gas Home Pro').offers.some(offer => offer.code === '045427GNVML01XX2795010X260401XVE'));
close(calc('Gas Home Pro', {}, true).selectedOffer.quotaConsumi, 56);
close(calc('Gas Home Clear', {}, true).selectedOffer.quotaConsumi, 45);
close(calc('Gas Index Neves', {}, true).selectedOffer.quotaConsumi, 53.9);
const mixedSettings = { consumptionMonth1: 1500 };
const eco = calc('Power Eco Neves', mixedSettings).selectedOffer;
close(eco.quotaConsumi, 1000 * 0.1782 + 500 * (0.1 * 1.1 + 0.0165) + 1500 * (0.006 + (0.01088 + 0.0059) * 1.1));
const twoMonthSettings = { consumptionMonth1: 500, consumptionMonth2: 1500, secondMonthKey: '2026-11' };
const balancedMonths = calc('Power Eco Neves', twoMonthSettings).selectedOffer;
close(balancedMonths.quotaConsumi, 1500 * 0.1782 + 500 * (0.1 * 1.1 + 0.0165) + 2000 * (0.006 + (0.01088 + 0.0059) * 1.1));
console.log('Catalogo e calcoli Alperia verificati.');
