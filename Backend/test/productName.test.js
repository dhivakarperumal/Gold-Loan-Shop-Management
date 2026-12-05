const assert = require('node:assert/strict');
const test = require('node:test');
const { normalizeProductName } = require('../src/controllers/productNameController');

test('trims and preserves English and Tamil product names', () => {
  const result = normalizeProductName({
    name_en: '  Gold Necklace  ',
    name_ta: '  தங்க நெக்லஸ்  '
  });

  assert.deepEqual(result, {
    productName: {
      name_en: 'Gold Necklace',
      name_ta: 'தங்க நெக்லஸ்',
      status: 'Active'
    }
  });
});

test('requires both bilingual product names', () => {
  assert.match(normalizeProductName({ name_en: 'Gold Necklace' }).error, /English and Tamil/i);
  assert.match(normalizeProductName({ name_en: ' ', name_ta: 'தங்க நெக்லஸ்' }).error, /English and Tamil/i);
});

test('rejects invalid status and overlong product names', () => {
  assert.match(
    normalizeProductName({ name_en: 'Gold Necklace', name_ta: 'தங்க நெக்லஸ்', status: 'Deleted' }).error,
    /status/i
  );
  assert.match(
    normalizeProductName({ name_en: 'a'.repeat(151), name_ta: 'தங்க நெக்லஸ்' }).error,
    /150 characters/i
  );
});
