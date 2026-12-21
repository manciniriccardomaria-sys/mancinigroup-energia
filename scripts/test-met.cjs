const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true }
  }).outputText, filename);
};

const { calculateEnergyQuote, defaultEnergyQuoteInput } = require('../src/lib/quote-calculator.ts');
const { defaultQuoteOffers, normalizeManagedOffers } = require('../src/lib/offers.ts');
const { metOfferCatalog } = require('../src/lib/met-offers.ts');
const { normalizeStore, addEnergyQuoteToStore } = require('../src/lib/client-store.ts');
const { calculateMetOffer, metMonthlyPcv } = require('../src/lib/met-calculator.ts');
const { findQuoteCte, hasQuoteCte, resolveQuoteCte } = require('../src/lib/quote-cte.ts');
const { resolveMetAgencyOffer } = require('../src/lib/agency-commissions.ts');
const { estimateFrontlineSplit } = require('../src/lib/frontline-commission-estimate.ts');

const find = name => metOfferCatalog.find(offer => offer.offerEasy === `MET ${name}`);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
const variables = Object.entries({
  pun_mono: .18, pun_f1: .16, pun_f2: .19, pun_f3: .17,
  mercato_capacita: .02, dispacciamento: .01, psv: .6, m_gas: .5, mgp_gas: .5
}).map(([key, value]) => ({ key, monthKey: '2026-07', value }));
const base = defaultEnergyQuoteInput({
  quoteDate: '2026-12-04', commodity: 'luce', customerType: 'RES', monthKey: '2026-07',
  currentAveragePrice: .35, currentPcv: 15, consumptionMonth1: 100,
  lightConsumptionMode: 'fasce', lightBandsComplete: true, lightHourlyMeter: true,
  f1Month1: 20, f2Month1: 30, f3Month1: 50, gasAnnualConsumption: 1200
});
const quote = (offer, input = {}, refs = variables) => calculateEnergyQuote({
  ...base, commodity: offer.commodity, customerType: offer.customerType,
  selectedOfferCode: offer.code, ...input
}, refs, [{ ...offer, active: true }]);

assert.equal(metOfferCatalog.length, 62);
assert.equal(metOfferCatalog.filter(offer => offer.active !== false).length, 32);
assert.equal(metOfferCatalog.filter(offer => offer.commodity === 'luce').length, 29);
assert.equal(metOfferCatalog.filter(offer => offer.commodity === 'gas').length, 33);
assert.equal(new Set(metOfferCatalog.map(offer => offer.code)).size, 62);
assert.equal(new Set(metOfferCatalog.map(offer => offer.met.sourceFile)).size, 62);

for (const offer of metOfferCatalog) {
  assert.match(offer.code, /^026846[A-Z0-9_]+$/);
  const current = offer.active !== false;
  assert.ok(offer.met.sourceFile.endsWith(current ? '17.12.2026.pdf' : '03.12.2026.pdf'));
  assert.equal(offer.met.conditionDate, current ? '2026-12-17' : '2026-12-03');
  if (current) {
    const attachment = findQuoteCte({ selectedOfferCode: offer.code, quoteDate: '2026-12-18' }, offer);
    assert.deepEqual(attachment, { provider: 'met', file: `offerte/${offer.met.sourceFile}` });
    const oldCode = offer.code.replace('46XX373', '46XX359');
    const historical = findQuoteCte({ selectedOfferCode: oldCode, quoteDate: '2026-12-16' });
    assert.ok(hasQuoteCte(historical));
    assert.equal(historical.file, attachment.file.replace('17.12.2026', '03.12.2026'));
  }
  const result = quote(offer, { cerMember: true });
  assert.equal(result.ready, true, `${offer.offerEasy}: ${result.warnings}`);
  assert.ok(Number.isFinite(result.selectedOffer.quotaConsumi), offer.offerEasy);
  assert.equal(result.selectedOffer.commissionKnown, false);
}

const safety = defaultQuoteOffers().find(offer => offer.code === '045427ENFML01XX5985831X261211XVE');
const safetyQuote = { selectedOfferCode: safety.code, quoteDate: '2026-12-19' };
const safetyCte = { provider: 'alperia', file: `offerte/${safety.alperia.sourceFile}` };
assert.deepEqual(resolveQuoteCte(safetyQuote), safetyCte);
assert.deepEqual(findQuoteCte(safetyQuote, {
  ...safety, alperia: { ...safety.alperia, sourceFile: 'renamed.pdf' }
}), safetyCte);
assert.equal(resolveQuoteCte({ ...safetyQuote, quoteDate: '2026-12-23' }), undefined);
const savedSafety = addEnergyQuoteToStore(normalizeStore({}), safetyQuote);
assert.deepEqual(savedSafety.cteAttachment, safetyCte);

