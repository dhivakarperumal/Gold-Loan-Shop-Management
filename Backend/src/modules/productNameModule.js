const { pool } = require('../config/db');

async function initializeProductNameModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS billing_product_names (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      name_en VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
      name_ta VARCHAR(150) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_billing_product_names_en_ta (name_en, name_ta),
      INDEX idx_billing_product_names_status (status)
    )
  `);
}

async function listProductNames(activeOnly = false) {
  const where = activeOnly ? "WHERE status = 'Active'" : '';
  const [rows] = await pool.query(`
    SELECT id, name_en, name_ta, status, created_at, updated_at
    FROM billing_product_names
    ${where}
    ORDER BY name_en ASC, id ASC
  `);
  return rows;
}

async function getProductNamesByIds(ids) {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const [rows] = await pool.execute(
    `SELECT id, name_en, name_ta, status FROM billing_product_names WHERE id IN (${placeholders})`,
    ids
  );
  return rows;
}

async function createProductName({ name_en, name_ta, status }) {
  const [result] = await pool.execute(
    'INSERT INTO billing_product_names (name_en, name_ta, status) VALUES (?, ?, ?)',
    [name_en, name_ta, status]
  );
  const [rows] = await pool.execute(
    `SELECT id, name_en, name_ta, status, created_at, updated_at
     FROM billing_product_names WHERE id = ?`,
    [result.insertId]
  );
  return rows[0];
}

async function updateProductName(id, { name_en, name_ta, status }) {
  await pool.execute(
    `UPDATE billing_product_names
     SET name_en = ?, name_ta = ?, status = ?
     WHERE id = ?`,
    [name_en, name_ta, status, id]
  );
  const [rows] = await pool.execute(
    `SELECT id, name_en, name_ta, status, created_at, updated_at
     FROM billing_product_names WHERE id = ?`,
    [id]
  );
  return rows[0] || null;
}

module.exports = {
  createProductName,
  getProductNamesByIds,
  initializeProductNameModule,
  listProductNames,
  updateProductName
};
