'use strict';
/**
 * 计费规则（服务端唯一权威，小程序/H5 只做展示）
 *
 * 连线 ≤ 10 秒        → 0 分钟，不计费
 * 超过 10 秒          → 至少 1 分钟
 * 不足 1 分钟的部分    → 余数 ≤ 30 秒不计，> 30 秒进 1 分钟
 * 封顶               → 不超过预付分钟数（到点自动断，不产生欠费）
 */
const BILL = {
  unitPriceDefault: 1,
  graceSeconds: 10,
  roundSeconds: 30,
  minMinutes: 5,
  maxMinutes: 120,
  presets: [5, 10, 15, 20, 30, 45, 60]
};

function computeBill(seconds, unitPrice, prepaidMinutes) {
  const sec = Math.max(0, Math.floor(seconds || 0));
  const unit = Number(unitPrice) || BILL.unitPriceDefault;
  const prepaid = Number(prepaidMinutes) || 0;

  let minutes;
  if (sec <= BILL.graceSeconds) {
    minutes = 0;
  } else {
    minutes = Math.floor(sec / 60) + ((sec % 60) > BILL.roundSeconds ? 1 : 0);
    if (minutes < 1) minutes = 1;
  }

  const capped = Math.min(minutes, prepaid);
  return {
    seconds: sec,
    billableMinutes: capped,
    prepaidMinutes: prepaid,
    unitPrice: unit,
    amount: +(capped * unit).toFixed(2),
    refund: +((prepaid - capped) * unit).toFixed(2),
    freeGrace: sec <= BILL.graceSeconds,
    capped: minutes > prepaid
  };
}

module.exports = { BILL, computeBill };
