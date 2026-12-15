'use strict';
/* 支付适配层 + 账本 + 对账 的本地测试（mock 通道，不联网、不碰真钱）
 * 运行：node test/payments.test.js
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { MockProvider } = require('../lib/payments/mock');
const { setProvider } = require('../lib/payments');
const pay = require('../lib/payments/service');
const L = require('../lib/ledger');
const { reconcile } = require('../lib/reconcile');

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; console.log('✅ ' + msg); } else { fail++; console.error('❌ ' + msg); } };

(async () => {
  const tmp = path.join(os.tmpdir(), `mockpay_${Date.now()}.json`);
  const prov = new MockProvider(tmp);
  setProvider(prov);

  const db = { tasks: [], payments: [], ledger: [] };
  const mkTask = (id, prepaidYuan, status = 'published') => {
    const t = { id, title: '测试单', buyer: '买家甲', taker: '接单人乙', unitPrice: 1, minutes: 15, price: prepaidYuan, prepaidAmount: prepaidYuan, status, videoIds: [] };
    db.tasks.push(t); return t;
  };

  /* ---- 1. 下单 → 待支付 ---- */
  const t1 = mkTask('task_a', 15);
  const o1 = await pay.createOrder(db, { taskId: t1.id, amountCents: 1500, kind: 'prepay' });
  ok(o1.status === 'pending' && o1.prepayId.startsWith('mock_prepay_'), '下单成功，返回 mock prepayId');
  ok(db.payments.length === 1 && db.ledger.length === 0, '未付款时账本为空（不提前记账）');

  /* ---- 2. 模拟付款 + 验签回调 ---- */
  await prov.pay(o1.outTradeNo);
  const n = prov.buildNotify(o1.outTradeNo);
  const v = prov.verifyNotify({ headers: n.headers, body: n.body });
  ok(v.valid === true && v.notify.outTradeNo === o1.outTradeNo, '回调验签通过');
  const bad = prov.verifyNotify({ headers: { 'x-pay-ts': '1', 'x-pay-sign': 'deadbeef' }, body: n.body });
  ok(bad.valid === false && /验签失败/.test(bad.reason), '伪造签名被拒');

  const r1 = pay.applyPaid(db, v.notify);
  ok(r1.ok && o1.status === 'paid', '回调入账：订单变 paid');
  ok(L.taskSummary(db, t1.id).paidCents === 1500, '账本记入收款 ¥15（1500 分）');
  ok(L.balances(db).escrow === -1500, '代收负债 ¥15（冻结中）');

  /* 幂等：重复回调 */
  const r2 = pay.applyPaid(db, v.notify);
  ok(r2.ok && r2.idempotent, '重复回调幂等（不重复记账）');
  ok(db.ledger.length === 2 && L.taskSummary(db, t1.id).paidCents === 1500, '重复回调后账本仍只有 2 行');

  /* 金额被篡改 */
  const t1b = mkTask('task_a2', 15);
  const o1b = await pay.createOrder(db, { taskId: t1b.id, amountCents: 1500 });
  const mm = pay.applyPaid(db, { outTradeNo: o1b.outTradeNo, amountCents: 1 });
  ok(mm.ok === false && mm.reason === 'amount_mismatch', '回调金额与订单不符时拒绝');
  ok(o1b.status === 'pending', '拒绝后订单仍是 pending');

  /* ---- 3. 结算（3 分钟计费，退 12 分钟） ---- */
  const s1 = await pay.settleTask(db, t1, { amountCents: 300, refundCents: 1200 });
  ok(s1.ok && s1.settlement.leftovers.settleLeft === 0 && s1.settlement.leftovers.refundLeft === 0, '结算+退款分配完毕，无剩余');
  ok(s1.settlement.feeCents === 30, '平台服务费 = 10% = ¥0.30');
  ok(s1.settlement.takerCents === 270, '接单人到手 = ¥2.70');
  ok(o1.status === 'closed', '支付单结清后变 closed');

  const bal = L.balances(db);
  ok(Object.values(bal).reduce((a, b) => a + b, 0) === 0, '账本平衡：所有账户余额之和 = 0');
  ok(bal.escrow === -1500 + 1500, '代收已清空（¥0）');
  ok(bal.platform_cash === 30, '平台手里只剩服务费 ¥0.30（现金账实相符）');
  ok(bal.fee_income === -30, '平台服务费收入 ¥0.30');
  ok(bal.taker_payable === 0, '应付接单人已自动打款清零');

  const tsum = L.taskSummary(db, t1.id);
  ok(tsum.paidCents === 1500 && tsum.refundedCents === 1200 && tsum.settledCents === 300, '任务汇总：收 1500 / 退 1200 / 结 300');

  /* 幂等：再结算一次 */
  const s2 = await pay.settleTask(db, t1, { amountCents: 300, refundCents: 1200 });
  ok(s2.done.length === 0, '重复结算不再变动（已付金额已清零）');

  /* ---- 4. 对账 ---- */
  const rep1 = reconcile(db, prov);
  ok(rep1.ok === true && rep1.diffs.length === 0, '对账通过：平台账本与通道账单完全一致');
  ok(rep1.totals.paidCents === 1500 && rep1.totals.refundedCents === 1200 && rep1.totals.feeCents === 30,
    `通道汇总：收 ¥15 / 退 ¥12 / 费 ¥0.30`);

  /* ---- 5. 回调丢失场景：通道收了钱，平台没收到通知 ---- */
  const t2 = mkTask('task_b', 10);
  const o2 = await pay.createOrder(db, { taskId: t2.id, amountCents: 1000 });
  await prov.pay(o2.outTradeNo);                 // 用户付了，但没调 applyPaid
  const rep2 = reconcile(db, prov);
  ok(rep2.ok === false, '对账发现异常（有差异）');
  ok(rep2.diffs.some(d => d.outTradeNo === o2.outTradeNo && /回调丢失/.test(d.note || '')),
    '差异定位到具体订单：通道已收款但平台没记录');

  /* ---- 6. 争议挂起 → 不结算；裁决后再结算 ---- */
  pay.applyPaid(db, prov.verifyNotify(prov.buildNotify(o2.outTradeNo)).notify);
  ok(L.balances(db).escrow === -1000, '第二单收款后冻结 ¥10');

  const afterHeld = await pay.settleTask(db, t2, { amountCents: 0, refundCents: 0 }); // 挂起：金额 0
  ok(afterHeld.done.length === 0 && o2.status === 'paid', '争议挂起时不动钱，订单保持 paid');

  const t3 = mkTask('task_c', 10);
  const o3 = await pay.createOrder(db, { taskId: t3.id, amountCents: 1000 });
  await prov.pay(o3.outTradeNo);
  pay.applyPaid(db, prov.verifyNotify(prov.buildNotify(o3.outTradeNo)).notify);
  await pay.settleTask(db, t3, { amountCents: 500, refundCents: 500 });   // 裁决各半
  ok(o3.status === 'closed', '裁决各半后订单结清');
  const rep3 = reconcile(db, prov);
  ok(rep3.ok === true, '裁决后再次对账仍一致');
  ok(L.balances(db).escrow === -1000, '仍在冻结中的只剩第二单 ¥10（未结算）');

  /* ---- 7. 超额退款 / 超 30% 抽佣 被通道拒绝 ---- */
  let threw = false;
  try { await prov.settle({ outTradeNo: o3.outTradeNo, outSettleNo: 'X1', amountCents: 100, feeCents: 90 }); } catch { threw = true; }
  ok(threw, '抽佣超过 30% 被通道拒绝');
  threw = false;
  try { await prov.refund({ outTradeNo: o3.outTradeNo, outRefundNo: 'R9', amountCents: 1 }); } catch { threw = true; }
  ok(threw, '超额退款被通道拒绝');

  console.log(`\n通过 ${pass} / 共 ${pass + fail}`);
  try { fs.unlinkSync(tmp); } catch {}
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常：', e); process.exit(1); });
