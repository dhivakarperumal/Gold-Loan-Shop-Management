const { createBillingFromTackOrder } = require("../modules/billingModule");
const {
  createTackOrder,
  getTackOrderById,
  getTackOrders,
  updateTackOrder,
  updateTackOrderStatus
} = require("../modules/tackOrderModule");
const { normalizeTackOrder } = require("../services/tackOrder");

const ERROR_STATUS = {
  CUSTOMER_NOT_FOUND: 404,
  INVALID_ADVANCE: 400,
  INVALID_NET_WEIGHT: 400,
  INVALID_ORDER_STATUS: 400,
  INVALID_TOTAL: 400,
  ITEM_PRICING_INVALID: 422,
  ORDER_CLOSED: 409,
  ORDER_NOT_FOUND: 404,
  PRODUCT_UNAVAILABLE: 409,
  TACK_ORDER_BILL_DATA_INVALID: 422,
  TACK_ORDER_BILL_PROTECTED: 409,
  TACK_ORDER_NOT_FOUND: 404,
  TACK_ORDER_NOT_READY: 409
};

function validId(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function handleError(error, res, next) {
  const status = ERROR_STATUS[error.code];
  if (status) return res.status(status).json({ message: error.message });
  return next(error);
}

async function getOrders(req, res, next) {
  try {
    return res.json(await getTackOrders());
  } catch (error) {
    return next(error);
  }
}

async function getOrder(req, res, next) {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ message: "Take order ID is invalid." });
  try {
    const order = await getTackOrderById(id);
    if (!order) return res.status(404).json({ message: "Take order not found." });
    return res.json(order);
  } catch (error) {
    return next(error);
  }
}

async function postOrder(req, res, next) {
  const normalized = normalizeTackOrder(req.body);
  if (normalized.error) return res.status(400).json({ message: normalized.error });
  try {
    return res.status(201).json(await createTackOrder(normalized.value));
  } catch (error) {
    return handleError(error, res, next);
  }
}

async function putOrder(req, res, next) {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ message: "Take order ID is invalid." });
  const normalized = normalizeTackOrder(req.body);
  if (normalized.error) return res.status(400).json({ message: normalized.error });
  try {
    return res.json(await updateTackOrder(id, normalized.value));
  } catch (error) {
    return handleError(error, res, next);
  }
}

async function patchOrderStatus(req, res, next) {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ message: "Take order ID is invalid." });
  try {
    return res.json(await updateTackOrderStatus(id, req.body?.order_status));
  } catch (error) {
    return handleError(error, res, next);
  }
}

async function postOrderBill(req, res, next) {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ message: "Take order ID is invalid." });
  try {
    const result = await createBillingFromTackOrder(id);
    return res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    return handleError(error, res, next);
  }
}

module.exports = { getOrder, getOrders, patchOrderStatus, postOrder, postOrderBill, putOrder };
