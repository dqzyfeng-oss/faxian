'use strict';
/* 对账：平台账本 vs 支付通道账单，逐笔比对，输出差异清单。
 * 平台侧取 db.payments（状态机）+ db.ledger（账本），通道侧取 provider.statement()。
 */
const L = require('./ledger');

function platformView(db) {
  const out = {};
  for (const o of db.payments || []) {
    const paid = o.status === 'paid' || o.status === 'closed' ? o.amountCents : 0;
    out[o.outTradeNo] = {
      outTradeNo: o.outTradeNo,
      paidCents: paid,
      refundedCents: o.refundedCents || 0,
      settledCents: o.settledCents || 0,
      feeCents: o.feeCents || 0,
      takerCents: (o.settledCents || 0) - (o.feeCents || 0)
    };
  }
  return out;
}

function reconcile(db, provider) {
  const diffs = [];
  const plat = platformView(db);
  const prov = {};
  for (const s of provider.statement()) prov[s.outTradeNo] = s;

  const keys = new Set([...Object.keys(plat), ...Object.keys(prov)]);
  for (const k of keys) {
    const a = plat[k];
    const b = prov[k];
    if ((!a || a.paidCents === 0) && b && b.paidCents > 0) {
      diffs.push({ outTradeNo: k, field: 'order', platform: a ? '未入账' : '缺失', provider: '已收款', amountCents: b.paidCents, note: '通道收到钱但平台没入账（回调丢失？）' });
      continue;
    }
    if (a && a.paidCents > 0 && !b) {
      diffs.push({ outTradeNo: k, field: 'order', platform: '已付款', provider: '缺失', note: '平台记已付但通道查不到单' });
      continue;
    }
    if (!a || !b) continue;
    if (a.paidCents !== b.paidCents) diffs.push({ outTradeNo: k, field: 'paidCents', platform: a.paidCents, provider: b.paidCents });
    for (const f of ['refundedCents', 'settledCents', 'feeCents', 'takerCents']) {
      if ((a[f] || 0) !== (b[f] || 0)) diffs.push({ outTradeNo: k, field: f, platform: a[f] || 0, provider: b[f] || 0 });
    }
  }

  /* 平台内部一致性：账本与支付单是否对得上 */
  const bal = L.balances(db);
  const sumBal = Object.values(bal).reduce((s, v) => s + v, 0);
  if (sumBal !== 0) diffs.push({ outTradeNo: '-', field: 'ledger_balance', platform: sumBal, provider: 0, note: '账本不平（所有账户余额之和应为 0）' });

  const byTask = {};
  for (const o of db.payments || []) {
    const s = L.taskSummary(db, o.taskId);
    byTask[o.taskId] = s;
    const paidByLedger = s.paidCents;
    const paidByOrders = (db.payments || []).filter(p => p.taskId === o.taskId && (p.status === 'paid' || p.status === 'closed'))
      .reduce((x, p) => x + p.amountCents, 0);
    if (paidByLedger !== paidByOrders) {
      diffs.push({ outTradeNo: o.outTradeNo, field: 'task_paid', platform: paidByOrders, provider: paidByLedger, note: `任务 ${o.taskId}：支付单已付金额与账本收款不一致` });
    }
  }

  const totals = Object.values(prov).reduce((t, b) => ({
    paidCents: t.paidCents + (b.paidCents || 0),
    refundedCents: t.refundedCents + (b.refundedCents || 0),
    takerCents: t.takerCents + (b.takerCents || 0),
    feeCents: t.feeCents + (b.feeCents || 0)
  }), { paidCents: 0, refundedCents: 0, takerCents: 0, feeCents: 0 });

  return { ok: diffs.length === 0, checked: keys.size, diffs, balances: bal, totals, at: Date.now() };
}

module.exports = { reconcile, platformView };
