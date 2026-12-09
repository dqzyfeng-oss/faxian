'use strict';
/* 登录 + 内容安全：需要真实调用微信接口，离线时自动跳过并提示 */
const B = 'http://127.0.0.1:3993';
const j = async (p, opt = {}) => {
  const r = await fetch(B + p, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opt));
  const t = await r.text();
  let body; try { body = JSON.parse(t); } catch { body = t; }
  return { code: r.status, body };
};
const ok = (c, m, skip) => {
  if (c) console.log('✅ ' + m);
  else if (skip) console.log('⏭  跳过：' + m);
  else { console.error('❌ ' + m); process.exitCode = 1; }
};

(async () => {
  /* 1. 登录：假 code 应回退到开发态身份，不报 500 */
  const lg = await j('/api/login', { method: 'POST', body: JSON.stringify({ code: 'fake_code_for_test', nick: '张三' }) });
  ok(lg.code === 200 && lg.body.openid, `登录接口可用（${lg.body.dev ? '开发态' : '真实'}身份：${lg.body.openid}）`);

  /* 2. 正常文本放行 */
  const good = await j('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ title: '帮我拍一下货架', desc: '想看看货架第几层有货', minutes: 5, unitPrice: 1 })
  });
  const secGood = (good.body && good.body.sec) || {};
  ok(good.code === 200, '正常内容放行');
  ok(secGood.checked === true, '内容安全接口确实被调用（checked=true）', secGood.checked === false);
  ok(secGood.suggest === 'pass', '微信判定为安全（suggest=pass）', secGood.suggest === 'unknown');

  /* 3. 违规文本拦截 */
  const badTitle = '出售银行卡洗钱刷单代开发票' + Date.now();
  const bad = await j('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ title: badTitle, minutes: 5, unitPrice: 1 })
  });
  ok(bad.code === 400 && /安全检测/.test(bad.body.error || ''), '违规内容被拒绝（400 + 人话提示）',
    (bad.body && bad.body.sec && bad.body.sec.suggest === 'unknown'));

  /* 4. 拦截后的任务没有落库 */
  const list = await j('/api/tasks?limit=50');
  ok(Array.isArray(list.body) && !list.body.some(t => t.title === badTitle), '被拒内容没有写入任务列表');
})();
