const { pool } = require("../config/db");
const { generateEntityCode } = require("./codeGenerationModule");
const { getCurrentGoldRates } = require("./goldRateModule");
const { priceProductAtCurrentRate } = require("../services/productPricing");
const { calculateTackOrderTotals } = require("../services/tackOrder");
const { addDateRangeCondition } = require("../utils/dateRange");

const ORDER_STATUSES = new Set(["Order Placed", "Confirmed", "Ready"]);

async function initializeTackOrderModule() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tack_orders (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      order_no VARCHAR(40) NOT NULL UNIQUE,
      customer_id BIGINT UNSIGNED NULL,
      customer JSON NOT NULL,
      items JSON NOT NULL,
      sub_total DECIMAL(14,2) NOT NULL DEFAULT 0,
      gst_included BOOLEAN NOT NULL DEFAULT FALSE,
      gst_rate DECIMAL(7,2) NOT NULL DEFAULT 0,
      gst_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      discount_type VARCHAR(16) NOT NULL DEFAULT 'Percent',
      discount_value DECIMAL(14,2) NOT NULL DEFAULT 0,
      discount_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      advance_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      balance_due DECIMAL(14,2) NOT NULL DEFAULT 0,
      payment_status VARCHAR(16) NOT NULL DEFAULT 'Pending',
      order_status VARCHAR(24) NOT NULL DEFAULT 'Order Placed',
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_tack_orders_customer (customer_id),
      INDEX idx_tack_orders_status (order_status, created_at)
    )
  `);
}

function parseJSON(value) {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function formatTackOrderNumber(id) {
  return `Take${String(id).padStart(5, "0")}`;
}

function parseOrder(order) {
  return {
    ...order,
    customer: parseJSON(order.customer),
    items: parseJSON(order.items),
    gst_included: Boolean(order.gst_included)
  };
}

function parseOrders(orders, orderId = null) {
  if (orders.length === 0) return orderId == null ? [] : null;
  const parsedOrders = orders.map(parseOrder);
  return orderId == null ? parsedOrders : parsedOrders[0];
}

function createOrderError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function resolveCustomer(connection, order) {
  if (!order.customer_id) {
    return { customer_id: null, customer: { ...order.customer, customer_id: null } };
  }
  const [customers] = await connection.execute(
    `SELECT id, full_name, mobile, email, address, city, district, state, pincode
     FROM loan_customers WHERE id = ?`,
    [order.customer_id]
  );
  const registeredCustomer = customers[0];
  if (!registeredCustomer) {
    throw createOrderError("CUSTOMER_NOT_FOUND", "The selected saved customer no longer exists.");
  }
  return {
    customer_id: registeredCustomer.id,
    customer: {
      customer_id: registeredCustomer.id,
      name: registeredCustomer.full_name,
      phone: registeredCustomer.mobile,
      email: registeredCustomer.email || "",
      address: registeredCustomer.address || "",
      city: registeredCustomer.city || "",
      district: registeredCustomer.district || "",
      state: registeredCustomer.state || "",
      pincode: registeredCustomer.pincode || ""
    }
  };
}

function firstImage(images) {
  if (!Array.isArray(images) || images.length === 0) return "";
  const image = images[0];
  return typeof image === "string" ? image : image?.url || image?.src || "";
}

async function priceOrderItems(connection, items, currentRateSet) {
  const productIds = [...new Set(items.map((item) => item.product_id))];
  const placeholders = productIds.map(() => "?").join(", ");
  const [products] = await connection.execute(
    `SELECT id, product_code, name, category, metal_type, purity, gross_weight, net_gold_weight,
            gold_rate_per_gram, making_charge_type, making_charge, wastage_type, wastage,
            stone_weight, stone_charges, other_charges, offer, offer_type, fixed_discount_amount,
            gst_rate, price_includes_gst, final_selling_price, offer_price, mrp, images, variants,
            status
     FROM products WHERE id IN (${placeholders}) FOR UPDATE`,
    productIds
  );
  const productsById = new Map(products.map((product) => [Number(product.id), product]));
  const pricedItems = [];

  for (const item of items) {
    const product = productsById.get(item.product_id);
    if (!product || product.status !== "Active") {
      throw createOrderError("PRODUCT_UNAVAILABLE", `Product ${item.product_id} is unavailable.`);
    }
    if (item.net_gold_weight != null && Number(product.gross_weight) > 0
      && item.net_gold_weight > Number(product.gross_weight)) {
      throw createOrderError(
        "INVALID_NET_WEIGHT",
        `Net weight for ${product.name} cannot exceed its gross weight.`
      );
    }
    const netGoldWeight = item.net_gold_weight ?? product.net_gold_weight;
    let currentPricing;
    try {
      currentPricing = priceProductAtCurrentRate(
        product,
        currentRateSet?.rates || [],
        netGoldWeight
      );
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
      throw createOrderError("ITEM_PRICING_INVALID", `Product ${product.name} cannot be priced: ${error.message}`);
    }
    if (currentPricing.error) {
      throw createOrderError("ITEM_PRICING_INVALID", `Product ${product.name} cannot be priced: ${currentPricing.error}`);
    }
    let unitPrice;
    if (currentPricing.pricing) {
      unitPrice = currentPricing.pricing.final_selling_price;
    } else if (item.net_gold_weight != null) {
      throw createOrderError(
        "ITEM_PRICING_INVALID",
        `Product ${product.name} cannot be priced for the selected net weight.`
      );
    } else {
      unitPrice = Number(
        product.final_selling_price ?? product.offer_price ?? product.mrp
      );
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      throw createOrderError("ITEM_PRICING_INVALID", `Product ${product.name} has an invalid selling price.`);
    }
    const quantity = item.quantity;
    const totalPrice = Math.round((unitPrice * quantity + Number.EPSILON) * 100) / 100;
    pricedItems.push({
      product_id: product.id,
      product_name: product.name,
      product_code: product.product_code,
      image: firstImage(parseJSON(product.images)),
      category: product.category,
      metal_type: product.metal_type,
      purity: product.purity,
      making_charge: product.making_charge,
      gross_weight: product.gross_weight,
      wastage_weight: product.wastage,
      net_gold_weight: netGoldWeight,
      variant_color: item.variant_color,
      variant_size: item.variant_size,
      quantity,
      price: unitPrice,
      total_price: totalPrice
    });
  }

  return pricedItems;
}

async function buildOrder(connection, order) {
  const customer = await resolveCustomer(connection, order);
  const currentRateSet = await getCurrentGoldRates();
  const items = await priceOrderItems(connection, order.items, currentRateSet);
  const totals = calculateTackOrderTotals(items, order);
  if (totals.error) throw createOrderError(totals.code || "INVALID_ADVANCE", totals.error);
  return { ...order, ...customer, items, ...totals.value };
}

function toOrderRecord(order) {
  return [
    order.customer_id,
    JSON.stringify(order.customer),
    JSON.stringify(order.items),
    order.sub_total,
    order.gst_included,
    order.gst_rate,
    order.gst_amount,
    order.discount_type,
    order.discount_value,
    order.discount_amount,
    order.total_amount,
    order.advance_amount,
    order.paid_amount,
    order.balance_due,
    order.payment_status
  ];
}

async function getOrdersUsing(connection, orderId = null, dateRange = {}) {
  let orders;
  if (orderId == null) {
    const conditions = [];
    const values = [];
    addDateRangeCondition(conditions, values, "created_at", dateRange);
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const sql = `SELECT * FROM tack_orders ${where} ORDER BY created_at DESC, id DESC`;
    [orders] = conditions.length
      ? await connection.execute(sql, values)
      : await connection.query(sql);
  } else {
    [orders] = await connection.execute("SELECT * FROM tack_orders WHERE id = ?", [orderId]);
  }
  return parseOrders(orders, orderId);
}

async function getTackOrders(dateRange = {}) {
  return getOrdersUsing(pool, null, dateRange);
}

async function getTackOrderById(id) {
  return (await getOrdersUsing(pool, id));
}

async function createTackOrder(order) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const preparedOrder = await buildOrder(connection, order);
    const orderNo = await generateEntityCode("tackOrder", connection);
    const [result] = await connection.execute(
      `INSERT INTO tack_orders
       (order_no, customer_id, customer, items, sub_total, gst_included, gst_rate, gst_amount,
        discount_type, discount_value, discount_amount, total_amount, advance_amount, paid_amount,
        balance_due, payment_status, order_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Order Placed')`,
      [orderNo, ...toOrderRecord(preparedOrder)]
    );
    await connection.commit();
    return getTackOrderById(result.insertId);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function updateTackOrder(id, order) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [existingOrders] = await connection.execute(
      "SELECT order_status FROM tack_orders WHERE id = ? FOR UPDATE",
      [id]
    );
    if (existingOrders.length === 0) throw createOrderError("ORDER_NOT_FOUND", "Take order not found.");
    if (!ORDER_STATUSES.has(existingOrders[0].order_status)) {
      throw createOrderError("ORDER_CLOSED", "This take order can no longer be edited.");
    }
    const preparedOrder = await buildOrder(connection, order);
    await connection.execute(
      `UPDATE tack_orders
       SET customer_id = ?, customer = ?, items = ?, sub_total = ?, gst_included = ?, gst_rate = ?,
           gst_amount = ?, discount_type = ?, discount_value = ?, discount_amount = ?, total_amount = ?,
           advance_amount = ?, paid_amount = ?, balance_due = ?, payment_status = ?
       WHERE id = ?`,
      [...toOrderRecord(preparedOrder), id]
    );
    await connection.commit();
    return getTackOrderById(id);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function updateTackOrderStatus(id, status) {
  if (!ORDER_STATUSES.has(status)) {
    throw createOrderError("INVALID_ORDER_STATUS", "Choose Order Placed, Confirmed, or Ready.");
  }
  const [result] = await pool.execute(
    `UPDATE tack_orders SET order_status = ?
     WHERE id = ? AND order_status IN ('Order Placed', 'Confirmed', 'Ready')`,
    [status, id]
  );
  if (result.affectedRows === 0) {
    const [orders] = await pool.execute("SELECT id, order_status FROM tack_orders WHERE id = ?", [id]);
    if (!orders.length) throw createOrderError("ORDER_NOT_FOUND", "Take order not found.");
    if (ORDER_STATUSES.has(orders[0].order_status)) return getTackOrderById(id);
    throw createOrderError("ORDER_CLOSED", "This take order status is managed by billing.");
  }
  return getTackOrderById(id);
}

module.exports = {
  createTackOrder,
  formatTackOrderNumber,
  getTackOrderById,
  getTackOrders,
  initializeTackOrderModule,
  parseOrders,
  updateTackOrder,
  updateTackOrderStatus
};
