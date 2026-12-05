const {
  createProductName,
  listProductNames,
  updateProductName
} = require('../modules/productNameModule');

function normalizeProductName(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Product name details are required' };
  }
  const nameEn = typeof body.name_en === 'string' ? body.name_en.trim() : '';
  const nameTa = typeof body.name_ta === 'string' ? body.name_ta.trim() : '';
  const status = body.status == null ? 'Active' : body.status;
  if (!nameEn || !nameTa) return { error: 'Enter the product name in English and Tamil' };
  if (nameEn.length > 150 || nameTa.length > 150) {
    return { error: 'Product names must be 150 characters or fewer' };
  }
  if (!['Active', 'Inactive'].includes(status)) {
    return { error: 'Select a valid product name status' };
  }
  return { productName: { name_en: nameEn, name_ta: nameTa, status } };
}

function validId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function getProductNames(req, res, next) {
  try {
    return res.json(await listProductNames(req.query.activeOnly === 'true'));
  } catch (error) {
    return next(error);
  }
}

async function postProductName(req, res, next) {
  const { productName, error } = normalizeProductName(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    return res.status(201).json(await createProductName(productName));
  } catch (createError) {
    if (createError.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'This English and Tamil product name already exists' });
    }
    return next(createError);
  }
}

async function putProductName(req, res, next) {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Product name ID is invalid' });
  const { productName, error } = normalizeProductName(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const updated = await updateProductName(id, productName);
    if (!updated) return res.status(404).json({ message: 'Product name not found' });
    return res.json(updated);
  } catch (updateError) {
    if (updateError.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'This English and Tamil product name already exists' });
    }
    return next(updateError);
  }
}

module.exports = { getProductNames, normalizeProductName, postProductName, putProductName };
