'use strict';
const assert = require('assert');
const { computeBill, BILL } = require('../lib/billing');

const cases = [
  [0, 0], [5, 0], [10, 0],
  [11, 1], [30, 1], [59, 1], [60, 1],
  [89, 1], [90, 1], [91, 2],
  [120, 2], [150, 2], [151, 3],
  [300, 5], [301, 5], [900, 5]
];
for (const [sec, expectMin] of cases) {
  const b = computeBill(sec, 1, 5);
  assert.strictEqual(b.billableMinutes, expectMin, `sec=${sec} 期望 ${expectMin} 分钟，实际 ${b.billableMinutes}`);
  assert.strictEqual(b.amount, +(expectMin * 1).toFixed(2));
  assert.strictEqual(+(b.amount + b.refund).toFixed(2), 5, 'amount + refund 必须等于预付');
}
// 免费宽限标记
assert.strictEqual(computeBill(10, 1, 5).freeGrace, true);
assert.strictEqual(computeBill(11, 1, 5).freeGrace, false);
// 超预付封顶
const over = computeBill(3600, 2, 10);
assert.strictEqual(over.billableMinutes, 10);
assert.strictEqual(over.amount, 20);
assert.strictEqual(over.capped, true);
assert.strictEqual(over.refund, 0);
console.log(`✅ 计费规则 ${cases.length + 4} 项断言全部通过`);
console.log(`   预设时长: ${BILL.presets.join(' / ')} 分钟；默认单价 ${BILL.unitPriceDefault} 元/分钟`);
