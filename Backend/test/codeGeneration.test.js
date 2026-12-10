const assert = require('node:assert/strict');
const test = require('node:test');
const { pool } = require('../src/config/db');
const {
  formatCode,
  formatInvoiceNumber,
  generateEntityCode,
  generateInvoiceNumber,
  getDefaultCodeSettings,
  normalizeCodeSettings
} = require('../src/modules/codeGenerationModule');

test('defaults record codes to shop-prefixed three-digit sequences', () => {
  const settings = getDefaultCodeSettings('Sri Golds');
  assert.equal(settings.shopPrefix, 'SR');
  assert.equal(formatCode('product', settings, 1), 'SR-PR-001');
  assert.equal(formatCode('tackOrder', settings, 1), 'SR-TO-001');
  assert.equal(formatCode('billing', settings, 1), 'SR-BILL-001');
  assert.equal(formatCode('loan', settings, 1), 'SR-LOAN-001');
  assert.equal(formatCode('customer', settings, 1), 'SR-CUST-001');
  assert.equal(formatCode('category', settings, 1), 'SR-CAT-001');
  assert.equal(formatCode('metal', settings, 1), 'SR-MET-001');
});

test('formats invoices with shop initials, date, and a continuous sequence', () => {
  assert.equal(formatInvoiceNumber('Sri Golds', new Date(2026, 11, 10), 1), 'SR-20261210-001');
  assert.equal(formatInvoiceNumber('M.S. Jewellers', new Date(2026, 11, 10), 12), 'MS-20261210-012');
});

test('normalizes code settings and rejects unsupported formats', () => {
  const defaults = getDefaultCodeSettings('Sri Golds');
  const normalized = normalizeCodeSettings({
    ...defaults,
    shopPrefix: 'sg',
    separator: '_',
    codes: {
      ...defaults.codes,
      product: { prefix: 'prd', digits: '4' }
    }
  });
  assert.equal(normalized.error, undefined);
  assert.equal(normalized.settings.shopPrefix, 'SG');
  assert.deepEqual(normalized.settings.codes.product, { prefix: 'PRD', digits: 4 });

  assert.match(normalizeCodeSettings({ ...defaults, shopPrefix: 'S-' }).error, /Shop prefix/);
  assert.match(normalizeCodeSettings({ ...defaults, separator: '.' }).error, /separator/);
  assert.match(normalizeCodeSettings({
    ...defaults,
    codes: { ...defaults.codes, loan: { prefix: 'LOAN', digits: 9 } }
  }).error, /number length/);
  const maximumLengths = normalizeCodeSettings({
    ...defaults,
    shopPrefix: 'ABCDEFGHIJ',
    codes: Object.fromEntries(Object.keys(defaults.codes).map((key) => [
      key,
      { prefix: 'ABCDEFGHIJKL', digits: 8 }
    ]))
  });
  assert.equal(formatCode('customer', maximumLengths.settings, 1).length, 32);
});

test('locks and advances a shared sequence beyond existing matching product codes', async (context) => {
  const originalGetConnection = pool.getConnection;
  const statements = [];
  let sequence = 2;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      statements.push({ sql, values });
      if (sql.includes('FROM receipt_settings')) {
        return [[{ settings_json: JSON.stringify({ shopName: 'Sri Golds' }) }]];
      }
      if (sql.includes('FROM admin_code_settings')) return [[]];
      if (sql.includes('SELECT next_number')) return [[{ next_number: sequence }]];
      if (sql.includes('FROM `products`')) return [[{ max_number: 4 }]];
      if (sql.includes('UPDATE admin_code_sequences')) sequence = values[0];
      return [{ affectedRows: 1 }];
    }
  };
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  assert.equal(await generateEntityCode('product'), 'SR-PR-005');
  assert.equal(sequence, 5);
  assert.ok(statements.some(({ sql }) => sql.includes('FOR UPDATE')));
  assert.ok(statements.some(({ sql, values }) => (
    sql.includes('REGEXP') && values[1] === '^SR-PR-[0-9]+$'
  )));
});

test('generates invoice numbers from a locked sequence that continues across dates', async (context) => {
  const originalGetConnection = pool.getConnection;
  const statements = [];
  let sequence = 3;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
    execute: async (sql, values = []) => {
      statements.push({ sql, values });
      if (sql.includes('FROM receipt_settings')) {
        return [[{ settings_json: JSON.stringify({ shopName: 'Sri Golds' }) }]];
      }
      if (sql.includes('SELECT next_number')) return [[{ next_number: sequence }]];
      if (sql.includes('FROM billings WHERE invoice_no REGEXP')) return [[{ max_number: 7 }]];
      if (sql.includes('UPDATE admin_code_sequences')) sequence = values[0];
      return [{ affectedRows: 1 }];
    }
  };
  pool.getConnection = async () => connection;
  context.after(() => { pool.getConnection = originalGetConnection; });

  assert.equal(
    await generateInvoiceNumber(null, new Date(2026, 11, 10)),
    'SR-20261210-008'
  );
  assert.equal(sequence, 8);
  assert.ok(statements.some(({ sql }) => sql.includes('FOR UPDATE')));
});
