const test = require('node:test');
const assert = require('node:assert/strict');
const { getAvailableLoanCustomerPhotoReference } = require('../src/middleware/loanCustomerPhotoUpload');

test('hides a customer photo reference when its private file is missing', () => {
  assert.equal(
    getAvailableLoanCustomerPhotoReference('/api/loan-customers/photos/e21355dd-a2de-486d-9b9b-f730630ec6aa.png'),
    null
  );
});

test('hides invalid customer photo references', () => {
  assert.equal(getAvailableLoanCustomerPhotoReference('/uploads/customer.png'), null);
});
