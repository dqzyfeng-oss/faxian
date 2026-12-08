'use strict';
/**
 * 发现 — 实时视频任务平台 · 双端 Demo 服务端
 * 目的：3 天内可对外演示（发单 → 接单 → 实时连线 → 回放 → 收藏）
 * 注意：Demo 用内存 + 本地文件，不接实名/支付/内容安全；正式版按 docs/03-合规红线.md 替换。
 */
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const UPLOADS = path.join(ROOT, 'uploads');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });

const DB_FILE = path.join(DATA, 'state.json');
const RETENTION_HOURS = 72;          // 默认保留
const FAVORITE_DAYS = 180;           // 收藏后延长

/* ---------------- 计费规则（服务端唯一权威，逻辑见 lib/billing.js） ---------------- */
const { BILL, computeBill } = require('./lib/billing');

let db = { tasks: [], videos: [], ratings: [], reports: [], users: {}, seq: 1 };
if (fs.existsSync(DB_FILE)) {
  try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) { console.error('state 读取失败，重建', e.message); }
}
db.ratings = db.ratings || [];
db.reports = db.reports || [];
db.users = db.users || {};

const save = () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 1));
const now = () => Date.now();
const uid = (p) => `${p}_${crypto.randomBytes(4).toString('hex')}`;

const app = express();
app.use(express.json({ limit: '4mb' }));
app.use(express.raw({ type: ['video/*', 'application/octet-stream'], limit: '300mb' }));
app.use(express.static(path.join(ROOT, 'public')));

/* ---------------- 任务 ---------------- */
app.get('/api/tasks', (req, res) => {
  const { scope } = req.query; // hall | mine
  let list = db.tasks.slice().sort((a, b) => b.createdAt - a.createdAt);
  if (scope === 'hall') list = list.filter(t => t.status === 'published');
  res.json(list);
});

app.post('/api/tasks', (req, res) => {
  const { title, desc, price, city, template, buyer, minutes, unitPrice } = req.body || {};
  if (!title) return res.status(400).json({ error: '标题必填' });
  const mins = Math.min(BILL.maxMinutes, Math.max(BILL.minMinutes, Number(minutes) || 15));
  const unit = Number(unitPrice) || BILL.unitPriceDefault;
  const total = +(mins * unit).toFixed(2);
  const task = {
    id: uid('task'),
    title, desc: desc || '', city: city || '不限',
    template: template || '现场查看',
    unitPrice: unit,
    minutes: mins,
    price: Number(price) || total,   // 兼容旧字段：等于预付总额
    prepaidAmount: total,
    buyer: buyer || '买家演示账号',
    taker: null,
    status: 'published',            // published → claimed → live → delivered → closed
    createdAt: now(),
    claimedAt: null,
    liveStartedAt: null,
    liveEndedAt: null,
    deliveredAt: null,
    bill: null,
    dispute: null,
    videoIds: []
  };
  db.tasks.push(task);
  save();
  res.json(task);
});

/* ---------------- 评分 / 封禁 ---------------- */
function scoreOf(name) {
  if (!name) return { name, avg: 5, count: 0 };
  db.users[name] = db.users[name] || { name, banned: false, banUntil: null, warns: 0 };
  const u = db.users[name];
  const list = db.ratings.filter(r => r.to === name);
  const recent = list.slice(-100);
  const avg = recent.length ? recent.reduce((s, r) => s + r.stars, 0) / recent.length : 5;
  return {
    name, avg: +avg.toFixed(2), count: list.length, isNew: list.length === 0,
    banned: !!u.banned, banUntil: u.banUntil || null, warns: u.warns || 0
  };
}
function bannedNow(name) {
  const u = db.users[name];
  if (!u || !u.banned) return false;
  if (u.banUntil && u.banUntil < now()) { u.banned = false; u.banUntil = null; save(); return false; }
  return true;
}
function gateFor(name) {
  const s = scoreOf(name);
  if (bannedNow(name)) return { ok: false, reason: '账号已被限制接单，可提交申诉' };
  if (s.count >= 5 && s.avg < 4.0) return { ok: false, reason: `评分 ${s.avg} 低于 4.0，暂时无法接单` };
  return { ok: true, score: s };
}

app.get('/api/users/:name', (req, res) => res.json(scoreOf(req.params.name)));

app.get('/api/tasks/:id', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  res.json(Object.assign({}, t, {
    takerScore: t.taker ? scoreOf(t.taker) : null,
    buyerScore: scoreOf(t.buyer)
  }));
});

app.post('/api/tasks/:id/claim', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  if (t.status !== 'published') return res.status(409).json({ error: '任务已被接走' });
  const taker = (req.body && req.body.taker) || '接单人演示账号';
  const gate = gateFor(taker);
  if (!gate.ok) return res.status(403).json({ error: gate.reason });
  t.status = 'claimed';
  t.taker = taker;
  t.claimedAt = now();
  save();
  res.json(t);
});