const familyLight = find('FAMILY POWER FIX');
close(quote(familyLight).selectedOffer.quotaConsumi, 100 * (.2085 + .02 + .01 * 1.1 + .0014));
assert.equal(quote(familyLight).selectedOffer.pcv, 4.5);
assert.equal(quote(find('FAMILY POWER FLEX')).selectedOffer.pcv, 3.5);
assert.equal(quote(find('FAMILY GAS FLEX')).selectedOffer.pcv, 4.5);
assert.equal(quote(find('GREEN POWER FIX')).selectedOffer.pcv, 15);
assert.equal(quote(find('TV POWER FLEX')).selectedOffer.pcv, 7.5);
assert.equal(quote(find('TEAM GAS FLEX')).selectedOffer.pcv, 0);
assert.equal(quote(find('TEAM POWER FIX')).selectedOffer.pcv, 0);

const businessPower = find('BUSINESS POWER FIX 24 MESI');
assert.deepEqual(businessPower.fixedPrices, { f1: .1868, f2: .1914, f3: .1727 });
const businessEnergy = (20 * .1868 + 30 * .1914 + 50 * .1727) * 1.1;
close(quote(businessPower).selectedOffer.quotaConsumi, businessEnergy + 100 * (.02 + .011 + .002 + .02 * .18));
assert.equal(quote(businessPower, { lightBandsComplete: false }).ready, false);
assert.equal(quote(businessPower, { lightConsumptionMode: 'totale' }).ready, false);

const businessGas = find('BUSINESS GAS FIX 24 MESI');
close(quote(businessGas).selectedOffer.quotaConsumi, 100 * (.707 + .0356 + .02 + .02 * .6));
close(quote(businessGas, { gasPcs: .03852 * 1.1 }).selectedOffer.quotaConsumi, 100 * ((.707 + .0356 + .02) * 1.1 + .02 * .6));
close(quote(find('BUSINESS GAS FLEX')).selectedOffer.quotaConsumi, 100 * (.6 + .07 + .01 + .0356 + .02 + .02 * .6));
assert.equal(quote(find('BUSINESS GAS FLEX'), {}, variables.filter(item => item.key !== 'psv')).ready, false);

const calendar = find('CALENDAR FLEX POWER');
assert.equal(quote(calendar).ready, true);
const calendarGas = find('CALENDAR FIX GAS 24 MESI');
assert.equal(quote(calendarGas, { calculationModel: 'catalog_fixed' }).ready, true);
assert.match(quote(calendarGas, { gasAnnualConsumption: 500001 }).warnings.join(' '), /Consumo annuo massimo/);
const large = { f1Month1: 4000, f2Month1: 6000, f3Month1: 10000 };
const calendar2027 = quote(calendar, { ...large, supplyStartDate: '2027-01-01' });
const calendar2028 = quote(calendar, { ...large, supplyStartDate: '2028-01-01' });
close(calendar2028.selectedOffer.quotaConsumi - calendar2027.selectedOffer.quotaConsumi, 20000 * .02 * .18);
close(quote(calendar, { ...large, supplyStartDate: '2027-01-01', lightHourlyMeter: false }).selectedOffer.quotaConsumi -
  calendar2027.selectedOffer.quotaConsumi, 20000 * .0025);

const cer = find('CER MAKE ENERGY TOGETHER');
assert.equal(quote(cer).ready, false);
const cerQuote = quote(cer, { cerMember: true });
assert.equal(cerQuote.selectedOffer.pcv, 10);
close(cerQuote.selectedOffer.quotaConsumi,
  20 * .1045 + 30 * (.19 * 1.1 + .0088) + 50 * (.17 * 1.1 + .0088) + 100 * (.02 + .011 + .0014));

const dynamicPower = find('DYNAMIC LIGHT POWER');
const delta = .18 - .159;
close(quote(dynamicPower).selectedOffer.quotaConsumi,
  (20 * (.1915 + delta) + 30 * (.2047 + delta) + 50 * (.1787 + delta)) * 1.1 + 100 * (.02 + .011 + .002));
const condoGas = find('CONDOMINIO DYNAMIC GAS');
close(quote(condoGas).selectedOffer.quotaConsumi, 100 * (.676 + .6 - .4 + .02 + .0356));
assert.equal(metMonthlyPcv(condoGas, 49999), 31);
assert.equal(metMonthlyPcv(condoGas, 50000), 23);
assert.equal(quote(condoGas).selectedOffer.pcv, 31);

