'use strict';
const B = 'http://127.0.0.1:3999';
const j = async (p, opt = {}) => {
  const r = await fetch(B + p, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opt));
  const t = await r.text();
  let body; try { body = JSON.parse(t); } catch { body = t; }
  return { code: r.status, body, headers: r.headers };
};
const ok = (c, m) => { if (!c) { console.error('❌ ' + m); process.exitCode = 1; } else console.log('✅ ' + m); };

(async () => {
  const t = (await j('/api/tasks', { method: 'POST', body: JSON.stringify({ title: '筛选与续费测试', city: '杭州文三路', minutes: 10, unitPrice: 2, buyer: '买家S2' }) })).body;
  ok(t.prepaidAmount === 20 && t.minutes === 10, `建单 10 分钟 × ¥2 = 预付 ¥${t.prepaidAmount}`);

  const list = (await j('/api/tasks?scope=hall&city=杭州')).body;
  ok(Array.isArray(list), '大厅接口仍返回数组（兼容 H5）');
  ok(list.some(x => x.id === t.id), '按城市筛选命中');
  const cheap = (await j('/api/tasks?scope=hall&maxPrice=1')).body;
  ok(!cheap.some(x => x.id === t.id), '单价上限筛选生效');
  const page = await j('/api/tasks?scope=hall&limit=2&offset=0');
  ok(page.body.length <= 2 && page.headers.get('x-total-count'), `分页 limit=2 生效（总 ${page.headers.get('x-total-count')}）`);

  await j(`/api/tasks/${t.id}/claim`, { method: 'POST', body: JSON.stringify({ taker: '接单人S2' }) });
  await j(`/api/tasks/${t.id}/live`, { method: 'POST', body: '{}' });
  const ex = (await j(`/api/tasks/${t.id}/extend`, { method: 'POST', body: JSON.stringify({ minutes: 5 }) })).body;
  ok(ex.task.minutes === 15 && ex.prepaidAmount === 30, `续费 5 分钟 → 共 15 分钟，预付 ¥${ex.prepaidAmount}`);

  const bad = await j(`/api/tasks/${t.id}/extend`, { method: 'POST', body: JSON.stringify({ minutes: 5 }) });
  ok(bad.code === 200, '连线中可多次续费');

  const e = (await j(`/api/tasks/${t.id}/end`, { method: 'POST', body: JSON.stringify({ by: 'buyer', reason: 'unsatisfied', note: '没拍到关键部位' }) })).body;
  ok(e.task.status === 'disputed' && e.bill.held === true, '未达标 → 争议挂起');

  const sum1 = (await j('/api/admin/summary')).body;
  ok(sum1.disputes.some(d => d.id === t.id), '后台能查到待裁决争议');

  const rs = (await j(`/api/tasks/${t.id}/resolve`, { method: 'POST', body: JSON.stringify({ result: 'split', ratio: 0.5 }) })).body;
  const half = +(rs.task.prepaidAmount * 0.5).toFixed(2);
  ok(rs.bill.amount === half && rs.bill.refund === half,
    `各半裁决（预付 ¥${rs.task.prepaidAmount}）：结算 ¥${rs.bill.amount}，退回 ¥${rs.bill.refund}`);
  ok(rs.task.status === 'closed' && rs.task.dispute.status === 'resolved', '裁决后任务关闭');

  const sum2 = (await j('/api/admin/summary')).body;
  ok(!sum2.disputes.some(d => d.id === t.id), '裁决后移出待办');

  const all = (await j('/api/tasks?limit=50')).body;
  ok(Array.isArray(all), '全量接口返回数组');
})();