app.post('/api/tasks/:id/live', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  if (t.status !== 'claimed' && t.status !== 'published')
    return res.status(409).json({ error: `当前状态 ${t.status} 不能开始连线` });
  t.status = 'live';
  t.liveStartedAt = now();
  save();
  res.json(t);
});

/* 实时计费预览：前端每秒拉一次或本地算，以服务端为准 */
app.get('/api/tasks/:id/bill', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  const sec = t.liveStartedAt ? Math.floor((now() - t.liveStartedAt) / 1000) : 0;
  res.json({
    taskId: t.id,
    running: t.status === 'live',
    seconds: sec,
    remainingSeconds: Math.max(0, t.minutes * 60 - sec),
    warnExtension: t.status === 'live' && sec >= t.minutes * 60 - 60, // 剩 1 分钟
    live: computeBill(sec, t.unitPrice, t.minutes),
    saved: t.bill
  });
});

/* 结束连线并结算
 * by: buyer | taker | system
 * reason: done（正常完成）| unsatisfied（买家认为不达标）| timeout（到点自动断）| conflict（冲突）
 */
app.post('/api/tasks/:id/end', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  const { by = 'buyer', reason = 'done', note = '' } = req.body || {};
  const sec = t.liveStartedAt ? Math.floor((now() - t.liveStartedAt) / 1000) : 0;
  const bill = computeBill(sec, t.unitPrice, t.minutes);
  bill.by = by;
  bill.reason = reason;
  bill.settledAt = now();

  if (reason === 'unsatisfied' || reason === 'conflict') {
    // 计入争议：钱先挂起，人工看视频裁决
    bill.settled = false;
    bill.held = true;
    t.dispute = { status: 'pending', by, reason, note, at: now() };
    t.status = 'disputed';
  } else {
    bill.settled = true;
    bill.held = false;
    t.status = t.videoIds.length ? 'delivered' : 'closed';
  }
  t.bill = bill;
  t.liveEndedAt = now();
  save();
  res.json({ task: t, bill });
});

/* 旧接口保留：等价于 end(reason:'done') */
app.post('/api/tasks/:id/close', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  const sec = t.liveStartedAt ? Math.floor((now() - t.liveStartedAt) / 1000) : 0;
  const bill = computeBill(sec, t.unitPrice, t.minutes);
  bill.by = 'buyer'; bill.reason = 'done'; bill.settled = true; bill.settledAt = now();
  t.bill = bill; t.liveEndedAt = now(); t.status = 'closed';
  save();
  res.json({ task: t, bill });
});

/* ---------------- 评分 / 举报 ---------------- */
app.post('/api/ratings', (req, res) => {
  const { taskId, from, to, stars, tags = [], comment = '' } = req.body || {};
  const t = db.tasks.find(x => x.id === taskId);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  if (!from || !to) return res.status(400).json({ error: '评分双方必填' });
  const s = Number(stars);
  if (!(s >= 1 && s <= 5)) return res.status(400).json({ error: '星级 1-5' });
  if (db.ratings.some(r => r.taskId === taskId && r.from === from))
    return res.status(409).json({ error: '本单已评过' });
  const r = { id: uid('rate'), taskId, from, to, stars: s, tags: tags.slice(0, 5), comment: comment.slice(0, 200), createdAt: now() };
  db.ratings.push(r);
  save();
  res.json({ rating: r, target: scoreOf(to) });
});

app.post('/api/reports', (req, res) => {
  const { taskId, by, against, reason = 'other', note = '' } = req.body || {};
  if (!against) return res.status(400).json({ error: '被举报人必填' });
  const rep = { id: uid('rep'), taskId: taskId || null, by: by || '', against, reason, note: note.slice(0, 300), status: 'pending', createdAt: now() };
  db.reports.push(rep);
  db.users[against] = db.users[against] || { name: against, banned: false, banUntil: null, warns: 0 };
  const u = db.users[against];
  if (reason === 'conflict' || reason === 'abuse') {
    u.warns = (u.warns || 0) + 1;
    if (u.warns >= 2) { u.banned = true; u.banUntil = null; }  // 二次冲突 → 封禁
    else { u.banUntil = now() + 7 * 86400000; u.banned = true; } // 首次 → 降权 7 天
  }
  save();
  res.json({ report: rep, target: scoreOf(against), rule: u.warns >= 2 ? '二次违规，已封禁' : '首次违规，限制接单 7 天' });
});

app.post('/api/reports/:id/resolve', (req, res) => {
  const rep = db.reports.find(r => r.id === req.params.id);
  if (!rep) return res.status(404).json({ error: '举报不存在' });
  rep.status = (req.body && req.body.result) || 'resolved';
  rep.resolvedAt = now();
  save();
  res.json(rep);
});


