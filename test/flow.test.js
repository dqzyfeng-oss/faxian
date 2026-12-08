'use strict';
const B = 'http://127.0.0.1:3999';
const j = async (p, opt = {}) => {
  const r = await fetch(B + p, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opt));
  const txt = await r.text();
  let body; try { body = JSON.parse(txt); } catch { body = txt; }
  return { code: r.status, body };
};
const ok = (c, m) => { if (!c) { console.error('❌ ' + m); process.exitCode = 1; } else console.log('✅ ' + m); };

(async () => {
  const t = (await j('/api/tasks', { method: 'POST', body: JSON.stringify({ title: '计费流程测试', minutes: 5, unitPrice: 1, buyer: '测试买家' }) })).body;
  ok(t.prepaidAmount === 5, `建单预付 5 元（实际 ${t.prepaidAmount}）`);

  ok((await j(`/api/tasks/${t.id}/claim`, { method: 'POST', body: JSON.stringify({ taker: '接单人A' }) })).code === 200, '接单成功');
  ok((await j(`/api/tasks/${t.id}/live`, { method: 'POST', body: '{}' })).code === 200, '开始连线');

  const b1 = (await j(`/api/tasks/${t.id}/bill`)).body;
  ok(b1.running === true, '计费预览 running=true');
  ok(b1.remainingSeconds <= 300 && b1.remainingSeconds > 290, `剩余 ${b1.remainingSeconds}s`);

  const e1 = (await j(`/api/tasks/${t.id}/end`, { method: 'POST', body: JSON.stringify({ by: 'buyer', reason: 'done' }) })).body;
  ok(e1.bill.freeGrace === true && e1.bill.amount === 0, `立刻结束 → 免费宽限，收费 ${e1.bill.amount} 元，退 ${e1.bill.refund} 元`);
  ok(e1.task.status === 'closed', `状态 ${e1.task.status}`);

  // 争议路径
  const t2 = (await j('/api/tasks', { method: 'POST', body: JSON.stringify({ title: '争议流程测试', minutes: 10, unitPrice: 1, buyer: '测试买家' }) })).body;
  await j(`/api/tasks/${t2.id}/claim`, { method: 'POST', body: JSON.stringify({ taker: '接单人B' }) });
  await j(`/api/tasks/${t2.id}/live`, { method: 'POST', body: '{}' });
  const e2 = (await j(`/api/tasks/${t2.id}/end`, { method: 'POST', body: JSON.stringify({ by: 'buyer', reason: 'unsatisfied', note: '镜头没对准' }) })).body;
  ok(e2.bill.held === true && e2.bill.settled === false, '不达标 → 费用挂起待裁决');
  ok(e2.task.status === 'disputed', `状态 ${e2.task.status}`);

  // 评分
  const r1 = (await j('/api/ratings', { method: 'POST', body: JSON.stringify({ taskId: t.id, from: '测试买家', to: '接单人A', stars: 4, tags: ['准时'] }) })).body;
  ok(r1.target && r1.target.avg === 4 && r1.target.count === 1, `评分入库：${r1.target.avg} 分 / ${r1.target.count} 条`);
  ok((await j('/api/ratings', { method: 'POST', body: JSON.stringify({ taskId: t.id, from: '测试买家', to: '接单人A', stars: 5 }) })).code === 409, '同一单重复评分被拒');

  // 封禁：两次冲突
  const rp1 = (await j('/api/reports', { method: 'POST', body: JSON.stringify({ taskId: t2.id, by: '测试买家', against: '接单人B', reason: 'conflict' }) })).body;
  ok(/7 天/.test(rp1.rule), `首次冲突 → ${rp1.rule}`);
  const rp2 = (await j('/api/reports', { method: 'POST', body: JSON.stringify({ by: '测试买家', against: '接单人B', reason: 'conflict' }) })).body;
  ok(/封禁/.test(rp2.rule) && rp2.target.banned === true, `二次冲突 → ${rp2.rule}`);

  const t3 = (await j('/api/tasks', { method: 'POST', body: JSON.stringify({ title: '封禁校验', minutes: 5, unitPrice: 1, buyer: '测试买家' }) })).body;
  const c3 = await j(`/api/tasks/${t3.id}/claim`, { method: 'POST', body: JSON.stringify({ taker: '接单人B' }) });
  ok(c3.code === 403, `被封禁者接单被拒：${c3.body.error}`);
  await j(`/api/tasks/${t3.id}/close`, { method: 'POST', body: '{}' });
})();
