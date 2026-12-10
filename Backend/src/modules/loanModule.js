const crypto = require('node:crypto');
const { pool } = require('../config/db');
const { generateEntityCode } = require('./codeGenerationModule');
const { getAccountBalance, insertTransaction } = require('./fundModule');
const { addDateRangeCondition } = require('../utils/dateRange');
const { roundMoney } = require('../utils/money');

const MAX_RENEWAL_PAYMENT_DATE = '9999-01-31';

const INTEREST_TYPES = [
  ['simple', 'Simple Interest'],
  ['compound', 'Compound Interest'],
  ['flat', 'Flat Rate Interest'],
  ['reducing_balance', 'Reducing Balance Interest'],
  ['daily', 'Daily Interest'],
  ['monthly', 'Monthly Interest'],
  ['annual', 'Annual Interest'],
  ['fixed', 'Fixed Interest Amount'],
  ['slab_based', 'Slab-Based Interest'],
  ['custom', 'Custom Interest']
];

async function initializeLoanModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loans (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      loan_number VARCHAR(40) NOT NULL UNIQUE,
      manual_bill_no VARCHAR(100) NULL,
      invest_shop VARCHAR(150) NULL,
      customer_id BIGINT UNSIGNED NOT NULL,
      gold_pledge_number VARCHAR(60) NOT NULL,
      jewellery_type VARCHAR(100) NOT NULL,
      metal_type VARCHAR(100) NOT NULL DEFAULT 'Gold',
      gold_purity VARCHAR(50) NOT NULL,
      gross_weight DECIMAL(12,3) NOT NULL,
      stone_weight DECIMAL(12,3) NOT NULL DEFAULT 0,
      net_gold_weight DECIMAL(12,3) NOT NULL,
      gold_valuation DECIMAL(14,2) NOT NULL,
      gold_rate_per_gram DECIMAL(14,2) NULL,
      rate_unit ENUM('gram', 'carat') NOT NULL DEFAULT 'gram',
      gold_rate_date DATE NULL,
      principal_amount DECIMAL(14,2) NOT NULL,
      outstanding_principal DECIMAL(14,2) NULL,
      interest_type VARCHAR(30) NOT NULL,
      interest_rate DECIMAL(9,4) NOT NULL DEFAULT 0,
      fixed_interest_amount DECIMAL(14,2) NULL,
      interest_frequency VARCHAR(20) NOT NULL,
      custom_period_days SMALLINT UNSIGNED NULL,
      interest_calculation_start_date DATE NOT NULL,
      compounding_frequency VARCHAR(20) NULL,
      day_count_convention VARCHAR(20) NOT NULL DEFAULT 'actual_365',
      grace_period_days SMALLINT UNSIGNED NOT NULL DEFAULT 0,
      late_payment_interest_rate DECIMAL(9,4) NULL,
      interest_free_days SMALLINT UNSIGNED NOT NULL DEFAULT 0,
      minimum_interest_amount DECIMAL(14,2) NULL,
      maximum_interest_amount DECIMAL(14,2) NULL,
      processing_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      other_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      loan_date DATE NOT NULL,
      maturity_date DATE NOT NULL,
      payment_frequency VARCHAR(20) NOT NULL,
      loan_status VARCHAR(20) NOT NULL DEFAULT 'Active',
      release_status VARCHAR(30) NOT NULL DEFAULT 'Not Ready',
      gold_released_at DATETIME NULL,
      gold_released_to VARCHAR(150) NULL,
      notes TEXT NULL,
      gold_image_url VARCHAR(255) NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT fk_loans_customer FOREIGN KEY (customer_id)
        REFERENCES loan_customers(id) ON DELETE RESTRICT,
      INDEX idx_loans_customer_status (customer_id, loan_status),
      INDEX idx_loans_maturity_status (maturity_date, loan_status),
      UNIQUE KEY uq_loans_gold_pledge_number (gold_pledge_number)
    )
  `);
  const [loanColumns] = await pool.query('SHOW COLUMNS FROM loans');
  const existingColumns = new Set(loanColumns.map((column) => column.Field));
  const loanColumnMigrations = {
    outstanding_principal: 'DECIMAL(14,2) NULL AFTER principal_amount',
    release_status: "VARCHAR(30) NOT NULL DEFAULT 'Not Ready' AFTER loan_status",
    gold_released_at: 'DATETIME NULL AFTER release_status',
    gold_released_to: 'VARCHAR(150) NULL AFTER gold_released_at',
    fixed_interest_amount: 'DECIMAL(14,2) NULL AFTER interest_rate',
    custom_period_days: 'SMALLINT UNSIGNED NULL AFTER interest_frequency',
    gold_rate_per_gram: 'DECIMAL(14,2) NULL AFTER gold_valuation',
    metal_type: "VARCHAR(100) NOT NULL DEFAULT 'Gold' AFTER jewellery_type",
    gold_purity: 'VARCHAR(50) NOT NULL AFTER metal_type',
    rate_unit: "ENUM('gram', 'carat') NOT NULL DEFAULT 'gram' AFTER gold_rate_per_gram",
    gold_rate_date: 'DATE NULL AFTER gold_rate_per_gram',
    gold_image_url: 'VARCHAR(255) NULL AFTER notes',
    manual_bill_no: 'VARCHAR(100) NULL AFTER loan_number',
    invest_shop: 'VARCHAR(150) NULL AFTER manual_bill_no'
  };
  for (const [column, definition] of Object.entries(loanColumnMigrations)) {
    if (!existingColumns.has(column)) {
      await pool.query(`ALTER TABLE loans ADD COLUMN \`${column}\` ${definition}`);
    }
  }
  const metalTypeColumn = loanColumns.find((column) => column.Field === 'metal_type');
  if (metalTypeColumn && !/^varchar\(100\)/i.test(metalTypeColumn.Type)) {
    await pool.query("ALTER TABLE loans MODIFY metal_type VARCHAR(100) NOT NULL DEFAULT 'Gold'");
  }
  const goldPurityColumn = loanColumns.find((column) => column.Field === 'gold_purity');
  if (goldPurityColumn && !/^varchar\(50\)/i.test(goldPurityColumn.Type)) {
    await pool.query('ALTER TABLE loans MODIFY gold_purity VARCHAR(50) NOT NULL');
  }
  await pool.query('UPDATE loans SET outstanding_principal = principal_amount WHERE outstanding_principal IS NULL');
  const [simpleLoansWithoutInterestAmount] = await pool.query(
    "SELECT * FROM loans WHERE interest_type = 'simple' AND fixed_interest_amount IS NULL"
  );
  for (const loan of simpleLoansWithoutInterestAmount) {
    const interestAmount = calculateEstimatedInterest(loan);
    if (interestAmount != null) {
      await pool.execute(
        "UPDATE loans SET fixed_interest_amount = ? WHERE id = ? AND interest_type = 'simple' AND fixed_interest_amount IS NULL",
        [interestAmount, loan.id]
      );
    }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_renewals (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      loan_id BIGINT UNSIGNED NOT NULL,
      renewal_date DATE NOT NULL,
      period_start_date DATE NOT NULL,
      previous_maturity_date DATE NOT NULL,
      new_maturity_date DATE NULL,
      payment_amount DECIMAL(14,2) NOT NULL,
      interest_paid DECIMAL(14,2) NOT NULL,
      interest_discount DECIMAL(14,2) NOT NULL DEFAULT 0,
      late_payment_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      principal_paid DECIMAL(14,2) NOT NULL,
      principal_before DECIMAL(14,2) NOT NULL,
      principal_after DECIMAL(14,2) NOT NULL,
      accrued_interest DECIMAL(14,2) NOT NULL,
      fund_account_id BIGINT UNSIGNED NULL,
      payment_method VARCHAR(40) NULL,
      reference_number VARCHAR(100) NULL,
      discount_notes TEXT NULL,
      idempotency_key VARCHAR(150) NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_loan_renewals_loan FOREIGN KEY (loan_id)
        REFERENCES loans(id) ON DELETE RESTRICT,
      INDEX idx_loan_renewals_loan_date (loan_id, renewal_date, id)
    )
  `);
  const [renewalColumns] = await pool.query('SHOW COLUMNS FROM loan_renewals');
  const existingRenewalColumns = new Set(renewalColumns.map((column) => column.Field));
  const renewalColumnMigrations = {
    new_maturity_date: 'DATE NULL AFTER previous_maturity_date',
    late_payment_fee: 'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER interest_paid',
    interest_discount: 'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER interest_paid',
    fund_account_id: 'BIGINT UNSIGNED NULL AFTER accrued_interest',
    payment_method: 'VARCHAR(40) NULL AFTER fund_account_id',
    reference_number: 'VARCHAR(100) NULL AFTER payment_method',
    discount_notes: 'TEXT NULL AFTER reference_number',
    idempotency_key: 'VARCHAR(150) NULL AFTER reference_number'
  };
  for (const [column, definition] of Object.entries(renewalColumnMigrations)) {
    if (!existingRenewalColumns.has(column)) {
      await pool.query(`ALTER TABLE loan_renewals ADD COLUMN \`${column}\` ${definition}`);
    }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_review_actions (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      loan_id BIGINT UNSIGNED NOT NULL,
      action_type ENUM('notice_sent', 'suspended', 'reinstated') NOT NULL,
      notice_method VARCHAR(20) NULL,
      customer_message TEXT NULL,
      notes TEXT NOT NULL,
      created_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_loan_review_actions_loan FOREIGN KEY (loan_id)
        REFERENCES loans(id) ON DELETE RESTRICT,
      INDEX idx_loan_review_actions_loan_date (loan_id, created_at, id)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS loan_gold_releases (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      loan_id BIGINT UNSIGNED NOT NULL UNIQUE,
      released_at DATETIME NOT NULL,
      released_to VARCHAR(150) NOT NULL,
      confirmed_customer_signature BOOLEAN NOT NULL,
      signed_document_url VARCHAR(255) NOT NULL,
      outstanding_principal_at_release DECIMAL(14,2) NOT NULL DEFAULT 0,
      accrued_interest_at_release DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_due_at_release DECIMAL(14,2) NOT NULL DEFAULT 0,
      notes TEXT NULL,
      released_by BIGINT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT fk_loan_gold_releases_loan FOREIGN KEY (loan_id)
        REFERENCES loans(id) ON DELETE RESTRICT
    )
  `);
  const [releaseColumns] = await pool.query('SHOW COLUMNS FROM loan_gold_releases');
  const existingReleaseColumns = new Set(releaseColumns.map((column) => column.Field));
  const releaseColumnMigrations = {
    signed_document_url: 'VARCHAR(255) NULL AFTER confirmed_customer_signature',
    outstanding_principal_at_release: 'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER signed_document_url',
    accrued_interest_at_release: 'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER outstanding_principal_at_release',
    total_due_at_release: 'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER accrued_interest_at_release'
  };
  for (const [column, definition] of Object.entries(releaseColumnMigrations)) {
    if (!existingReleaseColumns.has(column)) {
      await pool.query(`ALTER TABLE loan_gold_releases ADD COLUMN \`${column}\` ${definition}`);
    }
  }
  await pool.query(`
    UPDATE loans l
    LEFT JOIN loan_gold_releases r ON r.loan_id = l.id
    SET l.release_status = IF(r.id IS NULL, 'Pending Release', 'Released'),
      l.loan_status = IF(r.id IS NULL, 'Active', 'Completed'),
      l.gold_released_at = r.released_at,
      l.gold_released_to = r.released_to
    WHERE l.outstanding_principal = 0
  `);
  const [pledgeIndex] = await pool.query("SHOW INDEX FROM loans WHERE Key_name = 'uq_loans_gold_pledge_number'");
  if (pledgeIndex.length === 0) {
    const [[{ duplicateCount }]] = await pool.query(`
      SELECT COUNT(*) AS duplicateCount FROM (
        SELECT gold_pledge_number FROM loans
        GROUP BY gold_pledge_number HAVING COUNT(*) > 1
      ) duplicates
    `);
    if (duplicateCount === 0) {
      await pool.query('ALTER TABLE loans ADD UNIQUE KEY uq_loans_gold_pledge_number (gold_pledge_number)');
    } else {
      console.warn('Skipped unique gold pledge number index migration because duplicate existing values need manual review.');
    }
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS interest_types (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      type_key VARCHAR(30) NOT NULL UNIQUE,
      label VARCHAR(80) NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
  for (const [typeKey, label] of INTEREST_TYPES) {
    await pool.execute(
      `INSERT INTO interest_types (type_key, label) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE label = VALUES(label)`,
      [typeKey, label]
    );
  }
}

async function listGoldReleaseEligible() {
  const [rows] = await pool.query(`
    SELECT l.*, c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
      COALESCE((
        SELECT SUM(renewal.payment_amount)
        FROM loan_renewals renewal
        WHERE renewal.loan_id = l.id
      ), 0) AS amount_paid,
      c.address AS customer_address, c.city AS customer_city, c.district AS customer_district,
      c.state AS customer_state, c.pincode AS customer_pincode
    FROM loans l JOIN loan_customers c ON c.id = l.customer_id
    WHERE l.outstanding_principal = 0 AND l.release_status <> 'Released'
    ORDER BY l.updated_at DESC, l.id DESC
  `);
  return rows;
}

async function getGoldReleaseDetails(id) {
  const loan = await getLoanById(id);
  if (!loan) return null;
  const [[dateRow]] = await pool.query(
    "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS release_date"
  );
  const [releases] = await pool.execute(
    `SELECT id, released_at, released_to, confirmed_customer_signature, signed_document_url,
       outstanding_principal_at_release, accrued_interest_at_release, total_due_at_release, notes, released_by
     FROM loan_gold_releases WHERE loan_id = ?`,
    [id]
  );
  return {
    loan,
    release: releases[0] || null,
    preview: makeRenewalPreview(loan, dateRow.release_date)
  };
}

async function releaseGold(id, releasedTo, notes, signedDocumentUrl, releasedBy, releaseWithBalance = false) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [loans] = await connection.execute(
      'SELECT * FROM loans WHERE id = ? FOR UPDATE',
      [id]
    );
    if (!loans.length) {
      const error = new Error('Loan not found');
      error.code = 'LOAN_NOT_FOUND';
      throw error;
    }
    const loan = loans[0];
    const [existingReleases] = await connection.execute(
      'SELECT id FROM loan_gold_releases WHERE loan_id = ? FOR UPDATE',
      [id]
    );
    if (loan.release_status === 'Released' || existingReleases.length) {
      const error = new Error('Gold has already been released for this loan');
      error.code = 'GOLD_ALREADY_RELEASED';
      throw error;
    }
    const [[dateRow]] = await connection.query(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS release_date, CURRENT_TIMESTAMP() AS released_at"
    );
    const releasePreview = makeRenewalPreview(loan, dateRow.release_date);
    const hasBalance = releasePreview.total_due > 0;
    if (hasBalance && !releaseWithBalance) {
      const error = new Error('The loan must be fully paid before gold can be released');
      error.code = 'LOAN_BALANCE_REMAINING';
      throw error;
    }
    if (hasBalance && loan.loan_status !== 'Active') {
      const error = new Error('Only active loans can be released with a balance remaining');
      error.code = 'LOAN_NOT_ACTIVE';
      throw error;
    }
    if (hasBalance && !String(notes || '').trim()) {
      const error = new Error('Enter a reason for releasing the gold while a balance remains due');
      error.code = 'RELEASE_BALANCE_NOTES_REQUIRED';
      throw error;
    }
    const recipient = String(releasedTo || '').trim();
    if (!recipient || recipient.length > 150) {
      const error = new Error('Enter the name of the person receiving the gold');
      error.code = 'INVALID_RELEASE_RECIPIENT';
      throw error;
    }
    if (!signedDocumentUrl) {
      const error = new Error('Upload the signed gold release document before completing the release');
      error.code = 'SIGNED_RELEASE_DOCUMENT_REQUIRED';
      throw error;
    }
    await connection.execute(
      `INSERT INTO loan_gold_releases
        (loan_id, released_at, released_to, confirmed_customer_signature, signed_document_url,
         outstanding_principal_at_release, accrued_interest_at_release, total_due_at_release, notes, released_by)
       VALUES (?, ?, ?, TRUE, ?, ?, ?, ?, ?, ?)`,
      [
        id, dateRow.released_at, recipient, signedDocumentUrl,
        releasePreview.current_principal.toFixed(2), releasePreview.accrued_interest.toFixed(2),
        releasePreview.total_due.toFixed(2), notes ? String(notes).trim().slice(0, 2000) : null,
        releasedBy || null
      ]
    );
    await connection.execute(
      `UPDATE loans SET loan_status = ?, release_status = ?,
        gold_released_at = ?, gold_released_to = ? WHERE id = ?`,
      [
        hasBalance ? 'Active' : 'Completed',
        hasBalance ? 'Released with Balance' : 'Released',
        dateRow.released_at, recipient, id
      ]
    );
    const details = await getGoldReleaseDetailsFrom(connection, id);
    await connection.commit();
    return details;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function getGoldReleaseDetailsFrom(connection, id) {
  const loan = await getLoanByIdFrom(connection, id);
  if (!loan) return null;
  const [[dateRow]] = await connection.query(
    "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS release_date"
  );
  const [releases] = await connection.execute(
    `SELECT id, released_at, released_to, confirmed_customer_signature, signed_document_url,
       outstanding_principal_at_release, accrued_interest_at_release, total_due_at_release, notes, released_by
     FROM loan_gold_releases WHERE loan_id = ?`,
    [id]
  );
  return {
    loan,
    release: releases[0] || null,
    preview: makeRenewalPreview(loan, dateRow.release_date)
  };
}

async function listInterestTypes() {
  const [rows] = await pool.query(
    'SELECT type_key, label, enabled FROM interest_types ORDER BY id'
  );
  return rows;
}

async function setInterestTypeEnabled(typeKey, enabled) {
  const [result] = await pool.execute(
    'UPDATE interest_types SET enabled = ? WHERE type_key = ?',
    [enabled, typeKey]
  );
  return result.affectedRows > 0;
}

async function listLoans(dateRange = {}) {
  const conditions = [];
  const values = [];
  addDateRangeCondition(conditions, values, 'l.loan_date', dateRange);
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const [rows] = await pool.execute(`
    SELECT l.*, c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
      c.address AS customer_address, c.city AS customer_city, c.district AS customer_district,
      c.state AS customer_state, c.pincode AS customer_pincode, c.email AS customer_email,
      c.alternate_mobile AS customer_alternate_mobile, c.date_of_birth AS customer_date_of_birth,
      c.gender AS customer_gender, c.occupation AS customer_occupation,
      c.kyc_status AS customer_kyc_status, c.guarantor_name, c.guarantor_mobile,
      c.guarantor_email, c.guarantor_relationship, c.guarantor_address
    FROM loans l JOIN loan_customers c ON c.id = l.customer_id
    ${where}
    ORDER BY l.created_at DESC, l.id DESC
  `, values);
  const [[dateRow]] = await pool.query(
    "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
  );
  return rows.map((loan) => ({
    ...loan,
    interest_due: loan.release_status === 'Released' || loan.loan_status === 'Completed'
      ? 0
      : makeRenewalPreview(loan, dateRow.today).accrued_interest
  }));
}

function asDateString(value) {
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }
  return String(value || '').slice(0, 10);
}

