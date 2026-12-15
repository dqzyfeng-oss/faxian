'use strict';
/* 支付编排：下单 / 收款回调 / 结算（含按笔抽佣与退款）
 * 所有金额对外用「分」，与 db 里的元互转用 L.cents / L.yuan。
 */
const crypto = require('crypto');
const { getProvider } = require('./index');
const L = require('../ledger');

const FEE_RATE = L.FEE_RATE;

function ensure(db) {
  if (!Array.isArray(db.payments)) db.payments = [];
  L.ensure(db);
}

const newOutTradeNo = (taskId, kind) =>
  `TX${String(taskId).replace(/^task_/, '')}${kind === 'extend' ? 'E' : ''}${crypto.randomBytes(2).toString('hex')}`.toUpperCase();

/* 下单：创建支付单 + 向通道预下单 */
async function createOrder(db, { taskId, amountCents, kind = 'prepay', subject = '' }) {
  ensure(db);
  if (!(amountCents > 0)) throw new Error('金额必须大于 0');
  const outTradeNo = newOutTradeNo(taskId, kind);
  const prov = getProvider();
  const r = await prov.createPayment({ outTradeNo, amountCents, subject });
  const order = {
    id: `pay_${crypto.randomBytes(4).toString('hex')}`,
    taskId, outTradeNo, kind, amountCents,
    status: 'pending',           // pending → paid → closed
    prepayId: r.prepayId || '',
    provider: prov.name,
    settledCents: 0, refundedCents: 0, feeCents: 0,
    createdAt: Date.now(), paidAt: null
  };
  db.payments.push(order);
  return order;
}

/* 收到支付成功回调（已验签）：标记已付 + 记账 + 解锁任务 */
function applyPaid(db, { outTradeNo, amountCents, successTime }) {
  ensure(db);
  const o = db.payments.find(p => p.outTradeNo === outTradeNo);
  if (!o) return { ok: false, reason: 'unknown_order' };
  if (o.status === 'paid' || o.status === 'closed') {
    return { ok: true, idempotent: true, order: o };   // 重复回调直接返回
  }
  if (amountCents && amountCents !== o.amountCents) {
    return { ok: false, reason: 'amount_mismatch', expect: o.amountCents, got: amountCents };
  }
  o.status = 'paid';
  o.paidAt = successTime ? Date.parse(successTime) || Date.now() : Date.now();
  L.postPrepay(db, { taskId: o.taskId, outTradeNo, amountCents: o.amountCents });
  const t = (db.tasks || []).find(x => x.id === o.taskId);
  if (t) {
    t.paymentState = 'paid';
    t.paidAmount = (t.paidAmount || 0) + o.amountCents / 100;
    if (t.status === 'pending_payment') t.status = 'published';
  }
  return { ok: true, order: o, task: t };
}

/* 结算：按已付订单 FIFO 分配「结算额」与「退款额」，逐笔调用通道 + 记账
 * amountCents = 结算给接单人的总额（含平台服务费）；refundCents = 退回买家。
 * 幂等：通道用 outSettleNo/outRefundNo，账本用 refId，重复调用不会重复记账。
 */
async function settleTask(db, task, { amountCents = 0, refundCents = 0 } = {}) {
  ensure(db);
  const prov = getProvider();
  const orders = db.payments
    .filter(p => p.taskId === task.id && p.status === 'paid')
    .sort((a, b) => (a.paidAt || 0) - (b.paidAt || 0));

  let settleLeft = Math.max(0, Math.round(amountCents));
  let refundLeft = Math.max(0, Math.round(refundCents));
  const totalFee = Math.round(settleLeft * FEE_RATE);
  let feeLeft = totalFee;
  const done = [];

  for (const o of orders) {
    const avail = o.amountCents - o.settledCents - o.refundedCents;
    if (avail <= 0) continue;

    const s = Math.min(avail, settleLeft);
    const r = Math.min(avail - s, refundLeft);

    if (s > 0) {
      const fee = Math.min(feeLeft, Math.round(s * FEE_RATE));
      feeLeft -= fee;
      await prov.settle({
        outTradeNo: o.outTradeNo,
        outSettleNo: `ST${o.outTradeNo}`,
        amountCents: s, feeCents: fee,
        subMchId: task.taker || 'mock_sub_mch'
      });
      L.postSettle(db, {
        taskId: task.id, outTradeNo: o.outTradeNo, amountCents: s, feeCents: fee,
        refId: `settle_${task.id}_${o.outTradeNo}`
      });
      o.settledCents += s; o.feeCents += fee;
      settleLeft -= s;
      done.push({ outTradeNo: o.outTradeNo, settleCents: s, feeCents: fee });
    }

    if (r > 0) {
      await prov.refund({
        outTradeNo: o.outTradeNo,
        outRefundNo: `RF${o.outTradeNo}`,
        amountCents: r, reason: '任务结算退回'
      });
      L.postRefund(db, {
        taskId: task.id, outTradeNo: o.outTradeNo, amountCents: r,
        refId: `refund_${task.id}_${o.outTradeNo}`
      });
      o.refundedCents += r;
      refundLeft -= r;
      done.push({ outTradeNo: o.outTradeNo, refundCents: r });
    }

    if (o.settledCents + o.refundedCents >= o.amountCents) o.status = 'closed';
  }

  task.paymentState = settleLeft === 0 && refundLeft === 0 ? 'settled' : 'partial';
  task.settlement = {
    amountCents: Math.round(amountCents), feeCents: totalFee,
    takerCents: Math.round(amountCents) - totalFee,
    refundCents: Math.round(refundCents),
    leftovers: { settleLeft, refundLeft }, at: Date.now()
  };
  return { ok: true, done, settlement: task.settlement };
}

module.exports = { ensure, createOrder, applyPaid, settleTask, FEE_RATE };