const mix = find('2YOU MIX GAS');
const indexedShare = .6 + .049 + .01;
close(quote(mix).selectedOffer.quotaConsumi, 100 * (.913 * .5 + indexedShare * .5 + .02 + .0356 + .02 * .6));
const long30 = find('LONG BALANCE GAS 30');
const long50 = find('LONG BALANCE GAS 50');
const longInput = { gasAnnualConsumption: 120000, supplyStartDate: '2029-12-01', calculationModel: 'catalog_fixed' };
const longIndexed = .6 + .039;
close(quote(long30, longInput).selectedOffer.quotaConsumi, 100 * (.702 * .3 + longIndexed * .7 + .02 * .6));
close(quote(long50, longInput).selectedOffer.quotaConsumi, 100 * (.702 * .5 + longIndexed * .5 + .02 * .6));
close(quote(long50, { ...longInput, supplyStartDate: '2030-01-01' }).selectedOffer.quotaConsumi, 100 * (longIndexed + .02 * .6));
const longCosts = calculateMetOffer(long50, { ...base, ...longInput }, [{ monthKey: base.monthKey, consumption: { total: 100 } }], variables, 1, 120000);
close(longCosts.annualConsumptionCost, 10000 * (.702 * .5 + longIndexed * .5 + 11 * longIndexed + 12 * .02 * .6));

const offers = defaultQuoteOffers();
const legacy = { ...familyLight, id: 'legacy', code: '026846ENFML46XX289FAMFIXEEXMONX4', active: true };
const legacyCustom = { ...legacy, id: 'old-met-custom', code: 'MET-OLD-CUSTOM' };
const legacyProPower = {
  ...legacy, id: '026846ENFML46XX2974HMFXE24PROMET', code: '026846ENFML46XX2974HMFXE24PROMET',
  offerEasy: 'MET 4 HOME POWER FIX 24 ProMETto', fixedPrice: .1247, pcv: 11,
  met: { ...legacy.met, conditionDate: '2026-10-02', fixedMonths: 24,
    fixedStartDate: '2027-01-01', renewalSpread: .028 }
};
// Il livello 4Home è distinto da Home e vale per Fix, Flex e le durate standard.
const retailRates = [
  { supplier: 'MET', commodity: 'luce', segment: 'Residenziale', name: 'Home Power Fix/Flex' },
  { supplier: 'MET', commodity: 'luce', segment: 'Residenziale', name: '4Home Power Fix/Flex/24/36' },
];
assert.equal(resolveMetAgencyOffer(find('4 HOME POWER FIX 24'), retailRates), retailRates[1]);
assert.equal(resolveMetAgencyOffer(find('4 HOME POWER FLEX'), retailRates), retailRates[1]);
assert.equal(resolveMetAgencyOffer(find('HOME POWER FLEX'), retailRates), retailRates[0]);
assert.equal(resolveMetAgencyOffer(legacyProPower, retailRates), undefined);
const businessRate = {
  kind: 'met-volume', commodity: 'luce', segment: 'Micro business', minimum: 0,
  acquisition: 30, upfrontVolume: 0, recurringVolume: 2, fidelity: 0, sepa: 7,
};
assert.deepEqual(estimateFrontlineSplit(businessRate, 45000), {
  first: { agency: 120, frontline: 35, remainder: 85 },
  second: { agency: 120, frontline: 35, remainder: 85 },
  warnings: [],
});
const legacyProGas = { ...legacy, id: '026846GNFML46XX2974HMFXE24PROMET', code: '026846GNFML46XX2974HMFXE24PROMET' };
assert.ok(!offers.some(offer => [legacyProPower.code, legacyProGas.code].includes(offer.code)));
const proQuote = quote(legacyProPower, { supplyStartDate: '2026-12-01' });
close(proQuote.selectedOffer.quotaConsumi, 100 * (.1247 + .02 + .011 + .0014));
assert.ok(proQuote.selectedOffer.annualSaving > 0);
const agf = offers.find(offer => offer.code.startsWith('AGF_'));
const normalized = normalizeManagedOffers([legacy, legacyCustom, legacyProPower, legacyProGas,
  { ...familyLight, id: 'duplicate', active: false },
  { ...familyLight, code: familyLight.code.replace('46XX373', '46XX359'), active: true }, { ...agf, active: false }]);
assert.equal(normalized.filter(offer => offer.supplier === 'MET').length, 62);
assert.ok(!normalized.some(offer => [legacy.code, legacyCustom.code, legacyProPower.code, legacyProGas.code].includes(offer.code)));
assert.equal(normalized.find(offer => offer.id === familyLight.code).active, false);
assert.ok(!normalized.some(offer => offer.code === familyLight.code.replace('46XX373', '46XX359')));
assert.equal(normalized.find(offer => offer.id === agf.id).active, false);

const store = normalizeStore({});
const historicQuote = quote(legacy);
addEnergyQuoteToStore(store, { calculationSnapshot: historicQuote, inputSnapshot: base });
assert.equal(normalizeStore(store).energyQuotes[0].calculationSnapshot.selectedOffer.code, legacy.code);
console.log('MET: verificate 62 CTE, formule fisse, variabili, miste e Dynamic, maggiorazioni, limiti, rinnovi, override e storico.');
