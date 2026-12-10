const { pool } = require('../config/db');

const CODE_TYPES = Object.freeze({
  product: { label: 'Product', prefix: 'PR', table: 'products', codeColumn: 'product_code' },
  tackOrder: { label: 'Take Order', prefix: 'TO', table: 'tack_orders', codeColumn: 'order_no' },
  billing: { label: 'Billing', prefix: 'BILL', table: 'billings', codeColumn: 'invoice_no' },
  loan: { label: 'Loan', prefix: 'LOAN', table: 'loans', codeColumn: 'loan_number' },
  customer: { label: 'Customer', prefix: 'CUST', table: 'loan_customers', codeColumn: 'customer_code' },
  category: { label: 'Category', prefix: 'CAT', table: 'categories', codeColumn: 'catId' },
  metal: { label: 'Metal', prefix: 'MET', table: 'metals', codeColumn: 'metal_code' }
});

const ALLOWED_SEPARATORS = new Set(['-', '_', '/']);

function getShopCodePrefix(shopName) {
  const letters = String(shopName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '');
  return letters.slice(0, 2).toUpperCase() || 'GS';
}

function getDefaultCodeSettings(shopName = 'Sri Golds') {
  return {
    shopPrefix: getShopCodePrefix(shopName),
    separator: '-',
    codes: Object.fromEntries(
      Object.entries(CODE_TYPES).map(([key, type]) => [key, { prefix: type.prefix, digits: 3 }])
    )
  };
}

async function initializeCodeGenerationModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_code_settings (
      id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
      settings_json LONGTEXT NOT NULL,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_code_sequences (
      code_type VARCHAR(32) NOT NULL PRIMARY KEY,
      next_number BIGINT UNSIGNED NOT NULL DEFAULT 0
    )
  `);
}

async function getShopName(executor) {
  const [rows] = await executor.execute(
    'SELECT settings_json FROM receipt_settings WHERE id = 1'
  );
  if (!rows[0]) return 'Sri Golds';
  const receiptSettings = JSON.parse(rows[0].settings_json);
  return typeof receiptSettings.shopName === 'string' && receiptSettings.shopName.trim()
    ? receiptSettings.shopName.trim()
    : 'Sri Golds';
}

async function readCodeSettings(executor = pool) {
  const defaults = getDefaultCodeSettings(await getShopName(executor));
  const [rows] = await executor.execute(
    'SELECT settings_json FROM admin_code_settings WHERE id = 1'
  );
  if (!rows[0]) return defaults;

  const saved = JSON.parse(rows[0].settings_json);
  return {
    ...defaults,
    ...saved,
    codes: { ...defaults.codes, ...saved.codes }
  };
}

function normalizeCodeSettings(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Code settings are invalid' };
  }
  const { shopPrefix, separator, codes } = body;
  if (typeof shopPrefix !== 'string' || !/^[a-zA-Z0-9]{1,10}$/.test(shopPrefix.trim())) {
    return { error: 'Shop prefix must contain 1 to 10 letters or numbers' };
  }
  if (typeof separator !== 'string' || !ALLOWED_SEPARATORS.has(separator)) {
    return { error: 'Choose a supported code separator' };
  }
  if (!codes || typeof codes !== 'object' || Array.isArray(codes)) {
    return { error: 'Code type settings are invalid' };
  }

  const normalizedCodes = {};
  for (const key of Object.keys(CODE_TYPES)) {
    const config = codes[key];
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return { error: `${CODE_TYPES[key].label} code settings are required` };
    }
    if (typeof config.prefix !== 'string' || !/^[a-zA-Z0-9]{1,12}$/.test(config.prefix.trim())) {
      return { error: `${CODE_TYPES[key].label} prefix must contain 1 to 12 letters or numbers` };
    }
    const digits = Number(config.digits);
    if (!Number.isInteger(digits) || digits < 1 || digits > 8) {
      return { error: `${CODE_TYPES[key].label} number length must be between 1 and 8` };
    }
    normalizedCodes[key] = { prefix: config.prefix.trim().toUpperCase(), digits };
  }

  return {
    settings: {
      shopPrefix: shopPrefix.trim().toUpperCase(),
      separator,
      codes: normalizedCodes
    }
  };
}

async function saveCodeSettings(settings) {
  await pool.execute(
    `INSERT INTO admin_code_settings (id, settings_json) VALUES (1, ?)
     ON DUPLICATE KEY UPDATE settings_json = VALUES(settings_json)`,
    [JSON.stringify(settings)]
  );
  return settings;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatCode(codeType, settings, sequence) {
  const config = settings.codes[codeType];
  return [
    settings.shopPrefix,
    config.prefix,
    String(sequence).padStart(config.digits, '0')
  ].join(settings.separator);
}

function getCodePattern(settings, config) {
  return `^${escapeRegex(settings.shopPrefix)}${escapeRegex(settings.separator)}${escapeRegex(config.prefix)}${escapeRegex(settings.separator)}[0-9]+$`;
}

async function getMaximumCodeNumber(executor, codeType, settings) {
  const type = CODE_TYPES[codeType];
  const config = settings.codes[codeType];
  const [[row]] = await executor.execute(
    `SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(\`${type.codeColumn}\`, ?, -1) AS UNSIGNED)), 0) AS max_number
     FROM \`${type.table}\`
     WHERE \`${type.codeColumn}\` REGEXP ?`,
    [settings.separator, getCodePattern(settings, config)]
  );
  return Number(row?.max_number || 0);
}

