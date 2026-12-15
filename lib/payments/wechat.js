'use strict';
/* 微信支付（v3 JSAPI + 收付通）真实实现 —— 骨架，等商户号下来后填。
 *
 * 需要的环境变量：
 *   WXPAY_MCHID            商户号（平台）
 *   WXPAY_API_V3_KEY       APIv3 密钥
 *   WXPAY_SERIAL_NO        平台证书序列号
 *   WXPAY_PRIVATE_KEY      apiclient_key.pem 内容（可用 \n 转义）
 * 收付通相关：WXPAY_SUB_MCHID 默认二级商户，或按接单人动态进件。
 *
 * 接口与 MockProvider 完全一致，切换只需要 PAY_PROVIDER=wechat。
 * 参考：wechatpay-node-v3（回调验签 + JSAPI 下单 + 分账/退款）。
 */
class WechatProvider {
  constructor() {
    this.name = 'wechat';
    this.required = ['WXPAY_MCHID', 'WXPAY_API_V3_KEY', 'WXPAY_SERIAL_NO', 'WXPAY_PRIVATE_KEY'];
    this.missing = this.required.filter(k => !process.env[k]);
  }

  ensure() {
    if (this.missing.length) {
      throw new Error('微信支付未配置，缺少：' + this.missing.join(', ') + '（当前应使用 PAY_PROVIDER=mock 本地联调）');
    }
  }

  async createPayment() { this.ensure(); throw new Error('WechatProvider.createPayment 待实现'); }
  async query() { this.ensure(); throw new Error('WechatProvider.query 待实现'); }
  async close() { this.ensure(); throw new Error('WechatProvider.close 待实现'); }
  async refund() { this.ensure(); throw new Error('WechatProvider.refund 待实现'); }
  async settle() { this.ensure(); throw new Error('WechatProvider.settle 待实现'); }
  verifyNotify() { this.ensure(); throw new Error('WechatProvider.verifyNotify 待实现'); }
  statement() { this.ensure(); return []; }
}

module.exports = { WechatProvider };
