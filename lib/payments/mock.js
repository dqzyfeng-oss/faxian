'use strict';
/* Mock 支付通道：实现与真实微信支付同一套接口形状，用来在本地把
 * 「下单 → 付款 → 回调 → 冻结 → 结算/退款 → 对账」整条链路跑通。
 * 不碰真钱，不联网。账单单独存一个文件，供对账脚本做"独立数据源"。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SECRET = 'mockpay-secret-local';

function hmac(ts, body) {
  return crypto.createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex');
}

class MockProvider {
  constructor(file) {
    this.name = 'mock';
    this.file = file || path.join(__dirname, '..', '..', 'data', 'mockpay.json');
    this.data = { orders: {}, seq: 1 };
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch { /* 首次运行 */ }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 1));
  }

  /* ---- 商户侧接口（平台调用） ---- */

  /* 统一下单：返回 prepayId（对应真实环境的 prepay_id） */
  async createPayment({ outTradeNo, amountCents, subject = '', openid = '' }) {
    if (!outTradeNo || !(amountCents > 0)) throw new Error('参数不合法');
    if (this.data.orders[outTradeNo]) throw new Error('outTradeNo 重复：' + outTradeNo);
    this.data.orders[outTradeNo] = {
      outTradeNo, amountCents, subject, openid,
      prepayId: 'mock_prepay_' + crypto.randomBytes(4).toString('hex'),
      state: 'NOTPAY',           // NOTPAY → SUCCESS → 结算/退款后仍为 SUCCESS
      createdAt: Date.now(), paidAt: null,
      refundedCents: 0, takerCents: 0, feeCents: 0,
      refunds: [], settles: []
    };
    this.save();
    return { prepayId: this.data.orders[outTradeNo].prepayId, outTradeNo };
  }

  async query(outTradeNo) {
    const o = this.data.orders[outTradeNo];
    if (!o) return { state: 'NOTEXIST' };
    return { state: o.state, amountCents: o.amountCents, paidAt: o.paidAt };
  }

  async close(outTradeNo) {
    const o = this.data.orders[outTradeNo];
    if (o && o.state === 'NOTPAY') { o.state = 'CLOSED'; this.save(); }
    return { ok: true };
  }

  /* 退款：同一 outRefundNo 幂等 */
  async refund({ outTradeNo, outRefundNo, amountCents, reason = '' }) {
    const o = this.mustGet(outTradeNo);
    if (o.state !== 'SUCCESS') throw new Error('只有已付款的订单能退款');
    if (o.refunds.some(r => r.outRefundNo === outRefundNo)) return { ok: true, idempotent: true };
    if (!(amountCents > 0)) throw new Error('退款金额必须大于 0');
    if (o.refundedCents + amountCents + (o.takerCents + o.feeCents) > o.amountCents) throw new Error('退款超过可退金额（已结算部分不能退）');
    o.refundedCents += amountCents;
    o.refunds.push({ outRefundNo, amountCents, reason, at: Date.now() });
    this.save();
    return { ok: true, refundedCents: o.refundedCents };
  }

  /* 结算：按笔抽佣（≤30%），余款打给接单人的二级商户；同一 outSettleNo 幂等 */
  async settle({ outTradeNo, outSettleNo, amountCents, feeCents = 0, subMchId = 'mock_sub_mch' }) {
    const o = this.mustGet(outTradeNo);
    if (o.state !== 'SUCCESS') throw new Error('只有已付款的订单能结算');
    if (o.settles.some(s => s.outSettleNo === outSettleNo)) return { ok: true, idempotent: true };
    if (!(amountCents > 0)) throw new Error('结算金额必须大于 0');
    if (feeCents < 0 || feeCents > amountCents * 0.3 + 1) throw new Error('抽佣超过 30% 上限');
    if (o.takerCents + amountCents + o.refundedCents > o.amountCents) throw new Error('结算+退款超过付款金额');
    o.feeCents += feeCents;
    o.takerCents += amountCents - feeCents;
    o.settles.push({ outSettleNo, amountCents, feeCents, subMchId, at: Date.now() });
    this.save();
    return { ok: true, takerCents: o.takerCents, feeCents: o.feeCents };
  }

  /* ---- 「用户付款」模拟：本地测试用，真实环境由微信回调触发 ---- */
  async pay(outTradeNo) {
    const o = this.mustGet(outTradeNo);
    if (o.state === 'SUCCESS') return { ok: true, already: true };
    if (o.state !== 'NOTPAY') throw new Error('订单状态 ' + o.state + ' 不能支付');
    o.state = 'SUCCESS';
    o.paidAt = Date.now();
    this.save();
    return { ok: true, paidAt: o.paidAt };
  }

  /* 构造一条带签名的回调报文（形状对齐微信 v3 的 notify） */
  buildNotify(outTradeNo) {
    const o = this.mustGet(outTradeNo);
    const body = JSON.stringify({
      event_type: 'TRANSACTION.SUCCESS',
      resource: { out_trade_no: o.outTradeNo, amount: { total: o.amountCents }, success_time: new Date(o.paidAt || Date.now()).toISOString() }
    });
    const ts = String(Math.floor(Date.now() / 1000));
    return { headers: { 'x-pay-ts': ts, 'x-pay-sign': hmac(ts, body) }, body };
  }

  verifyNotify({ headers, body }) {
    const ts = headers && headers['x-pay-ts'];
    const sign = headers && headers['x-pay-sign'];
    if (!ts || !sign) return { valid: false, reason: '缺少签名头' };
    const expect = hmac(ts, body);
    const a = Buffer.from(expect), b = Buffer.from(sign);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { valid: false, reason: '验签失败' };
    let n; try { n = JSON.parse(body); } catch { return { valid: false, reason: '报文不是 JSON' }; }
    return {
      valid: true,
      notify: {
        outTradeNo: n.resource.out_trade_no,
        amountCents: n.resource.amount.total,
        successTime: n.resource.success_time
      }
    };
  }

  /* ---- 对账数据源：通道侧账单 ---- */
  statement() {
    return Object.values(this.data.orders).map(o => ({
      outTradeNo: o.outTradeNo,
      state: o.state,
      paidCents: o.state === 'SUCCESS' ? o.amountCents : 0,
      refundedCents: o.refundedCents,
      settledCents: o.settles.reduce((s, x) => s + x.amountCents, 0),
      takerCents: o.takerCents,
      feeCents: o.feeCents
    }));
  }

  mustGet(outTradeNo) {
    const o = this.data.orders[outTradeNo];
    if (!o) throw new Error('订单不存在：' + outTradeNo);
    return o;
  }
}

module.exports = { MockProvider, SECRET };