async function getCurrentSequence(executor, codeType) {
  const [rows] = await executor.execute(
    'SELECT next_number FROM admin_code_sequences WHERE code_type = ?',
    [codeType]
  );
  return Number(rows[0]?.next_number || 0);
}

async function getNextEntityCode(codeType) {
  if (!CODE_TYPES[codeType]) throw new Error(`Unknown code type: ${codeType}`);
  const settings = await readCodeSettings();
  const [sequence, maximum] = await Promise.all([
    getCurrentSequence(pool, codeType),
    getMaximumCodeNumber(pool, codeType, settings)
  ]);
  return formatCode(codeType, settings, Math.max(sequence, maximum) + 1);
}

async function generateEntityCode(codeType, existingConnection = null) {
  if (!CODE_TYPES[codeType]) throw new Error(`Unknown code type: ${codeType}`);
  const connection = existingConnection || await pool.getConnection();
  const ownsTransaction = !existingConnection;
  try {
    if (ownsTransaction) await connection.beginTransaction();
    const settings = await readCodeSettings(connection);
    await connection.execute(
      `INSERT IGNORE INTO admin_code_sequences (code_type, next_number) VALUES (?, 0)`,
      [codeType]
    );
    const [[sequence]] = await connection.execute(
      `SELECT next_number FROM admin_code_sequences WHERE code_type = ? FOR UPDATE`,
      [codeType]
    );
    const maximum = await getMaximumCodeNumber(connection, codeType, settings);
    const nextNumber = Math.max(Number(sequence.next_number) || 0, maximum) + 1;
    await connection.execute(
      'UPDATE admin_code_sequences SET next_number = ? WHERE code_type = ?',
      [nextNumber, codeType]
    );
    if (ownsTransaction) await connection.commit();
    return formatCode(codeType, settings, nextNumber);
  } catch (error) {
    if (ownsTransaction) await connection.rollback();
    throw error;
  } finally {
    if (ownsTransaction) connection.release();
  }
}

function formatInvoiceNumber(shopName, date, sequence) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('A valid invoice date is required');
  }
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new TypeError('A positive invoice sequence is required');
  }
  const dateStamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')
  ].join('');
  return `${getShopCodePrefix(shopName)}-${dateStamp}-${String(sequence).padStart(3, '0')}`;
}

async function generateInvoiceNumber(existingConnection = null, date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError('A valid invoice date is required');
  }
  const connection = existingConnection || await pool.getConnection();
  const ownsTransaction = !existingConnection;
  try {
    if (ownsTransaction) await connection.beginTransaction();
    const shopName = await getShopName(connection);
    await connection.execute(
      `INSERT IGNORE INTO admin_code_sequences (code_type, next_number) VALUES ('billingInvoice', 0)`
    );
    const [[sequence]] = await connection.execute(
      `SELECT next_number FROM admin_code_sequences WHERE code_type = 'billingInvoice' FOR UPDATE`
    );
    const prefix = getShopCodePrefix(shopName);
    const [[existing]] = await connection.execute(
      `SELECT COALESCE(MAX(CAST(SUBSTRING_INDEX(invoice_no, '-', -1) AS UNSIGNED)), 0) AS max_number
       FROM billings WHERE invoice_no REGEXP ?`,
      [`^${escapeRegex(prefix)}-[0-9]{8}-[0-9]+$`]
    );
    const nextNumber = Math.max(
      Number(sequence.next_number) || 0,
      Number(existing?.max_number) || 0
    ) + 1;
    await connection.execute(
      `UPDATE admin_code_sequences SET next_number = ? WHERE code_type = 'billingInvoice'`,
      [nextNumber]
    );
    if (ownsTransaction) await connection.commit();
    return formatInvoiceNumber(shopName, date, nextNumber);
  } catch (error) {
    if (ownsTransaction) await connection.rollback();
    throw error;
  } finally {
    if (ownsTransaction) connection.release();
  }
}

module.exports = {
  CODE_TYPES,
  formatCode,
  formatInvoiceNumber,
  generateEntityCode,
  generateInvoiceNumber,
  getDefaultCodeSettings,
  getNextEntityCode,
  initializeCodeGenerationModule,
  normalizeCodeSettings,
  readCodeSettings,
  saveCodeSettings
};
