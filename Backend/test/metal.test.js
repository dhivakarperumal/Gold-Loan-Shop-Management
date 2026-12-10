const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeMetal } = require('../src/controllers/metalController');

test('normalizes purity options and their optional starting prices', () => {
  const result = normalizeMetal({
    name: 'Gold',
    purityOptions: [
      { purity: '916', price: '8500.50' },
      { purity: '999', price: '' },
      { purity: '', price: '' }
    ]
  });

  assert.equal(result.error, undefined);
  assert.deepEqual(result.metal.purityOptions, [
    { purity: '916', price: 8500.5 },
    { purity: '999', price: null }
  ]);
  assert.equal(result.metal.purity, '916, 999');
});

test('continues to accept legacy comma-separated purity values', () => {
  const result = normalizeMetal({ name: 'Copper', purity: '99, 95' });

  assert.equal(result.error, undefined);
  assert.deepEqual(result.metal.purityOptions, [
    { purity: '99', price: null },
    { purity: '95', price: null }
  ]);
  assert.equal(result.metal.purity, '99, 95');
});

test('rejects duplicate purities, prices without purities, and invalid prices', () => {
  assert.match(normalizeMetal({
    name: 'Gold',
    purityOptions: [{ purity: '916' }, { purity: ' 916 ' }]
  }).error, /already been added/i);
  assert.match(normalizeMetal({
    name: 'Gold',
    purityOptions: [{ purity: '', price: '100' }]
  }).error, /purity for each price/i);
  assert.match(normalizeMetal({
    name: 'Gold',
    purityOptions: [{ purity: '916', price: '-1' }]
  }).error, /non-negative number/i);
});
