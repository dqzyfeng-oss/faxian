#!/usr/bin/env node
'use strict';
/* 对账命令行：node scripts/reconcile.js [--data <目录>] [--json]
 * 读取 data/state.json（平台账本与支付单）和 data/mockpay.json（通道账单），逐笔比对。
 * 有差异时退出码 1 —— 方便挂到每日定时任务上告警。
 */
const fs = require('fs');
const path = require('path');
const { MockProvider } = require('../lib/payments/mock');
const { reconcile } = require('../lib/reconcile');

const args = process.argv.slice(2);
const dataIdx = args.indexOf('--data');
const DATA = dataIdx >= 0 ? args[dataIdx + 1] : path.join(__dirname, '..', 'data');
const asJson = args.includes('--json');

const yuan = (c) => (c / 100).toFixed(2);

function main() {
  let db;
  try {
    db = JSON.parse(fs.readFileSync(path.join(DATA, 'state.json'), 'utf8'));
  } catch (e) {
    console.error('读取平台账本失败：' + e.message);
    process.exit(2);
  }
  const prov = new MockProvider(process.env.MOCKPAY_FILE || path.join(DATA, 'mockpay.json'));
  const rep = reconcile(db, prov);

  if (asJson) { console.log(JSON.stringify(rep, null, 2)); process.exit(rep.ok ? 0 : 1); }

  const L = (s) => console.log(s);
  L('══════ 对账报告 ══════');
  L(`时间        ：${new Date(rep.at).toLocaleString('zh-CN')}`);
  L(`比对笔数    ：${rep.checked}`);
  L(`通道收款    ：¥${yuan(rep.totals.paidCents)}`);
  L(`已退款      ：¥${yuan(rep.totals.refundedCents)}`);
  L(`打给接单人  ：¥${yuan(rep.totals.takerCents)}`);
  L(`平台服务费  ：¥${yuan(rep.totals.feeCents)}`);
  L(`账本代收余额：¥${yuan(-rep.balances.escrow)}（应为冻结中的预付）`);
  L(`账本是否平衡：${Object.values(rep.balances).reduce((a, b) => a + b, 0) === 0 ? '是' : '否'}`);
  L('');
  if (rep.ok) {
    L('结果：✅ 无差异');
  } else {
    L(`结果：❌ 发现 ${rep.diffs.length} 处差异`);
    for (const d of rep.diffs) {
      L(`  · ${d.outTradeNo}  [${d.field}]  平台=${typeof d.platform === 'number' ? yuan(d.platform) : d.platform}  通道=${typeof d.provider === 'number' ? yuan(d.provider) : d.provider}${d.note ? '  ' + d.note : ''}`);
    }
  }
  process.exit(rep.ok ? 0 : 1);
}

main();
