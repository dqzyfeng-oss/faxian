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

let db = { tasks: [], videos: [], seq: 1 };
if (fs.existsSync(DB_FILE)) {
  try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) { console.error('state 读取失败，重建', e.message); }
}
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
  const { title, desc, price, city, template, buyer, minutes } = req.body || {};
  if (!title || !price) return res.status(400).json({ error: '标题和价格必填' });
  const task = {
    id: uid('task'),
    title, desc: desc || '', city: city || '不限',
    template: template || '现场查看',
    price: Number(price),
    minutes: Number(minutes) || 15,
    buyer: buyer || '买家演示账号',
    taker: null,
    status: 'published',            // published → claimed → live → delivered → closed
    createdAt: now(),
    claimedAt: null,
    liveStartedAt: null,
    deliveredAt: null,
    videoIds: []
  };
  db.tasks.push(task);
  save();
  res.json(task);
});

app.post('/api/tasks/:id/claim', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  if (t.status !== 'published') return res.status(409).json({ error: '任务已被接走' });
  t.status = 'claimed';
  t.taker = (req.body && req.body.taker) || '接单人演示账号';
  t.claimedAt = now();
  save();
  res.json(t);
});

app.post('/api/tasks/:id/live', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  t.status = 'live';
  t.liveStartedAt = now();
  save();
  res.json(t);
});

app.post('/api/tasks/:id/close', (req, res) => {
  const t = db.tasks.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '任务不存在' });
  t.status = 'closed';
  save();
  res.json(t);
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
  t.status = 'delivered';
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
