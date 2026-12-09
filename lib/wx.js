'use strict';
/* 微信小程序服务端能力：登录换 openid、内容安全检测
 * 凭据来源优先级：环境变量 WX_APPID/WX_SECRET → .secrets/wechat-test.json
 * 未配置或调用失败时一律「放行但标记 checked:false」，不阻断业务。
 */
const fs = require('fs');
const path = require('path');

function loadCreds() {
  const env = { appid: process.env.WX_APPID, secret: process.env.WX_SECRET };
  if (env.appid && env.secret) return env;
  const p = path.join(__dirname, '..', '.secrets', 'wechat-test.json');
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    return { appid: j.appid, secret: j.appsecret || j.secret };
  } catch {
    return { appid: '', secret: '' };
  }
}

const CREDS = loadCreds();
const configured = !!(CREDS.appid && CREDS.secret);

let TOKEN = { value: '', exp: 0 };

async function getAccessToken(force) {
  if (!configured) throw new Error('未配置微信凭据');
  if (!force && TOKEN.value && Date.now() < TOKEN.exp) return TOKEN.value;
  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${CREDS.appid}&secret=${CREDS.secret}`;
  const r = await fetch(url);
  const d = await r.json();
  if (!d.access_token) throw new Error('获取 access_token 失败：' + (d.errmsg || JSON.stringify(d)));
  TOKEN = { value: d.access_token, exp: Date.now() + (d.expires_in - 300) * 1000 };
  return TOKEN.value;
}

/* 小程序 wx.login 的 code 换 openid */
async function code2session(code) {
  if (!configured) return { ok: false, reason: 'not_configured' };
  const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${CREDS.appid}&secret=${CREDS.secret}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
  const r = await fetch(url);
  const d = await r.json();
  if (!d.openid) return { ok: false, reason: d.errmsg || 'code2session 失败', errcode: d.errcode };
  return { ok: true, openid: d.openid, unionid: d.unionid || '' };
}

/* 文本内容安全
 * v2（带 openid）结果更细；v2 报错或没有 openid 时回退 v1。
 * 结论：pass=true 只在微信明确返回「安全」时成立，其余一律 checked:false（放行但标记未检测）。
 */
async function callSecCheck(text, openid, v2) {
  const token = await getAccessToken();
  const body = v2
    ? { content: text, version: 2, scene: 2, openid }
    : { content: text };
  const r = await fetch(`https://api.weixin.qq.com/wxa/msg_sec_check?access_token=${token}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json();
  if (d.errcode === 40001 || d.errcode === 42001) {
    await getAccessToken(true);
    return callSecCheck(text, openid, v2);
  }
  if (d.errcode === 0) {
    const suggest = (d.result && d.result.suggest) || 'pass';
    return { pass: suggest === 'pass', checked: true, suggest, label: (d.result && d.result.label) || 100 };
  }
  if (d.errcode === 87014) {
    return { pass: false, checked: true, suggest: 'risky', label: (d.result && d.result.label) || 200 };
  }
  return { pass: true, checked: false, suggest: 'unknown', errcode: d.errcode, note: d.errmsg };
}

async function msgSecCheck(content, openid) {
  const text = String(content || '').trim();
  if (!text) return { pass: true, checked: false, suggest: 'pass', label: 100 };
  if (!configured) return { pass: true, checked: false, suggest: 'pass', label: 100, note: '未配置微信凭据，跳过检测' };
  try {
    const slice = text.slice(0, 500);
    if (openid) {
      const v2 = await callSecCheck(slice, openid, true);
      if (v2.checked) return v2;
    }
    const v1 = await callSecCheck(slice, '', false);
    return v1;
  } catch (e) {
    return { pass: true, checked: false, suggest: 'unknown', label: 100, note: '检测调用失败放行：' + e.message };
  }
}

module.exports = { configured, getAccessToken, code2session, msgSecCheck, appid: CREDS.appid };
