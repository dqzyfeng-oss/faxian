'use strict';
/* 账本：复式记账（借方 +、贷方 -，每笔流水合计为 0）
 *
 * 账户含义：
 *   platform_cash  平台收到的现金（资产）
 *   escrow         代收待结算的预付款（负债，余额为负）
 *   taker_payable  应付给接单人的钱（负债，结算时确认、打款时清零）
 *   fee_income     平台服务费收入（收入，余额为负）
 * 退款 = 代收负债减少 + 现金流出（不再单设统计账户，避免账本不平）
 *
 * 关键不变量：所有账户余额之和恒等于 0；每笔流水的 delta 之和恒等于 0。
 */
const crypto = require('crypto');

const ACCOUNTS = ['platform_cash', 'escrow', 'taker_payable', 'fee_income'];
const FEE_RATE = Number(process.env.PLATFORM_FEE_RATE || 0.1);   // 平台服务费率，默认 10%（红线 ≤30%）

const yuan = (cents) => +(cents / 100).toFixed(2);
const cents = (y) => Math.round(Number(y || 0) * 100);
const uid = (p) => `${p}_${crypto.randomBytes(4).toString('hex')}`;

function ensure(db) {
  if (!Array.isArray(db.ledger)) db.ledger = [];
}

/* 记一笔：rows = [{account, deltaCents}]，必须平衡；refId 相同则幂等跳过 */
function post(db, { type, taskId = null, outTradeNo = null, refId, memo = '', rows }) {
  ensure(db);
  const sum = rows.reduce((s, r) => s + r.deltaCents, 0);
  if (sum !== 0) throw new Error(`账本不平：${type} 差额 ${sum}`);
  if (refId && db.ledger.some(e => e.refId === refId && e.type === type)) {
    return { idempotent: true };
  }
  const ts = Date.now();
  for (const r of rows) {
    if (!ACCOUNTS.includes(r.account)) throw new Error('未知账户：' + r.account);
    db.ledger.push({
      id: uid('lg'), ts, type, taskId, outTradeNo, refId: refId || null,
      account: r.account, deltaCents: r.deltaCents, memo
    });
  }
  return { ok: true, rows: rows.length };
}

/* 收款：买家预付 → 平台现金 +，代收负债 + */
function postPrepay(db, { taskId, outTradeNo, amountCents, refId }) {
  return post(db, {
    type: 'prepay', taskId, outTradeNo, refId: refId || `pay_${outTradeNo}`,
    memo: '买家预付（进入代收/冻结）',
    rows: [{ account: 'platform_cash', deltaCents: amountCents }, { account: 'escrow', deltaCents: -amountCents }]
  });
}

/* 退款：代收负债减少，退出给买家 */
function postRefund(db, { taskId, outTradeNo, amountCents, refId }) {
  if (!(amountCents > 0)) return { skipped: true };
  return post(db, {
    type: 'refund', taskId, outTradeNo, refId: refId || `refund_${taskId}_${amountCents}`,
    memo: '退回买家',
    rows: [{ account: 'escrow', deltaCents: amountCents }, { account: 'platform_cash', deltaCents: -amountCents }]
  });
}

/* 结算：代收里解冻 amountCents（= 结算给接单人的总额，含平台服务费）
 *       其中 feeCents 归平台收入，余款记应付接单人，随后自动打款清零 */
function postSettle(db, { taskId, outTradeNo, amountCents, feeCents = 0, refId }) {
  if (!(amountCents > 0)) return { skipped: true };
  if (feeCents > amountCents) throw new Error('服务费不能超过结算金额');
  const takerCents = amountCents - feeCents;
  const rows = [
    { account: 'escrow', deltaCents: amountCents },
    { account: 'fee_income', deltaCents: -feeCents },
    { account: 'taker_payable', deltaCents: -takerCents }
  ];
  if (takerCents > 0) {
    /* 自动打款（T+1 到银行卡），应付清零 */
    rows.push({ account: 'taker_payable', deltaCents: takerCents });
    rows.push({ account: 'platform_cash', deltaCents: -takerCents });
  }
  return post(db, {
    type: 'settle', taskId, outTradeNo, refId: refId || `settle_${taskId}`,
    memo: `结算 ¥${yuan(amountCents)}（平台服务费 ¥${yuan(feeCents)}）`,
    rows
  });
}

function balances(db) {
  ensure(db);
  const out = {};
  for (const a of ACCOUNTS) out[a] = 0;
  for (const e of db.ledger) out[e.account] = (out[e.account] || 0) + e.deltaCents;
  return out;
}

function taskLedger(db, taskId) {
  ensure(db);
  return db.ledger.filter(e => e.taskId === taskId);
}

/* 按任务汇总（分），供对账和页面展示 */
function taskSummary(db, taskId) {
  const rows = taskLedger(db, taskId);
  const sum = (type, account) => rows.filter(r => r.type === type && r.account === account)
    .reduce((s, r) => s + r.deltaCents, 0);
  const paidCents = -sum('prepay', 'escrow');        // 收款进代收的金额
  const refundedCents = sum('refund', 'escrow');      // 已退给买家（退款时代收被冲回）
  const settledCents = sum('settle', 'escrow');       // 解冻结算的总额
  const feeCents = -sum('settle', 'fee_income');      // 平台服务费收入
  return {
    paidCents,
    refundedCents,
    settledCents,
    feeCents,
    takerCents: settledCents - feeCents,
    rows: rows.length
  };
}

module.exports = { ACCOUNTS, FEE_RATE, yuan, cents, post, postPrepay, postRefund, postSettle, balances, taskLedger, taskSummary, ensure };
