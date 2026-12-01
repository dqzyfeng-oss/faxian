/* 通用工具：请求、提示、时间格式、水印 */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const api = {
  async get(url) { const r = await fetch(url); return r.json(); },
  async post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    return r.json();
  },
  async upload(url, blob, headers = {}) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': blob.type || 'video/webm', ...headers }, body: blob });
    return r.json();
  }
};

function toast(msg, ms = 2200) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('show');
  clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), ms);
}

const fmtTime = (ts) => new Date(ts).toLocaleString('zh-CN', { hour12: false });
const fmtMoney = (n) => '¥' + Number(n).toFixed(2);

const statusText = { published: '待接单', claimed: '已接单', live: '连线中', delivered: '已交付', closed: '已完成' };

function whoami() {
  return JSON.parse(localStorage.getItem('fx_user') || '{"name":"演示用户","role":"buyer"}');
}
function setWho(role, name) {
  localStorage.setItem('fx_user', JSON.stringify({ role, name: name || (role === 'buyer' ? '买家演示账号' : '接单人演示账号') }));
}

/** 视频水印：用户ID + 时间，缓慢游走（禁下载的实际防线） */
function attachWatermark(videoEl, label) {
  const box = videoEl.parentElement;
  let wm = box.querySelector('.wm');
  if (!wm) { wm = document.createElement('div'); wm.className = 'wm'; box.appendChild(wm); }
  const tick = () => {
    const t = new Date().toLocaleString('zh-CN', { hour12: false });
    wm.textContent = `${label} · ${t}`;
    const maxX = Math.max(0, box.clientWidth - wm.offsetWidth - 12);
    const maxY = Math.max(0, box.clientHeight - wm.offsetHeight - 12);
    wm.style.left = 8 + Math.random() * maxX + 'px';
    wm.style.top = 8 + Math.random() * maxY + 'px';
  };
  tick();
  const timer = setInterval(tick, 4000);
  return () => clearInterval(timer);
}
