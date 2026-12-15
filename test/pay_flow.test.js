'use strict';
/* 端到端：PAY_REQUIRED=1 时的"先付款才能接单"全链路（mock 通道）
 * 运行前需已启动：PORT=3991 PAY_REQUIRED=1 DATA_DIR=/tmp/... node server.js
 */
const B = process.env.B || 'http://127.0.0.1:3991';
const j = async (p, opt = {}) => {
  const r = await fetch(B + p, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opt));
  const t = await r.text();
  let body; try { body = JSON.parse(t); } catch { body = t; }
  return { code: r.status, body };
};
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('✅ ' + m); } else { fail++; console.error('❌ ' + m); } };

(async () => {
  /* 1. 建单 → 待支付 */
  const t = (await j('/api/tasks', { method: 'POST', body: JSON.stringify({ title: '支付链路验收', minutes: 15, unitPrice: 2, buyer: '买家P' }) })).body;
  ok(t.status === 'pending_payment', '建单后状态 = 待支付（pending_payment）');
  ok(t.payment && t.payment.outTradeNo, `已生成支付单 ${t.payment && t.payment.outTradeNo}`);
  ok(t.prepaidAmount === 30, '预付金额 ¥30（15 分钟 × ¥2）');

  /* 2. 未付款不能接单 */
  const c1 = await j(`/api/tasks/${t.id}/claim`, { method: 'POST', body: JSON.stringify({ taker: '接单人P' }) });
  ok(c1.code === 409, '未付款时接单被拒（409）');

  /* 3. 未付款时大厅看不到 */
  const hall = (await j('/api/tasks?scope=hall&limit=50')).body;
  ok(Array.isArray(hall) && !hall.some(x => x.id === t.id), '未付款的单不出现在大厅');

  /* 4. 模拟付款 */
  const sim = await j(`/api/tasks/${t.id}/pay/simulate`, { method: 'POST', body: '{}' });
  ok(sim.code === 200 && sim.body.ok, '模拟付款成功');
  ok(sim.body.task.status === 'published', '付款后自动变为可接单（published）');

  /* 5. 重复付款幂等 */
  const sim2 = await j(`/api/tasks/${t.id}/pay/simulate`, { method: 'POST', body: '{}' });
  ok(sim2.code === 200, '重复调用付款接口不报错');
  const ls = (await j('/api/ledger/summary')).body;
  ok(ls.escrowHeldYuan === 30, `账本：代收冻结 ¥30（实际 ${ls.escrowHeldYuan}）`);
  ok(ls.balanced === true, '账本平衡');

  /* 6. 接单 → 连线 → 结束（3 秒内挂断 = 宽限 0 元，全额退） */
  await j(`/api/tasks/${t.id}/claim`, { method: 'POST', body: JSON.stringify({ taker: '接单人P' }) });
  await j(`/api/tasks/${t.id}/live`, { method: 'POST', body: '{}' });
  const end = (await j(`/api/tasks/${t.id}/end`, { method: 'POST', body: JSON.stringify({ by: 'buyer', reason: 'done' }) })).body;
  ok(end.bill.amount === 0 && end.bill.refund === 30, `宽限内结束：计费 ¥0，退 ¥30`);
  ok(end.task.paymentState === 'settled', '任务付款状态 = 已结算');

  /* 7. 账本与对账 */
  const pm = (await j(`/api/tasks/${t.id}/payments`)).body;
  ok(pm.summary.paidCents === 3000 && pm.summary.refundedCents === 3000 && pm.summary.settledCents === 0, '任务账本：收 30 / 退 30 / 结 0');
  const ls2 = (await j('/api/ledger/summary')).body;
  ok(ls2.escrowHeldYuan === 0 && ls2.refundedYuan === 30 && ls2.feeIncomeYuan === 0, '总账：代收清零、已退 30、服务费 0');
  const rec = (await j('/api/reconcile')).body;
  ok(rec.ok === true && rec.checked >= 1, `对账通过（比对 ${rec.checked} 笔，0 差异）`);

  /* 8. 第二单：正常计费结算，验证抽佣 */
  const t2 = (await j('/api/tasks', { method: 'POST', body: JSON.stringify({ title: '计费结算验收', minutes: 5, unitPrice: 1, buyer: '买家P' }) })).body;
  await j(`/api/tasks/${t2.id}/pay/simulate`, { method: 'POST', body: '{}' });
  await j(`/api/tasks/${t2.id}/claim`, { method: 'POST', body: JSON.stringify({ taker: '接单人P' }) });
  await j(`/api/tasks/${t2.id}/live`, { method: 'POST', body: '{}' });
  /* 直接给出结算金额（时间不好等，走裁决口模拟 40 秒结算） */
  const e2 = (await j(`/api/tasks/${t2.id}/end`, { method: 'POST', body: JSON.stringify({ by: 'buyer', reason: 'unsatisfied', note: '测试挂起' }) })).body;
  ok(e2.task.status === 'disputed', '未达标 → 争议挂起');
  const ls3 = (await j('/api/ledger/summary')).body;
  ok(ls3.escrowHeldYuan === 5, `挂起期间 ¥5 仍冻结（实际 ${ls3.escrowHeldYuan}）`);
  const rs = (await j(`/api/tasks/${t2.id}/resolve`, { method: 'POST', body: JSON.stringify({ result: 'settle' }) })).body;
  ok(rs.bill.amount === 5 && rs.bill.refund === 0, '裁决全额结算 ¥5');
  const ls4 = (await j('/api/ledger/summary')).body;
  ok(ls4.escrowHeldYuan === 0 && ls4.feeIncomeYuan === 0.5, `结算后：代收清零，平台服务费 ¥0.5（10%）`);
  const rec2 = (await j('/api/reconcile')).body;
  ok(rec2.ok === true, '最终对账仍一致');

  console.log(`\n通过 ${pass} / 共 ${pass + fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('异常：', e); process.exit(1); });