/* ---------------- 视频：上传 / 播放 / 收藏 ---------------- */
app.post('/api/videos', (req, res) => {
  const taskId = req.query.taskId || req.headers['x-task-id'];
  const t = db.tasks.find(x => x.id === taskId);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: '空文件' });

  const id = uid('vid');
  const file = path.join(UPLOADS, `${id}.webm`);
  fs.writeFileSync(file, req.body);

  const v = {
    id, taskId,
    uploader: req.query.uploader || req.headers['x-uploader'] || t.taker || '接单人',
    mime: req.headers['content-type'] || 'video/webm',
    size: req.body.length,
    createdAt: now(),
    retentionExpiresAt: now() + RETENTION_HOURS * 3600 * 1000,
    favorited: false,
    favoritedAt: null,
    deleted: false,
    watermarkId: 'FX' + crypto.randomBytes(3).toString('hex').toUpperCase()
  };
  db.videos.push(v);
  t.videoIds.push(id);
  if (t.status !== 'disputed') {
    t.status = 'delivered';
  }
  t.deliveredAt = now();
  save();
  res.json(v);
});

app.get('/api/videos', (req, res) => {
  const { taskId } = req.query;
  const list = db.videos.filter(v => !taskId || v.taskId === taskId);
  res.json(list.map(publicVideo));
});

const publicVideo = (v) => ({
  ...v,
  remainingHours: Math.max(0, Math.round((v.retentionExpiresAt - now()) / 3600000)),
  playable: !v.deleted && v.retentionExpiresAt > now()
});

app.get('/api/videos/:id/stream', (req, res) => {
  const v = db.videos.find(x => x.id === req.params.id);
  if (!v) return res.status(404).end();
  if (v.deleted || v.retentionExpiresAt <= now()) return res.status(410).json({ error: '视频已到期删除' });
  const file = path.join(UPLOADS, `${v.id}.webm`);
  if (!fs.existsSync(file)) return res.status(404).end();
  res.setHeader('Content-Type', v.mime || 'video/webm');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', 'inline'); // 不给下载
  fs.createReadStream(file).pipe(res);
});

app.post('/api/videos/:id/favorite', (req, res) => {
  const v = db.videos.find(x => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: '视频不存在' });
  if (v.deleted) return res.status(410).json({ error: '视频已删除' });
  v.favorited = true;
  v.favoritedAt = now();
  v.retentionExpiresAt = Math.max(v.retentionExpiresAt, now() + FAVORITE_DAYS * 86400 * 1000);
  save();
  res.json(publicVideo(v));
});

/* 到期清理：删文件、保留记录（审计用） */
setInterval(() => {
  let changed = false;
  for (const v of db.videos) {
    if (v.deleted) continue;
    if (v.retentionExpiresAt <= now()) {
      const f = path.join(UPLOADS, `${v.id}.webm`);
      try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch (e) { /* ignore */ }
      v.deleted = true;
      v.deletedAt = now();
      changed = true;
    }
  }
  if (changed) save();
}, 60 * 1000);

/* ---------------- WebRTC 信令 ---------------- */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const rooms = new Map(); // taskId -> Set(ws)

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://x');
  const room = url.searchParams.get('room');
  const role = url.searchParams.get('role') || 'peer';
  if (!room) return ws.close();
  ws.room = room; ws.role = role;
  if (!rooms.has(room)) rooms.set(room, new Set());
  rooms.get(room).add(ws);
  ws.send(JSON.stringify({ type: 'peers', roles: [...rooms.get(room)].map(x => x.role).filter(r => r !== role) }));
  broadcast(room, { type: 'peer-joined', role, peers: [...rooms.get(room)].map(x => x.role) }, ws);

  ws.on('message', (buf) => {
    let msg; try { msg = JSON.parse(buf.toString()); } catch { return; }
    msg.from = role;
    broadcast(room, msg, ws);
  });
  ws.on('close', () => {
    const set = rooms.get(room);
    if (set) { set.delete(ws); if (!set.size) rooms.delete(room); }
    broadcast(room, { type: 'peer-left', role }, ws);
  });
});

function broadcast(room, msg, except) {
  const set = rooms.get(room);
  if (!set) return;
  const data = JSON.stringify(msg);
  for (const c of set) if (c !== except && c.readyState === 1) c.send(data);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  发现 Demo 已启动`);
  console.log(`  本机:   http://127.0.0.1:${PORT}`);
  console.log(`  手机:   http://<你的局域网IP>:${PORT}  （需同一 Wi-Fi）`);
  console.log(`  买家端 /buyer.html   接单端 /taker.html\n`);
});
