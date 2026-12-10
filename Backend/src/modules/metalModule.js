const { pool } = require('../config/db');

function getRateSpecsFromMetals(metals) {
  const specs = [];
  const seen = new Set();
  for (const metal of metals) {
    if (metal.status !== 'Active') continue;
    const metalType = String(metal.name || '').trim();
    const purities = String(metal.purity || '').split(',').map((purity) => purity.trim()).filter(Boolean);
    for (const purity of purities) {
      const key = `${metalType.toLowerCase()}\u0000${purity.toLowerCase()}`;
      if (!metalType || seen.has(key)) continue;
      seen.add(key);
      specs.push({
        metal_type: metalType,
        purity,
        rate_unit: metalType.toLowerCase() === 'diamond' ? 'carat' : 'gram'
      });
    }
  }
  return specs;
}

async function initializeMetalModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS metals (
      id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      metal_code VARCHAR(32) NULL UNIQUE,
      name VARCHAR(100) NOT NULL,
      purity VARCHAR(50) NULL,
      description TEXT NULL,
      image LONGTEXT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  const [imageColumns] = await pool.query("SHOW COLUMNS FROM metals LIKE 'image'");
  if (imageColumns.length === 0) {
    await pool.query('ALTER TABLE metals ADD COLUMN image LONGTEXT NULL AFTER description');
  }
  const [codeColumns] = await pool.query("SHOW COLUMNS FROM metals LIKE 'metal_code'");
  if (codeColumns.length === 0) {
    await pool.query('ALTER TABLE metals ADD COLUMN metal_code VARCHAR(32) NULL UNIQUE AFTER id');
  }
}

async function listMetals() {
  const [metals] = await pool.query(
    `SELECT id, metal_code, name, purity, description, image, status, created_at, updated_at
     FROM metals
     ORDER BY created_at DESC, id DESC`
  );
  return metals;
}

async function listActiveRateSpecs() {
  const [metals] = await pool.query(
    `SELECT name, purity, status
     FROM metals
     WHERE status = 'Active'
     ORDER BY created_at DESC, id DESC`
  );
  return getRateSpecsFromMetals(metals);
}

async function getMetalById(id) {
  const [metals] = await pool.execute(
    `SELECT id, metal_code, name, purity, description, image, status
     FROM metals
     WHERE id = ?`,
    [id]
  );
  return metals[0] || null;
}

async function createMetal({ metal_code, name, purity, description, image, status }) {
  const [result] = await pool.execute(
    `INSERT INTO metals (metal_code, name, purity, description, image, status)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [metal_code, name, purity || null, description || null, image || null, status]
  );
  const [metals] = await pool.execute(
    `SELECT id, metal_code, name, purity, description, image, status, created_at, updated_at
     FROM metals
     WHERE id = ?`,
    [result.insertId]
  );
  return metals[0];
}

async function updateMetal(id, { name, purity, description, image, status }) {
  await pool.execute(
    `UPDATE metals
     SET name = ?, purity = ?, description = ?, image = ?, status = ?
     WHERE id = ?`,
    [name, purity || null, description || null, image || null, status, id]
  );
  const [metals] = await pool.execute(
    `SELECT id, metal_code, name, purity, description, image, status, created_at, updated_at
     FROM metals
     WHERE id = ?`,
    [id]
  );
  return metals[0] || null;
}

async function deleteMetal(id) {
  const [result] = await pool.execute('DELETE FROM metals WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

module.exports = {
  createMetal,
  deleteMetal,
  getMetalById,
  getRateSpecsFromMetals,
  initializeMetalModule,
  listActiveRateSpecs,
  listMetals,
  updateMetal
};
