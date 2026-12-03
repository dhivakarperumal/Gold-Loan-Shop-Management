function roundMoney(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    throw new TypeError('Money value must be finite');
  }
  return Math.sign(amount) * Math.round(Math.abs(amount) + Number.EPSILON);
}

module.exports = { roundMoney };
