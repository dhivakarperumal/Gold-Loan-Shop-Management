const {
  getNextEntityCode,
  normalizeCodeSettings,
  readCodeSettings,
  saveCodeSettings
} = require('../modules/codeGenerationModule');

async function getCodeSettings(req, res, next) {
  try {
    return res.json(await readCodeSettings());
  } catch (error) {
    return next(error);
  }
}

async function putCodeSettings(req, res, next) {
  const { settings, error } = normalizeCodeSettings(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    return res.json(await saveCodeSettings(settings));
  } catch (saveError) {
    return next(saveError);
  }
}

async function getNextCode(req, res, next) {
  try {
    return res.json({ code: await getNextEntityCode(req.params.codeType) });
  } catch (error) {
    if (error.message.startsWith('Unknown code type:')) {
      return res.status(400).json({ message: 'Unknown code type' });
    }
    return next(error);
  }
}

module.exports = { getCodeSettings, getNextCode, putCodeSettings };
