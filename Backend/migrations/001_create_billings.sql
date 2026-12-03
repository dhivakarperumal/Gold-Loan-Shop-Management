CREATE TABLE IF NOT EXISTS billings (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  invoice_no VARCHAR(50) NOT NULL UNIQUE,
  customers JSON NOT NULL,
  products JSON NOT NULL,
  exchanges JSON NOT NULL,
  payment_type ENUM('FULL_PAYMENT', 'EXCHANGE_GOLD') NOT NULL,
  payment_method VARCHAR(40) NOT NULL DEFAULT 'Not specified',
  tax_mode ENUM('exclusive', 'inclusive') NOT NULL DEFAULT 'exclusive',
  sub_total DECIMAL(12,2) NOT NULL,
  discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  gst_amount DECIMAL(12,2) NOT NULL,
  total_amount DECIMAL(12,2) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_billings_user_id (user_id)
);