function validDateOnly(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function earliestRenewalStartDate(loan, renewals = []) {
  const firstRenewal = [...renewals].sort((a, b) => (
    asDateString(a.renewal_date).localeCompare(asDateString(b.renewal_date))
    || Number(a.id) - Number(b.id)
  ))[0];
  const periodStartDate = asDateString(firstRenewal?.period_start_date || loan.loan_date);
  const loanDate = asDateString(loan.loan_date);
  return periodStartDate > loanDate ? periodStartDate : loanDate;
}

function assertRenewalDate(loan, renewalDate, renewals = []) {
  const earliestDate = earliestRenewalStartDate(loan, renewals);
  if (
    !validDateOnly(renewalDate)
    || renewalDate > MAX_RENEWAL_PAYMENT_DATE
    || (earliestDate && renewalDate < earliestDate)
  ) {
    const error = new Error(
      `Payment date must be between ${earliestDate} and the latest supported date of 31-01-9999`
    );
    error.code = 'INVALID_RENEWAL_DATE';
    throw error;
  }
}

function dateAtUtc(value) {
  const text = asDateString(value);
  const [year, month, day] = text.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function daysBetween(start, end) {
  return Math.max(0, Math.round((dateAtUtc(end) - dateAtUtc(start)) / 86400000));
}

function estimatePeriodCount(days, frequency, convention, customDays) {
  const yearDays = convention === 'actual_365' ? 365 : 360;
  const divisor = {
    daily: 1,
    weekly: 7,
    monthly: yearDays / 12,
    quarterly: yearDays / 4,
    half_yearly: yearDays / 2,
    yearly: yearDays,
    custom_period: Math.max(1, Number(customDays) || 30)
  }[frequency] || yearDays / 12;
  return days / divisor;
}

function calculateEstimatedInterest(loan) {
  const principal = Number(loan.outstanding_principal ?? loan.principal_amount);
  const rate = Number(loan.interest_rate);
  const start = asDateString(loan.interest_calculation_start_date);
  const end = asDateString(loan.maturity_date);
  const convention = loan.day_count_convention || 'actual_365';
  if (!(principal >= 0) || !(rate >= 0) || !start || !end) return null;
  if (principal === 0) return '0.00';

  let days;
  if (convention === '30_360') {
    const [fromYear, fromMonth, fromDay] = start.split('-').map(Number);
    const [toYear, toMonth, toDay] = end.split('-').map(Number);
    days = Math.max(
      0,
      (toYear - fromYear) * 360 + (toMonth - fromMonth) * 30
        + Math.min(toDay, 30) - Math.min(fromDay, 30)
    );
  } else {
    days = daysBetween(start, end);
  }
  const eligibleDays = Math.max(
    0,
    days - Number(loan.interest_free_days || 0) - Number(loan.grace_period_days || 0)
  );
  const periods = estimatePeriodCount(
    eligibleDays,
    loan.interest_frequency,
    convention,
    loan.custom_period_days
  );
  let interest;
  if (loan.interest_type === 'fixed') {
    interest = Number(loan.fixed_interest_amount || 0) * periods;
  } else if (loan.interest_type === 'compound') {
    const compoundPeriods = estimatePeriodCount(
      eligibleDays,
      loan.compounding_frequency || 'monthly',
      convention,
      loan.custom_period_days
    );
    const ratePerCompoundPeriod = rate / 100 * periods / Math.max(compoundPeriods, Number.EPSILON);
    interest = principal * ((1 + ratePerCompoundPeriod) ** compoundPeriods - 1);
  } else if (loan.interest_type === 'reducing_balance') {
    const paymentPeriods = loan.payment_frequency === 'bullet'
      ? 1
      : Math.max(1, estimatePeriodCount(
        eligibleDays,
        loan.payment_frequency,
        convention,
        loan.custom_period_days
      ));
    const principalPerPeriod = principal / paymentPeriods;
    interest = 0;
    for (let index = 0; index < paymentPeriods; index += 1) {
      const outstanding = Math.max(0, principal - principalPerPeriod * index);
      interest += outstanding * rate / 100 * (periods / paymentPeriods);
    }
  } else {
    interest = principal * rate / 100 * periods;
  }
  if (Number(loan.minimum_interest_amount) > 0) {
    interest = Math.max(interest, Number(loan.minimum_interest_amount));
  }
  if (Number(loan.maximum_interest_amount) > 0) {
    interest = Math.min(interest, Number(loan.maximum_interest_amount));
  }
  return (Math.round(interest * 100) / 100).toFixed(2);
}

function addDays(value, days) {
  const date = dateAtUtc(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function addMonths(value, months) {
  const date = dateAtUtc(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

function isLoanReviewDue(loan, today) {
  const loanDate = asDateString(loan.loan_date);
  const maturityDate = asDateString(loan.maturity_date);
  const todayDate = asDateString(today);
  return Boolean(loanDate && maturityDate)
    && ['Active', 'Suspended'].includes(loan.loan_status)
    && loan.release_status !== 'Released'
    && Number(loan.outstanding_principal ?? loan.principal_amount) > 0
    && maturityDate < todayDate
    && addMonths(loanDate, 15) <= todayDate;
}

function monthPeriodsBetween(start, end) {
  const startDate = dateAtUtc(start);
  const endDate = dateAtUtc(end);
  let fullMonths = (endDate.getUTCFullYear() - startDate.getUTCFullYear()) * 12
    + endDate.getUTCMonth() - startDate.getUTCMonth();
  while (fullMonths > 0 && addMonths(start, fullMonths) > asDateString(end)) fullMonths -= 1;
  const periodStart = addMonths(start, fullMonths);
  const nextPeriod = addMonths(periodStart, 1);
  const partial = daysBetween(periodStart, end) / Math.max(1, daysBetween(periodStart, nextPeriod));
  return fullMonths + partial;
}

function periodsBetween(start, end, frequency, customDays) {
  const days = daysBetween(start, end);
  switch (frequency) {
    case 'daily': return days;
    case 'weekly': return days / 7;
    case 'quarterly': return monthPeriodsBetween(start, end) / 3;
    case 'half_yearly': return monthPeriodsBetween(start, end) / 6;
    case 'yearly':
    case 'annual': return monthPeriodsBetween(start, end) / 12;
    case 'custom_period': return days / Math.max(1, Number(customDays) || 30);
    case 'monthly':
    default: return monthPeriodsBetween(start, end);
  }
}

function calculateRenewalInterest(loan, periodStart, renewalDate, principal) {
  const eligibleStart = addDays(
    periodStart,
    Number(loan.interest_free_days || 0) + Number(loan.grace_period_days || 0)
  );
  const start = eligibleStart > renewalDate ? renewalDate : eligibleStart;
  const periods = periodsBetween(start, renewalDate, loan.interest_frequency, loan.custom_period_days);
  const rate = Number(loan.interest_rate || 0) / 100;
  let interest;
  if (loan.interest_type === 'fixed') {
    interest = Number(loan.fixed_interest_amount || 0) * periods;
  } else if (loan.interest_type === 'compound') {
    const compoundPeriods = periodsBetween(
      start,
      renewalDate,
      loan.compounding_frequency || 'monthly',
      loan.custom_period_days
    );
    interest = compoundPeriods > 0
      ? principal * ((1 + (rate * periods / compoundPeriods)) ** compoundPeriods - 1)
      : 0;
  } else {
    interest = principal * rate * periods;
  }
  if (periods > 0 && Number(loan.minimum_interest_amount) > 0) {
    interest = Math.max(interest, Number(loan.minimum_interest_amount));
  }
  if (Number(loan.maximum_interest_amount) > 0) {
    interest = Math.min(interest, Number(loan.maximum_interest_amount));
  }
  return roundMoney(interest);
}

function makeRenewalPreview(loan, renewalDate) {
  const principal = roundMoney(Number(loan.outstanding_principal ?? loan.principal_amount));
  const periodStartDate = asDateString(loan.interest_calculation_start_date);
  const maturityDate = asDateString(loan.maturity_date);
  const regularInterestEnd = maturityDate && maturityDate < renewalDate ? maturityDate : renewalDate;
  const regularInterest = calculateRenewalInterest(
    loan,
    periodStartDate,
    regularInterestEnd,
    principal
  );
  const lateRate = Number(loan.late_payment_interest_rate || 0);
  const latePaymentFee = maturityDate && renewalDate > maturityDate && lateRate > 0
    ? roundMoney(principal * lateRate / 100
      * periodsBetween(maturityDate, renewalDate, loan.interest_frequency, loan.custom_period_days))
    : 0;
  const accruedInterest = roundMoney(regularInterest + latePaymentFee);
  return {
    renewal_date: renewalDate,
    period_start_date: periodStartDate,
    current_principal: principal,
    regular_interest: regularInterest,
    late_payment_fee: latePaymentFee,
    accrued_interest: accruedInterest,
    total_due: roundMoney(principal + accruedInterest),
    minimum_payment: accruedInterest,
    next_maturity_date: addMonths(renewalDate, 11)
  };
}

function allocateRenewalPayment(preview, paymentAmount, interestDiscount = 0) {
  const amount = roundMoney(paymentAmount);
  interestDiscount = roundMoney(interestDiscount);
  const discountableInterest = roundMoney(preview.regular_interest ?? preview.accrued_interest);
  if (
    !Number.isFinite(interestDiscount)
    || interestDiscount < 0
    || interestDiscount > discountableInterest
  ) {
    const error = new Error('Interest discount cannot exceed regular interest accrued');
    error.code = 'INVALID_INTEREST_DISCOUNT';
    throw error;
  }
  const remainingInterest = roundMoney(preview.accrued_interest - interestDiscount);
  const interestPaid = Math.min(amount, remainingInterest);
  const principalPaid = Math.min(
    preview.current_principal,
    Math.max(0, roundMoney(amount - interestPaid))
  );
  return {
    paymentAmount: amount,
    interestPaid,
    interestDiscount,
    principalPaid,
    principalAfter: roundMoney(preview.current_principal - principalPaid)
  };
}

function replayRenewals(loan, existingRenewals, renewalsToReplay) {
  const orderedExisting = [...existingRenewals].sort((a, b) => (
    asDateString(a.renewal_date).localeCompare(asDateString(b.renewal_date))
    || Number(a.id) - Number(b.id)
  ));
  const earliest = orderedExisting[0];
  const state = {
    ...loan,
    outstanding_principal: loan.principal_amount,
    interest_calculation_start_date: earliest?.period_start_date || loan.loan_date,
    maturity_date: earliest?.previous_maturity_date || loan.maturity_date,
    loan_status: 'Active',
    release_status: 'Not Ready'
  };
  const events = [...renewalsToReplay].sort((a, b) => (
    asDateString(a.renewal_date).localeCompare(asDateString(b.renewal_date))
    || Number(a.id || Number.MAX_SAFE_INTEGER) - Number(b.id || Number.MAX_SAFE_INTEGER)
  ));
  const replayed = [];

  for (const event of events) {
    const date = asDateString(event.renewal_date);
    const preview = makeRenewalPreview(state, date);
    const amount = roundMoney(event.payment_amount);
    const interestDiscount = roundMoney(event.interest_discount || 0);
    const minimumPayment = Math.max(0, roundMoney(preview.minimum_payment - interestDiscount));
    const totalDue = Math.max(0, roundMoney(preview.total_due - interestDiscount));
    if (
      !Number.isFinite(interestDiscount)
      || interestDiscount < 0
      || interestDiscount > roundMoney(preview.regular_interest ?? preview.accrued_interest)
      || !(amount > 0)
      || amount < minimumPayment
      || amount > totalDue
    ) {
      const error = new Error(
        `Recorded payment on ${date} cannot be reconciled after recalculating earlier payments. No changes were made.`
      );
      error.code = 'RENEWAL_REPLAY_CONFLICT';
      throw error;
    }

    const allocation = allocateRenewalPayment(preview, amount, interestDiscount);
    const fullyRepaid = allocation.principalAfter === 0;
    const previousMaturityDate = asDateString(state.maturity_date);
    const newMaturityDate = fullyRepaid ? null : preview.next_maturity_date;
    const updatedEvent = {
      ...event,
      renewal_date: date,
      period_start_date: preview.period_start_date,
      previous_maturity_date: previousMaturityDate || null,
      new_maturity_date: newMaturityDate,
      payment_amount: amount.toFixed(2),
      interest_paid: allocation.interestPaid.toFixed(2),
      interest_discount: allocation.interestDiscount.toFixed(2),
      late_payment_fee: preview.late_payment_fee.toFixed(2),
      principal_paid: allocation.principalPaid.toFixed(2),
      principal_before: preview.current_principal.toFixed(2),
      principal_after: allocation.principalAfter.toFixed(2),
      accrued_interest: preview.accrued_interest.toFixed(2)
    };
    replayed.push(updatedEvent);
    state.outstanding_principal = allocation.principalAfter.toFixed(2);
    state.interest_calculation_start_date = date;
    state.maturity_date = newMaturityDate || previousMaturityDate;
    state.loan_status = 'Active';
    state.release_status = fullyRepaid ? 'Pending Release' : 'Not Ready';
  }

  return { loan: state, renewals: replayed };
}

function assertRenewalHistoryMatchesLoan(loan, renewals) {
  const replayed = replayRenewals(loan, renewals, renewals).loan;
  const principalMatches = Math.abs(
    roundMoney(replayed.outstanding_principal) - roundMoney(loan.outstanding_principal ?? loan.principal_amount)
  ) < 0.01;
  const startMatches = asDateString(replayed.interest_calculation_start_date)
    === asDateString(loan.interest_calculation_start_date || loan.loan_date);
  const maturityMatches = asDateString(replayed.maturity_date) === asDateString(loan.maturity_date);
  if (!principalMatches || !startMatches || !maturityMatches) {
    const error = new Error(
      'This loan has payment history that does not match its current balance. Contact an administrator before recalculating payments.'
    );
    error.code = 'RENEWAL_REPLAY_CONFLICT';
    throw error;
  }
}

async function syncRenewalFundTransactions(connection, loan, renewal) {
  if (!renewal.idempotency_key) {
    const error = new Error(
      `Recorded payment on ${asDateString(renewal.renewal_date)} has no retry key and cannot be safely recalculated.`
    );
    error.code = 'RENEWAL_REPLAY_CONFLICT';
    throw error;
  }

  if (renewal.payment_method === 'Refinance' && !renewal.fund_account_id) {
    const [transactions] = await connection.execute(
      'SELECT id FROM fund_transactions WHERE idempotency_key IN (?, ?) FOR UPDATE',
      [`${renewal.idempotency_key}:principal`, `${renewal.idempotency_key}:interest`]
    );
    if (transactions.length) {
      const error = new Error('A refinance settlement is unexpectedly linked to cash transactions.');
      error.code = 'RENEWAL_REPLAY_CONFLICT';
      throw error;
    }
    return;
  }

  if (!renewal.fund_account_id) {
    const error = new Error(
      `Recorded payment on ${asDateString(renewal.renewal_date)} has no linked fund-account details and cannot be safely recalculated.`
    );
    error.code = 'RENEWAL_REPLAY_CONFLICT';
    throw error;
  }

  const portions = [
    {
      key: `${renewal.idempotency_key}:principal`,
      amount: Number(renewal.principal_paid),
      category: 'Customer Loan Repayment',
      description: 'Principal portion of loan repayment'
    },
    {
      key: `${renewal.idempotency_key}:interest`,
      amount: Number(renewal.interest_paid),
      category: 'Interest Collection',
      description: 'Interest portion of loan repayment'
    }
  ];

  for (const portion of portions) {
    const [transactions] = await connection.execute(
      'SELECT id FROM fund_transactions WHERE idempotency_key = ? FOR UPDATE',
      [portion.key]
    );
    if (portion.amount <= 0) {
      if (transactions.length) {
        await connection.execute(
          "UPDATE fund_transactions SET status = 'VOID' WHERE id = ?",
          [transactions[0].id]
        );
      }
      continue;
    }

    const values = [
      Number(renewal.fund_account_id),
      portion.category,
      renewal.renewal_date,
      portion.amount.toFixed(2),
      loan.customer_name,
      loan.loan_number,
      renewal.payment_method || 'Cash',
      renewal.reference_number || null,
      portion.description,
      portion.key,
      renewal.created_by || null
    ];
    if (transactions.length) {
      await connection.execute(
        `UPDATE fund_transactions SET account_id = ?, transaction_type = 'CREDIT', category = ?,
          transaction_date = ?, amount = ?, party_name = ?, related_reference = ?, payment_method = ?,
          reference_number = ?, description = ?, status = 'POSTED'
         WHERE id = ?`,
        [...values.slice(0, 9), transactions[0].id]
      );
    } else {
      await connection.execute(
        `INSERT INTO fund_transactions (
          account_id, transaction_type, category, transaction_date, amount, party_name,
          related_reference, payment_method, reference_number, description, idempotency_key, created_by
        ) VALUES (?, 'CREDIT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        values
      );
    }
  }
}

async function settleIncompleteLoanFromRefinance(
  connection, loan, settlementLoan, newLoan, existingRenewals, preview, requestKey
) {
  const allocation = allocateRenewalPayment(preview, preview.total_due);
  const idempotencyKey = `loan-refinance:${requestKey}:${newLoan.id}:${loan.id}`;
  const [insertResult] = await connection.execute(
    `INSERT INTO loan_renewals (
      loan_id, renewal_date, period_start_date, previous_maturity_date, new_maturity_date,
      payment_amount, interest_paid, interest_discount, late_payment_fee, principal_paid, principal_before,
      principal_after, accrued_interest, fund_account_id, payment_method, reference_number, discount_notes,
      idempotency_key, created_by
    ) VALUES (?, ?, ?, ?, NULL, ?, ?, 0, ?, ?, ?, ?, ?, NULL, 'Refinance', ?, ?, ?, ? )`,
    [
      loan.id, preview.renewal_date, preview.period_start_date, asDateString(settlementLoan.maturity_date),
      allocation.paymentAmount.toFixed(2), allocation.interestPaid.toFixed(2),
      preview.late_payment_fee.toFixed(2), allocation.principalPaid.toFixed(2),
      preview.current_principal.toFixed(2), allocation.principalAfter.toFixed(2),
      preview.accrued_interest.toFixed(2), newLoan.loan_number,
      null, idempotencyKey, newLoan.created_by || null
    ]
  );
  const newRenewal = {
    id: insertResult.insertId,
    loan_id: loan.id,
    renewal_date: preview.renewal_date,
    period_start_date: preview.period_start_date,
    previous_maturity_date: asDateString(settlementLoan.maturity_date),
    new_maturity_date: null,
    payment_amount: allocation.paymentAmount.toFixed(2),
    interest_paid: allocation.interestPaid.toFixed(2),
    interest_discount: '0.00',
    late_payment_fee: preview.late_payment_fee.toFixed(2),
    principal_paid: allocation.principalPaid.toFixed(2),
    principal_before: preview.current_principal.toFixed(2),
    principal_after: allocation.principalAfter.toFixed(2),
    accrued_interest: preview.accrued_interest.toFixed(2),
    fund_account_id: null,
    payment_method: 'Refinance',
    reference_number: newLoan.loan_number,
    discount_notes: null,
    idempotency_key: idempotencyKey,
    created_by: newLoan.created_by || null
  };
  const replay = replayRenewals(loan, existingRenewals, [...existingRenewals, newRenewal]);
  const replayedById = new Map(replay.renewals.map((renewal) => [Number(renewal.id), renewal]));
  const newRecalculated = replayedById.get(Number(newRenewal.id));
  await syncRenewalFundTransactions(connection, loan, newRecalculated);

  const finalLoan = replay.loan;
  if (loan.release_status === 'Released with Balance') {
    finalLoan.release_status = Number(finalLoan.outstanding_principal) === 0 ? 'Released' : 'Released with Balance';
    finalLoan.loan_status = Number(finalLoan.outstanding_principal) === 0 ? 'Completed' : 'Active';
  }
  const remainingPrincipal = Number(finalLoan.outstanding_principal);
  const fixedInterestAmount = loan.interest_type === 'simple'
    ? calculateEstimatedInterest({
      ...loan,
      principal_amount: remainingPrincipal,
      outstanding_principal: remainingPrincipal,
      interest_calculation_start_date: finalLoan.interest_calculation_start_date,
      maturity_date: finalLoan.maturity_date
    })
    : loan.fixed_interest_amount;
  await connection.execute(
    `UPDATE loans SET outstanding_principal = ?, fixed_interest_amount = ?,
      interest_calculation_start_date = ?, maturity_date = ?, loan_status = ?, release_status = ?
     WHERE id = ?`,
    [
      finalLoan.outstanding_principal, fixedInterestAmount,
      finalLoan.interest_calculation_start_date, finalLoan.maturity_date,
      finalLoan.loan_status, finalLoan.release_status, loan.id
    ]
  );
  return {
    loan_id: Number(loan.id),
    loan_number: loan.loan_number,
    settled_amount: allocation.paymentAmount.toFixed(2)
  };
}

function isIncompleteLoanRecord(loan) {
  const outstandingPrincipal = Number(loan.outstanding_principal ?? loan.principal_amount);
  const originalPrincipal = Number(loan.principal_amount);
  return loan.loan_status === 'Active'
    && outstandingPrincipal > 0
    && (loan.release_status === 'Released with Balance'
      || (Number.isFinite(originalPrincipal) && outstandingPrincipal < originalPrincipal - 0.01));
}

async function getLoanRenewal(id, requestedDate = null) {
  const connection = await pool.getConnection();
  try {
    const [[dateRow]] = await connection.query(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS renewal_date"
    );
    let loan = await getLoanByIdFrom(connection, id);
    if (!loan) return null;
    const [renewals] = await connection.execute(
      'SELECT * FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date, id',
      [id]
    );
    if (requestedDate) {
      assertRenewalDate(loan, requestedDate, renewals);
      assertRenewalHistoryMatchesLoan(loan, renewals);
    }
    const renewalDate = requestedDate || dateRow.renewal_date;
    if (requestedDate) {
      const historicalRenewals = renewals.filter(
        (renewal) => asDateString(renewal.renewal_date) <= renewalDate
      );
      const historicalLoan = replayRenewals(loan, renewals, historicalRenewals).loan;
      loan = {
        ...historicalLoan,
        loan_status: loan.loan_status,
        release_status: loan.release_status
      };
    }
    let preview = makeRenewalPreview(loan, renewalDate);
    const storedPrincipal = Number(loan.outstanding_principal ?? loan.principal_amount);
    if (!requestedDate && storedPrincipal > 0 && preview.total_due === 0 && loan.release_status !== 'Released') {
      await connection.execute(
        `UPDATE loans SET outstanding_principal = 0, release_status = 'Pending Release'
         WHERE id = ? AND outstanding_principal > 0 AND outstanding_principal < 0.5
           AND release_status <> 'Released'`,
        [id]
      );
      loan = await getLoanByIdFrom(connection, id);
      if (!loan) return null;
      preview = makeRenewalPreview(loan, renewalDate);
    }
    const [history] = await connection.execute(
      `SELECT id, renewal_date, period_start_date, previous_maturity_date, new_maturity_date,
        payment_amount, interest_paid, interest_discount, discount_notes, late_payment_fee,
        principal_paid, principal_before, principal_after, payment_method, reference_number,
        accrued_interest, created_at
       FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date DESC, id DESC`,
      [id]
    );
    const reviewActions = await getLoanReviewActionsFrom(connection, id);
    return {
      loan,
      preview,
      earliest_payment_date: earliestRenewalStartDate(loan, renewals),
      history,
      reviewActions
    };
  } finally {
    connection.release();
  }
}

async function getLoanReviewActionsFrom(connection, id) {
  const [rows] = await connection.execute(
    `SELECT id, action_type, notice_method, customer_message, notes, created_by, created_at
     FROM loan_review_actions WHERE loan_id = ? ORDER BY created_at DESC, id DESC`,
    [id]
  );
  return rows;
}

async function recordLoanReviewAction(id, action, details, adminUserId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [loans] = await connection.execute(
      'SELECT * FROM loans WHERE id = ? FOR UPDATE',
      [id]
    );
    if (!loans.length) {
      const error = new Error('Loan not found');
      error.code = 'LOAN_NOT_FOUND';
      throw error;
    }

    const loan = loans[0];
    const [[dateRow]] = await connection.query(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS today"
    );
    if (!isLoanReviewDue(loan, dateRow.today)) {
      const error = new Error('This loan has not reached the eligible 15-month review point');
      error.code = 'LOAN_REVIEW_NOT_DUE';
      throw error;
    }

    const notes = String(details?.notes || '').trim();
    if (!notes || notes.length > 2000) {
      const error = new Error('Review notes are required and must be 2,000 characters or fewer');
      error.code = 'INVALID_REVIEW_NOTES';
      throw error;
    }

    let method = null;
    let message = null;
    if (action === 'notice_sent') {
      const allowedMethods = new Set(['sms', 'whatsapp', 'call', 'letter', 'in_person', 'other']);
      method = String(details?.notice_method || '').trim().toLowerCase();
      message = String(details?.customer_message || '').trim();
      if (!allowedMethods.has(method) || !message || message.length > 4000) {
        const error = new Error('Choose a valid notice method and provide a customer message of at most 4,000 characters');
        error.code = 'INVALID_REVIEW_NOTICE';
        throw error;
      }
      if (!['Active', 'Suspended'].includes(loan.loan_status)) {
        const error = new Error('Notice can only be recorded for an active or suspended loan');
        error.code = 'LOAN_NOT_ACTIVE';
        throw error;
      }
    } else if (action === 'suspend') {
      if (loan.loan_status !== 'Active') {
        const error = new Error('Only active loans can be suspended');
        error.code = 'LOAN_NOT_ACTIVE';
        throw error;
      }
      const [[latestAction]] = await connection.execute(
        `SELECT action_type FROM loan_review_actions
         WHERE loan_id = ?
         ORDER BY created_at DESC, id DESC LIMIT 1`,
        [id]
      );
      if (latestAction?.action_type !== 'notice_sent') {
        const error = new Error('Record a customer notice before suspending renewal');
        error.code = 'REVIEW_NOTICE_REQUIRED';
        throw error;
      }
      await connection.execute(
        "UPDATE loans SET loan_status = 'Suspended' WHERE id = ?",
        [id]
      );
    } else if (action === 'reinstate') {
      if (loan.loan_status !== 'Suspended') {
        const error = new Error('Only suspended loans can be reinstated');
        error.code = 'LOAN_NOT_SUSPENDED';
        throw error;
      }
      await connection.execute(
        "UPDATE loans SET loan_status = 'Active' WHERE id = ?",
        [id]
      );
    } else {
      const error = new Error('Unsupported loan review action');
      error.code = 'INVALID_REVIEW_ACTION';
      throw error;
    }

    await connection.execute(
      `INSERT INTO loan_review_actions
        (loan_id, action_type, notice_method, customer_message, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        id,
        action === 'suspend' ? 'suspended' : action === 'reinstate' ? 'reinstated' : action,
        method,
        message,
        notes,
        adminUserId || null
      ]
    );
    const updatedLoan = await getLoanByIdFrom(connection, id);
    const reviewActions = await getLoanReviewActionsFrom(connection, id);
    await connection.commit();
    return { loan: updatedLoan, reviewActions };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function renewLoan(id, paymentAmount, adminUserId, paymentDetails) {
  const renewalDetails = {
    account_id: paymentDetails?.account_id ? Number(paymentDetails.account_id) : null,
    payment_method: paymentDetails?.payment_method || 'Cash',
    payment_date: paymentDetails?.payment_date || null,
    reference_number: paymentDetails?.reference_number || null,
    idempotency_key: paymentDetails?.idempotency_key || crypto.randomUUID(),
    interest_discount: roundMoney(paymentDetails?.interest_discount || 0),
    discount_notes: String(paymentDetails?.discount_notes || '').trim()
  };
  if (!Number.isFinite(renewalDetails.interest_discount) || renewalDetails.interest_discount < 0) {
    const error = new Error('Enter a valid interest discount amount');
    error.code = 'INVALID_INTEREST_DISCOUNT';
    throw error;
  }
  if (renewalDetails.discount_notes.length > 2000) {
    const error = new Error('Interest discount reason must be 2000 characters or fewer');
    error.code = 'INVALID_INTEREST_DISCOUNT';
    throw error;
  }
  if (renewalDetails.account_id != null && !Number.isInteger(renewalDetails.account_id)) {
    const error = new Error('Select a valid fund account');
    error.code = 'INVALID_RENEWAL_PAYMENT';
    throw error;
  }
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [loans] = await connection.execute(
      'SELECT * FROM loans WHERE id = ? FOR UPDATE',
      [id]
    );
    if (!loans.length) {
      const error = new Error('Loan not found');
      error.code = 'LOAN_NOT_FOUND';
      throw error;
    }
    const loan = await getLoanByIdFrom(connection, id);
    const [previousRenewals] = await connection.execute(
      'SELECT * FROM loan_renewals WHERE idempotency_key = ? LIMIT 1',
      [renewalDetails.idempotency_key]
    );
    if (previousRenewals.length) {
      const error = new Error('This renewal payment was already submitted. Reload the loan before trying again.');
      error.code = 'DUPLICATE_RENEWAL';
      throw error;
    }
    const [fundAccounts] = renewalDetails.account_id
      ? await connection.execute(
        'SELECT id, is_active FROM fund_accounts WHERE id = ? FOR UPDATE',
        [renewalDetails.account_id]
      )
      : await connection.execute(
        `SELECT id, is_active FROM fund_accounts WHERE is_active = TRUE
         ORDER BY CASE WHEN account_type = 'Cash' THEN 0 ELSE 1 END, id LIMIT 1 FOR UPDATE`
      );
    if (!fundAccounts.length || !fundAccounts[0].is_active) {
      const error = new Error('No active fund account is available to record this payment');
      error.code = 'FUND_ACCOUNT_NOT_FOUND';
      throw error;
    }
    renewalDetails.account_id = Number(fundAccounts[0].id);
    const [[dateRow]] = await connection.query(
      "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS renewal_date"
    );
    const [existingRenewals] = await connection.execute(
      'SELECT * FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date, id',
      [id]
    );
    assertRenewalHistoryMatchesLoan(loan, existingRenewals);
    if (renewalDetails.payment_date) {
      assertRenewalDate(loan, renewalDetails.payment_date, existingRenewals);
    }
    const renewalDate = renewalDetails.payment_date || dateRow.renewal_date;
    const renewalsThroughDate = existingRenewals.filter(
      (renewal) => asDateString(renewal.renewal_date) <= renewalDate
    );
    const loanAtPaymentDate = replayRenewals(loan, existingRenewals, renewalsThroughDate).loan;
    const preview = makeRenewalPreview(loanAtPaymentDate, renewalDate);
    const amount = roundMoney(paymentAmount);
    const interestDiscount = renewalDetails.interest_discount;
    if (interestDiscount > roundMoney(preview.regular_interest)) {
      const error = new Error('Interest discount cannot exceed regular interest accrued');
      error.code = 'INVALID_INTEREST_DISCOUNT';
      throw error;
    }
    const minimumPayment = Math.max(0, roundMoney(preview.minimum_payment - interestDiscount));
    const totalDue = Math.max(0, roundMoney(preview.total_due - interestDiscount));
    if (loan.release_status === 'Released') {
      const error = new Error('Gold has already been released and this loan is completed');
      error.code = 'LOAN_NOT_ACTIVE';
      throw error;
    }
    if (preview.total_due <= 0) {
      const error = new Error('This loan is fully paid. Complete gold release instead of renewing it.');
      error.code = 'LOAN_READY_FOR_GOLD_RELEASE';
      throw error;
    }
    if (loan.loan_status !== 'Active') {
      const error = new Error('Only active loans can be renewed');
      error.code = 'LOAN_NOT_ACTIVE';
      throw error;
    }
    if (!(amount > 0)) {
      const error = new Error('Enter a payment amount greater than zero');
      error.code = 'INVALID_RENEWAL_PAYMENT';
      throw error;
    }
    if (amount < minimumPayment) {
      const error = new Error(`The minimum payment is the accrued interest of ${minimumPayment}`);
      error.code = 'RENEWAL_PAYMENT_BELOW_INTEREST';
      throw error;
    }
    if (amount > totalDue) {
      const error = new Error(`Payment cannot exceed the total due of ${totalDue}`);
      error.code = 'RENEWAL_PAYMENT_EXCEEDS_DUE';
      throw error;
    }
    const allocation = allocateRenewalPayment(preview, amount, interestDiscount);
    const newRenewal = {
      loan_id: id,
      renewal_date: preview.renewal_date,
      period_start_date: preview.period_start_date,
      previous_maturity_date: asDateString(loanAtPaymentDate.maturity_date),
      payment_amount: amount.toFixed(2),
      interest_paid: allocation.interestPaid.toFixed(2),
      interest_discount: allocation.interestDiscount.toFixed(2),
      discount_notes: renewalDetails.discount_notes || null,
      late_payment_fee: preview.late_payment_fee.toFixed(2),
      principal_paid: allocation.principalPaid.toFixed(2),
      principal_before: preview.current_principal.toFixed(2),
      principal_after: allocation.principalAfter.toFixed(2),
      accrued_interest: preview.accrued_interest.toFixed(2),
      fund_account_id: renewalDetails.account_id,
      payment_method: renewalDetails.payment_method,
      reference_number: renewalDetails.reference_number || null,
      idempotency_key: renewalDetails.idempotency_key,
      created_by: adminUserId || null
    };
    const [insertResult] = await connection.execute(
      `INSERT INTO loan_renewals (
        loan_id, renewal_date, period_start_date, previous_maturity_date, new_maturity_date,
        payment_amount, interest_paid, interest_discount, late_payment_fee, principal_paid, principal_before,
        principal_after, accrued_interest, fund_account_id, payment_method, reference_number, discount_notes,
        idempotency_key, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? )`,
      [
        id, preview.renewal_date, preview.period_start_date, newRenewal.previous_maturity_date, null,
        newRenewal.payment_amount, newRenewal.interest_paid, newRenewal.interest_discount,
        newRenewal.late_payment_fee, newRenewal.principal_paid,
        newRenewal.principal_before, newRenewal.principal_after,
        newRenewal.accrued_interest, renewalDetails.account_id, renewalDetails.payment_method,
        renewalDetails.reference_number || null, newRenewal.discount_notes,
        renewalDetails.idempotency_key, adminUserId || null
      ]
    );
    newRenewal.id = insertResult.insertId;
    const replay = replayRenewals(loan, existingRenewals, [...existingRenewals, newRenewal]);
    const replayedById = new Map(replay.renewals.map((renewal) => [Number(renewal.id), renewal]));
    const dateFields = new Set(['period_start_date', 'previous_maturity_date', 'new_maturity_date']);
    for (const oldRenewal of existingRenewals) {
      const recalculated = replayedById.get(Number(oldRenewal.id));
      const changed = [
        'period_start_date', 'previous_maturity_date', 'new_maturity_date',
        'payment_amount', 'interest_paid', 'interest_discount', 'discount_notes',
        'late_payment_fee', 'principal_paid',
        'principal_before', 'principal_after', 'accrued_interest'
      ].some((field) => (
        dateFields.has(field)
          ? asDateString(oldRenewal[field]) !== asDateString(recalculated[field])
          : field === 'discount_notes'
            ? String(oldRenewal[field] || '') !== String(recalculated[field] || '')
          : Number(oldRenewal[field]) !== Number(recalculated[field])
      ));
      const fundEntriesChanged = ['interest_paid', 'principal_paid'].some(
        (field) => Number(oldRenewal[field]) !== Number(recalculated[field])
      );
      if (changed) {
        await connection.execute(
          `UPDATE loan_renewals SET period_start_date = ?, previous_maturity_date = ?, new_maturity_date = ?,
            payment_amount = ?, interest_paid = ?, interest_discount = ?, discount_notes = ?,
            late_payment_fee = ?, principal_paid = ?,
            principal_before = ?, principal_after = ?, accrued_interest = ? WHERE id = ?`,
          [
            recalculated.period_start_date, recalculated.previous_maturity_date, recalculated.new_maturity_date,
            recalculated.payment_amount, recalculated.interest_paid, recalculated.interest_discount,
            recalculated.discount_notes, recalculated.late_payment_fee,
            recalculated.principal_paid, recalculated.principal_before, recalculated.principal_after,
            recalculated.accrued_interest, oldRenewal.id
          ]
        );
        if (fundEntriesChanged) {
          await syncRenewalFundTransactions(connection, loan, recalculated);
        }
      }
    }
    const newRecalculated = replayedById.get(Number(newRenewal.id));
    await syncRenewalFundTransactions(connection, loan, newRecalculated);
    const finalLoan = replay.loan;
    if (loan.release_status === 'Released with Balance') {
      finalLoan.release_status = Number(finalLoan.outstanding_principal) === 0 ? 'Released' : 'Released with Balance';
      finalLoan.loan_status = Number(finalLoan.outstanding_principal) === 0 ? 'Completed' : 'Active';
    }
    const remainingPrincipal = Number(finalLoan.outstanding_principal);
    const calculatedInterest = calculateEstimatedInterest({
      ...loan,
      principal_amount: remainingPrincipal,
      outstanding_principal: remainingPrincipal,
      interest_calculation_start_date: finalLoan.interest_calculation_start_date,
      maturity_date: finalLoan.maturity_date
    });
    const fixedInterestAmount = loan.interest_type === 'simple'
      ? calculatedInterest
      : loan.fixed_interest_amount;
    await connection.execute(
      `UPDATE loans SET outstanding_principal = ?, fixed_interest_amount = ?,
        interest_calculation_start_date = ?, maturity_date = ?, loan_status = ?, release_status = ?
       WHERE id = ?`,
      [
        finalLoan.outstanding_principal, fixedInterestAmount,
        finalLoan.interest_calculation_start_date, finalLoan.maturity_date,
        finalLoan.loan_status, finalLoan.release_status, id
      ]
    );
    const updatedLoan = await getLoanByIdFrom(connection, id);
    const [history] = await connection.execute(
      `SELECT id, renewal_date, period_start_date, previous_maturity_date, new_maturity_date,
        payment_amount, interest_paid, interest_discount, discount_notes, late_payment_fee,
        principal_paid, principal_before, principal_after, payment_method, reference_number,
        accrued_interest, created_at
       FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date DESC, id DESC`,
      [id]
    );
    await connection.commit();
    return {
      renewal_id: newRenewal.id,
      payment_amount: amount,
      interest_paid: Number(newRecalculated.interest_paid),
      interest_discount: Number(newRecalculated.interest_discount),
      principal_paid: Number(newRecalculated.principal_paid),
      principal_after: Number(newRecalculated.principal_after),
      renewal_date: preview.renewal_date,
      new_maturity_date: newRecalculated.new_maturity_date,
      loan_status: finalLoan.loan_status,
      release_status: finalLoan.release_status,
      loan: updatedLoan,
      preview: makeRenewalPreview(updatedLoan, dateRow.renewal_date),
      history
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function getLoanRenewalHistory(id) {
  const [rows] = await pool.execute(
    `SELECT id, renewal_date, period_start_date, previous_maturity_date, new_maturity_date,
      payment_amount, interest_paid, interest_discount, discount_notes, late_payment_fee,
      principal_paid, principal_before, principal_after, payment_method, reference_number,
      accrued_interest, created_at
     FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date DESC, id DESC`,
    [id]
  );
  return rows;
}

async function getLoanById(id) {
  return getLoanByIdFrom(pool, id);
}

async function getLoanByIdFrom(connection, id) {
  const [rows] = await connection.execute(
    `SELECT l.*, c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
      c.address AS customer_address, c.city AS customer_city, c.district AS customer_district,
      c.state AS customer_state, c.pincode AS customer_pincode, c.email AS customer_email,
      c.alternate_mobile AS customer_alternate_mobile, c.date_of_birth AS customer_date_of_birth,
      c.gender AS customer_gender, c.occupation AS customer_occupation,
      c.guarantor_name, c.guarantor_mobile, c.guarantor_email,
      c.guarantor_relationship, c.guarantor_address, c.kyc_status AS customer_kyc_status
     FROM loans l JOIN loan_customers c ON c.id = l.customer_id
     WHERE l.id = ?`,
    [id]
  );
  return rows[0] || null;
}

async function listLoansForCustomer(customerId) {
  const [rows] = await pool.execute(
    `SELECT id, loan_number, manual_bill_no, invest_shop, customer_id, gold_pledge_number, jewellery_type, metal_type,
      gold_purity, net_gold_weight, principal_amount, outstanding_principal,
      interest_type, interest_rate, loan_date, maturity_date, loan_status,
      release_status, processing_fee, other_charges, created_at,
      COALESCE((
        SELECT SUM(renewal.payment_amount)
        FROM loan_renewals renewal
        WHERE renewal.loan_id = loans.id
      ), 0) AS amount_paid
     FROM loans WHERE customer_id = ? ORDER BY created_at DESC, id DESC`,
    [customerId]
  );
  return rows;
}

async function listLoansForUser(userId) {
  const [rows] = await pool.execute(
    `SELECT l.id, l.loan_number, l.manual_bill_no, l.invest_shop, l.customer_id, l.gold_pledge_number, l.jewellery_type,
      l.metal_type, l.gold_purity, l.net_gold_weight, l.principal_amount,
      l.outstanding_principal, l.interest_type, l.interest_rate, l.loan_date,
      l.maturity_date, l.loan_status, l.release_status, l.processing_fee,
      l.other_charges, l.created_at,
      c.full_name AS customer_name, c.customer_code
     FROM loans l
     JOIN loan_customers c ON c.id = l.customer_id
     WHERE c.user_id = ?
     ORDER BY l.created_at DESC, l.id DESC`,
    [userId]
  );
  return rows;
}


function allocateLoanDisbursement(amount, accounts) {
  const amountNumber = Number(amount);
  if (!Number.isFinite(amountNumber) || amountNumber <= 0) {
    const error = new Error('Enter a valid loan amount greater than zero');
    error.code = 'INVALID_LOAN_AMOUNT';
    throw error;
  }
  const amountCents = Math.round((amountNumber + Number.EPSILON) * 100);
  let remainingCents = amountCents;
  const allocations = [];
  let availableCents = 0;
  for (const account of accounts) {
    const balance = Number(account.balance);
    const balanceCents = Number.isFinite(balance) ? Math.max(0, Math.round((balance + Number.EPSILON) * 100)) : 0;
    availableCents += balanceCents;
    const debitCents = Math.min(remainingCents, balanceCents);
    if (debitCents > 0) {
      allocations.push({
        account_id: account.id,
        amount: (debitCents / 100).toFixed(2)
      });
      remainingCents -= debitCents;
    }
  }
  if (remainingCents > 0) {
    const error = new Error(`Insufficient available funds. Available balance: ${(availableCents / 100).toFixed(2)}.`);
    error.code = 'INSUFFICIENT_FUNDS';
    error.available_balance = (availableCents / 100).toFixed(2);
    throw error;
  }
  return allocations;
}

async function createLoan(loan, { idempotencyKey = crypto.randomUUID(), allowActiveLoan = false } = {}) {
  const connection = await pool.getConnection();
  let loanId;
  try {
    await connection.beginTransaction();
    const [customers] = await connection.execute(
      'SELECT id, full_name FROM loan_customers WHERE id = ? FOR UPDATE',
      [loan.customer_id]
    );
    if (!customers.length) {
      const error = new Error('Selected customer does not exist');
      error.code = 'CUSTOMER_NOT_FOUND';
      throw error;
    }
    const [types] = await connection.execute(
      'SELECT enabled FROM interest_types WHERE type_key = ? FOR UPDATE',
      [loan.interest_type]
    );
    if (!types.length || !types[0].enabled) {
      const error = new Error('Selected interest type is unavailable');
      error.code = 'INTEREST_TYPE_UNAVAILABLE';
      throw error;
    }
    const [existingDisbursements] = await connection.execute(
      `SELECT related_reference FROM fund_transactions
       WHERE idempotency_key LIKE ? AND status = 'POSTED'
       ORDER BY id LIMIT 1`,
      [`loan-disbursement:${idempotencyKey}:%`]
    );
    if (existingDisbursements.length) {
      const existingLoan = await getLoanByIdFrom(connection, existingDisbursements[0].related_reference);
      if (existingLoan) {
        const [refinanceSettlements] = await connection.execute(
          `SELECT previous_loan.id AS loan_id, previous_loan.loan_number,
            renewal.payment_amount AS settled_amount
           FROM loan_renewals renewal
           JOIN loans previous_loan ON previous_loan.id = renewal.loan_id
           WHERE renewal.reference_number = ? AND renewal.payment_method = 'Refinance'
           ORDER BY renewal.id DESC LIMIT 1`,
          [existingLoan.loan_number]
        );
        await connection.commit();
        if (!refinanceSettlements.length) return existingLoan;
        return {
          ...existingLoan,
          refinance: {
            ...refinanceSettlements[0],
            net_disbursed_amount: (
              Number(existingLoan.principal_amount) - Number(refinanceSettlements[0].settled_amount)
            ).toFixed(2)
          }
        };
      }
    }
    if (!existingDisbursements.length) {
      const [existingRefinances] = await connection.execute(
        `SELECT new_loan.id AS related_reference, previous_loan.id AS loan_id,
          previous_loan.loan_number, renewal.payment_amount AS settled_amount
         FROM loan_renewals renewal
         JOIN loans new_loan ON new_loan.loan_number = renewal.reference_number
         JOIN loans previous_loan ON previous_loan.id = renewal.loan_id
         WHERE renewal.idempotency_key LIKE ? AND renewal.payment_method = 'Refinance'
         ORDER BY renewal.id DESC LIMIT 1`,
        [`loan-refinance:${idempotencyKey}:%`]
      );
      if (existingRefinances.length) {
        const existingLoan = await getLoanByIdFrom(connection, existingRefinances[0].related_reference);
        if (existingLoan) {
          await connection.commit();
          return {
            ...existingLoan,
            refinance: {
              loan_id: existingRefinances[0].loan_id,
              loan_number: existingRefinances[0].loan_number,
              settled_amount: existingRefinances[0].settled_amount,
              net_disbursed_amount: (
                Number(existingLoan.principal_amount) - Number(existingRefinances[0].settled_amount)
              ).toFixed(2)
            }
          };
        }
      }
    }
    const [activeLoans] = await connection.execute(
      `SELECT * FROM loans
       WHERE customer_id = ? AND loan_status = 'Active'
       ORDER BY id FOR UPDATE`,
      [loan.customer_id]
    );
    if (activeLoans.length && !allowActiveLoan) {
      const error = new Error('This customer already has an active loan. Complete and release it before creating another loan.');
      error.code = 'CUSTOMER_HAS_ACTIVE_LOAN';
      throw error;
    }
    const incompleteLoans = activeLoans.filter(isIncompleteLoanRecord);
    if (incompleteLoans.length > 1) {
      const error = new Error('This customer has multiple incomplete loans. Settle them individually before creating another loan.');
      error.code = 'CUSTOMER_HAS_MULTIPLE_INCOMPLETE_LOANS';
      throw error;
    }

    let refinanceLoan = null;
    let refinanceRenewals = null;
    let refinancePreview = null;
    let netDisbursementAmount = Number(loan.principal_amount);
    let settlementLoan = null;
    if (incompleteLoans.length === 1) {
      refinanceLoan = incompleteLoans[0];
      const [[dateRow]] = await connection.query(
        "SELECT DATE_FORMAT(CURRENT_DATE(), '%Y-%m-%d') AS settlement_date"
      );
      [refinanceRenewals] = await connection.execute(
        'SELECT * FROM loan_renewals WHERE loan_id = ? ORDER BY renewal_date, id FOR UPDATE',
        [refinanceLoan.id]
      );
      assertRenewalHistoryMatchesLoan(refinanceLoan, refinanceRenewals);
      const renewalsThroughDate = refinanceRenewals.filter(
        (renewal) => asDateString(renewal.renewal_date) <= dateRow.settlement_date
      );
      settlementLoan = replayRenewals(refinanceLoan, refinanceRenewals, renewalsThroughDate).loan;
      refinancePreview = makeRenewalPreview(settlementLoan, dateRow.settlement_date);
      const settlementAmount = Number(refinancePreview.total_due);
      netDisbursementAmount = Number((netDisbursementAmount - settlementAmount).toFixed(2));
      if (netDisbursementAmount < 0) {
        const error = new Error(
          `The new loan amount must cover the incomplete loan due of ${settlementAmount.toFixed(2)}.`
        );
        error.code = 'REFINANCE_AMOUNT_TOO_LOW';
        throw error;
      }
    }

    const [fundAccounts] = await connection.execute(
      'SELECT id FROM fund_accounts ORDER BY id FOR UPDATE'
    );
    const fundBalances = [];
    for (const account of fundAccounts) {
      fundBalances.push({
        id: account.id,
        balance: await getAccountBalance(connection, account.id)
      });
    }
    const allocations = netDisbursementAmount > 0
      ? allocateLoanDisbursement(netDisbursementAmount, fundBalances)
      : [];
    const loanToInsert = {
      ...loan,
      fixed_interest_amount: loan.interest_type === 'simple'
        ? calculateEstimatedInterest({
          ...loan,
          outstanding_principal: loan.principal_amount
        })
        : loan.fixed_interest_amount,
      outstanding_principal: loan.principal_amount
    };
    const fields = Object.keys(loanToInsert).filter((field) => field !== 'customer_id');
    const columns = ['loan_number', 'gold_pledge_number', 'customer_id', ...fields];
    const temporaryNumber = await generateEntityCode('loan', connection);
    const temporaryPledgeNumber = `TEMP-PLEDGE-${crypto.randomUUID()}`;
    const [result] = await connection.execute(
      `INSERT INTO loans (${columns.map((field) => `\`${field}\``).join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`,
      [temporaryNumber, temporaryPledgeNumber, loan.customer_id, ...fields.map((field) => loanToInsert[field])]
    );
    loanId = result.insertId;
    const loanNumber = temporaryNumber;
    const pledgeNumber = `GP-${loan.loan_date.replaceAll('-', '')}-${String(loanId).padStart(6, '0')}`;
    await connection.execute(
      'UPDATE loans SET loan_number = ?, gold_pledge_number = ? WHERE id = ?',
      [loanNumber, pledgeNumber, loanId]
    );
    const newLoan = {
      id: loanId,
      loan_number: loanNumber,
      created_by: loan.created_by
    };
    const refinance = refinanceLoan
      ? await settleIncompleteLoanFromRefinance(
        connection, refinanceLoan, settlementLoan, newLoan,
        refinanceRenewals, refinancePreview, idempotencyKey
      )
      : null;
    const [[timestamp]] = await connection.query('SELECT CURRENT_TIMESTAMP() AS transaction_date');
    for (const [index, allocation] of allocations.entries()) {
      await insertTransaction(connection, {
        account_id: allocation.account_id,
        transaction_type: 'DEBIT',
        category: 'Customer Gold Loan Disbursement',
        transaction_date: timestamp.transaction_date,
        amount: allocation.amount,
        party_name: customers[0].full_name,
        related_reference: String(loanId),
        payment_method: 'Other',
        reference_number: loanNumber,
        description: refinance
          ? `Loan amount disbursed after settling ${refinance.loan_number} for ${refinance.settled_amount}`
          : 'Loan amount disbursed to customer',
        idempotency_key: `loan-disbursement:${idempotencyKey}:${index}`,
        created_by: loan.created_by
      });
    }
    const createdLoan = await getLoanByIdFrom(connection, loanId);
    await connection.commit();
    return refinance
      ? {
        ...createdLoan,
        refinance: {
          ...refinance,
          net_disbursed_amount: netDisbursementAmount.toFixed(2)
        }
      }
      : createdLoan;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function updateLoan(id, loan) {
  const existingLoan = await getLoanById(id);
  if (!existingLoan) return null;
  const originalPrincipal = Number(existingLoan.principal_amount);
  const revisedPrincipal = Number(loan.principal_amount);
  const currentBalance = Number(existingLoan.outstanding_principal ?? existingLoan.principal_amount);
  const revisedLoan = {
    ...loan,
    outstanding_principal: Math.max(0, currentBalance + revisedPrincipal - originalPrincipal).toFixed(2)
  };
  if (revisedLoan.interest_type === 'simple') {
    revisedLoan.fixed_interest_amount = calculateEstimatedInterest(revisedLoan);
  }
  const fields = Object.keys(revisedLoan);
  await pool.execute(
    `UPDATE loans SET ${fields.map((field) => `\`${field}\` = ?`).join(', ')} WHERE id = ?`,
    [...fields.map((field) => revisedLoan[field]), id]
  );
  return getLoanById(id);
}

async function deleteLoan(id) {
  const [result] = await pool.execute('DELETE FROM loans WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

async function setInterestType(typeKey, enabled) {
  if (!INTEREST_TYPES.some(([key]) => key === typeKey)) return false;
  return setInterestTypeEnabled(typeKey, enabled);
}

module.exports = {
  createLoan,
  allocateLoanDisbursement,
  allocateRenewalPayment,
  assertRenewalDate,
  calculateRenewalInterest,
  deleteLoan,
  getGoldReleaseDetails,
  getLoanById,
  getLoanRenewal,
  getLoanRenewalHistory,
  isLoanReviewDue,
  initializeLoanModule,
  listInterestTypes,
  listLoans,
  listGoldReleaseEligible,
  listLoansForCustomer,
  listLoansForUser,
  makeRenewalPreview,
  recordLoanReviewAction,
  replayRenewals,
  releaseGold,
  renewLoan,
  setInterestType,
  updateLoan
};
