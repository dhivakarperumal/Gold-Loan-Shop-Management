const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeBatch } = require('../src/controllers/goldRateController');
const { findGoldRateForPurity, RATE_SPECS } = require('../src/modules/goldRateModule');
const { getRateSpecsFromMetals } = require('../src/modules/metalModule');

const validRequest = () => ({
  rate_date: '2026-06-01',
  effective_from: '2026-06-01T09:00',
  making_charge_type: 'Percentage',
  making_charge_value: 12,
  wastage_percentage: 2,
  reason: 'Daily market update',
  rates: Object.entries({
    gold_999: 10000,
    gold_916: 9160,
    gold_833: 8330,
    gold_750: 7500,
    gold_585: 5850,
    silver_999: 150,
    platinum_950: 3500,
    platinum_900: 3300,
    diamond_df_vvs: 250000,
    diamond_gh_vs: 150000,
    diamond_ij_si: 90000
  }).map(([key, rate_per_unit]) => {
    const spec = RATE_SPECS.find((item) => item.key === key);
    return { metal_type: spec.metal_type, purity: spec.purity, rate_unit: spec.rate_unit, rate_per_unit };
  })
});

test('normalizes a complete rate set without mixing gold and silver 999 purities', () => {
  const result = normalizeBatch(validRequest());
  assert.equal(result.error, undefined);
  assert.equal(result.batch.rates.find((rate) => rate.metal_type === 'Gold' && rate.purity === '999').rate_per_unit, 10000);
  assert.equal(result.batch.rates.find((rate) => rate.metal_type === 'Silver').rate_per_unit, 150);
  assert.equal(result.batch.rates.find((rate) => rate.metal_type === 'Platinum').rate_per_unit, 3500);
  assert.equal(result.batch.rates.find((rate) => rate.metal_type === 'Diamond' && rate.purity === 'D-F / VVS').rate_per_unit, 250000);
  assert.equal(result.batch.reason, 'Daily market update');
});

test('defaults blank making and wastage charges to zero', () => {
  const request = validRequest();
  request.making_charge_value = '';
  request.wastage_percentage = null;
  const result = normalizeBatch(request);
  assert.equal(result.error, undefined);
  assert.equal(result.batch.making_charge_value, 0);
  assert.equal(result.batch.wastage_percentage, 0);
});

test('defines platinum as per gram and diamond quality rates as per carat', () => {
  assert.deepEqual(
    RATE_SPECS.filter((spec) => spec.metal_type === 'Platinum').map(({ purity, rate_unit }) => [purity, rate_unit]),
    [['950', 'gram'], ['900', 'gram']]
  );
  assert.deepEqual(
    RATE_SPECS.filter((spec) => spec.metal_type === 'Diamond').map(({ purity, rate_unit }) => [purity, rate_unit]),
    [['D-F / VVS', 'carat'], ['G-H / VS', 'carat'], ['I-J / SI', 'carat']]
  );
});

test('allows partial rate sets but rejects empty, zero, and invalid rate values', () => {
  const missing = validRequest();
  missing.rates = missing.rates.filter((rate) => !(rate.metal_type === 'Diamond' && rate.purity === 'G-H / VS'));
  assert.equal(normalizeBatch(missing).batch.rates.length, RATE_SPECS.length - 1);

  const empty = validRequest();
  empty.rates = [];
  assert.match(normalizeBatch(empty).error, /at least one rate/i);

  const zero = validRequest();
  zero.rates.find((rate) => rate.metal_type === 'Gold' && rate.purity === '916').rate_per_unit = 0;
  assert.match(normalizeBatch(zero).error, /gold 916/i);

  const boolean = validRequest();
  boolean.rates.find((rate) => rate.metal_type === 'Gold' && rate.purity === '916').rate_per_unit = true;
  assert.match(normalizeBatch(boolean).error, /gold 916/i);

  const invalidDate = validRequest();
  invalidDate.rate_date = '2026-02-30';
  assert.match(normalizeBatch(invalidDate).error, /rate date/i);
});

test('matches purity labels to the configured rate for the selected metal', () => {
  const current = {
    rates: [
      { metal_type: 'Gold', purity: '916', rate_per_gram: 9160 },
      { metal_type: 'Gold', purity: '999', rate_per_gram: 10000 },
      { metal_type: 'Silver', purity: '999', rate_per_gram: 150 },
      { metal_type: 'Platinum', purity: '950', rate_per_gram: 3500 },
      { metal_type: 'Diamond', purity: 'D-F / VVS', rate_per_gram: 250000, rate_unit: 'carat' }
    ]
  };
  assert.equal(findGoldRateForPurity(current, '22K')?.rate_per_gram, 9160);
  assert.equal(findGoldRateForPurity(current, '24K / 999')?.rate_per_gram, 10000);
  assert.equal(findGoldRateForPurity(current, '999', 'Silver')?.rate_per_gram, 150);
  assert.equal(findGoldRateForPurity(current, '950', 'Platinum')?.rate_per_gram, 3500);
  assert.equal(findGoldRateForPurity(current, 'D-F / VVS', 'Diamond')?.rate_per_gram, 250000);
  assert.equal(findGoldRateForPurity(current, 'D-F / VVS', 'Gold'), null);
  assert.equal(findGoldRateForPurity(current, '14K')?.rate_per_gram, undefined);
});

test('normalizes each active API metal and comma-separated purity as a separate rate', () => {
  const specs = getRateSpecsFromMetals([
    { name: 'Copper', purity: '99, 95', status: 'Active' },
    { name: 'Diamond', purity: 'D-F / VVS, G-H / VS', status: 'Active' },
    { name: 'Retired metal', purity: '900', status: 'Inactive' }
  ]);
  assert.deepEqual(specs.map(({ metal_type, purity, rate_unit }) => [metal_type, purity, rate_unit]), [
    ['Copper', '99', 'gram'],
    ['Copper', '95', 'gram'],
    ['Diamond', 'D-F / VVS', 'carat'],
    ['Diamond', 'G-H / VS', 'carat']
  ]);

  const request = validRequest();
  request.rates = specs.map((spec, index) => ({ ...spec, rate_per_unit: 100 + index }));
  const result = normalizeBatch(request, specs);
  assert.equal(result.error, undefined);
  assert.equal(result.batch.rates.length, 4);
  assert.equal(result.batch.rates[2].rate_unit, 'carat');
});

test('uses configured purity options while retaining legacy purity fallback', () => {
  const specs = getRateSpecsFromMetals([
    {
      name: 'Gold',
      purity: '916',
      purity_options: JSON.stringify([{ purity: '916', price: 8500 }, { purity: '999', price: 9200 }]),
      status: 'Active'
    },
    { name: 'Copper', purity: '99, 95', purity_options: null, status: 'Active' }
  ]);

  assert.deepEqual(specs.map(({ metal_type, purity }) => [metal_type, purity]), [
    ['Gold', '916'],
    ['Gold', '999'],
    ['Copper', '99'],
    ['Copper', '95']
  ]);
});

test('rejects duplicate and unconfigured dynamic rate entries', () => {
  const specs = [{ metal_type: 'Copper', purity: '99', rate_unit: 'gram' }];
  const request = validRequest();
  request.rates = [
    { ...specs[0], rate_per_unit: 100 },
    { ...specs[0], rate_per_unit: 101 }
  ];
  assert.match(normalizeBatch(request, specs).error, /duplicate rate/i);
  request.rates = [{ metal_type: 'Gold', purity: '999', rate_unit: 'gram', rate_per_unit: 100 }];
  assert.match(normalizeBatch(request, specs).error, /not configured as active/i);
});
