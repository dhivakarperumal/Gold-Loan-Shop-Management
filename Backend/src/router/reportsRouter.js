const express = require('express');
const requireAdmin = require('../middleware/requireAdmin');
const { getReport } = require('../controllers/reportsController');

const router = express.Router();

router.use(requireAdmin);
router.get('/', getReport);

module.exports = router;
