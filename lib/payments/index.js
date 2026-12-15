'use strict';
const path = require('path');
const { MockProvider } = require('./mock');

let provider = null;

function getProvider() {
  if (provider) return provider;
  const kind = String(process.env.PAY_PROVIDER || 'mock').toLowerCase();
  if (kind === 'wechat') {
    const { WechatProvider } = require('./wechat');
    provider = new WechatProvider();
  } else {
    provider = new MockProvider(process.env.MOCKPAY_FILE || path.join(__dirname, '..', '..', 'data', 'mockpay.json'));
  }
  return provider;
}

/* 测试用：切换/重置通道 */
function setProvider(p) { provider = p; }
function isMock() { return getProvider().name === 'mock'; }

module.exports = { getProvider, setProvider, isMock };
