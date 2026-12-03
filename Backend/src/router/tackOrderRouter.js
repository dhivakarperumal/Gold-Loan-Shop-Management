const express = require("express");
const requireAdmin = require("../middleware/requireAdmin");
const {
  getOrder,
  getOrders,
  patchOrderStatus,
  postOrder,
  putOrder
} = require("../controllers/tackOrderController");
const { postOrderBill } = require("../controllers/billingController");

const router = express.Router();

router.use(requireAdmin);
router.get("/", getOrders);
router.get("/:id", getOrder);
router.post("/", postOrder);
router.put("/:id", putOrder);
router.patch("/:id/status", patchOrderStatus);
router.post("/:id/bill", postOrderBill);

module.exports = router;
