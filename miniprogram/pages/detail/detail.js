const api = require('../../utils/api');
const app = getApp();

const STATUS = {
  published: '待接单', claimed: '已接单', live: '连线中',
  delivered: '已交付', closed: '已结束', disputed: '争议中'
};

Page({
  data: {
    id: '', task: null, videos: [], score: null,
    liveSec: 0, liveAmount: 0, warn: false, rated: false
  },

  onLoad(q) {
    this.setData({ id: q.id });
    this.load();
  },

  onUnload() { this.stopTimer(); },
  onHide() { this.stopTimer(); },

  load() {
    api.get(this.data.id)
      .then((t) => {
        this.setData({
          task: Object.assign({}, t, {
            statusText: STATUS[t.status] || t.status,
            timeText: new Date(t.createdAt).toLocaleString('zh-CN', { hour12: false })
          })
        });
        if (t.status === 'live' && t.liveStartedAt) this.startTimer();
        return api.videos(t.id).then(v => this.setData({ videos: v }));
      })
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
  },

  /* ---------- 计时 / 计费 ---------- */
  startTimer() {
    this.stopTimer();
    this.tick();
    this._timer = setInterval(() => this.tick(), 1000);
  },
  stopTimer() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  },
  tick() {
    const t = this.data.task;
    if (!t || !t.liveStartedAt) return;
    const sec = Math.floor((Date.now() - t.liveStartedAt) / 1000);
    const left = t.minutes * 60 - sec;
    this.setData({
      liveSec: sec,
      clockText: `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`,
      warn: left <= 60 && left > 0,
      leftText: left > 0
        ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
        : '已到时长',
      liveAmount: this.estimate(sec, t.unitPrice, t.minutes)
    });
    if (left <= 0) { this.stopTimer(); this.endLive('timeout', true); }
  },
  /* 与 lib/billing.js 同口径的本地估算（仅展示，结算以服务端为准） */
  estimate(sec, unit, prepaid) {
    if (sec <= 10) return 0;
    let m = Math.floor(sec / 60) + ((sec % 60) > 30 ? 1 : 0);
    if (m < 1) m = 1;
    return +(Math.min(m, prepaid) * unit).toFixed(2);
  },

  /* ---------- 状态流转 ---------- */
  claim() {
    const t = this.data.task;
    wx.showModal({
      title: '确认接单',
      content: `「${t.title}」¥${t.unitPrice}/分钟 × ${t.minutes} 分钟 = ¥${t.prepaidAmount || t.price}`,
      success: (r) => {
        if (!r.confirm) return;
        api.claim(t.id, app.globalData.me.nick)
          .then(() => { wx.showToast({ title: '接单成功' }); this.load(); })
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
      }
    });
  },

  startLive() {
    api.live(this.data.task.id)
      .then((t) => {
        this.setData({
          task: Object.assign({}, this.data.task, {
            status: 'live', statusText: '连线中', liveStartedAt: t.liveStartedAt
          })
        });
        this.startTimer();
        wx.showModal({
          title: '实时连线',
          content: '小程序内一对一连线需「工具-视频客服」类目与 wx.join1v1Chat（测试号不可用）。当前可先用浏览器 H5 连线页演示，计时与计费规则一致。',
          showCancel: false
        });
      })
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
  },

  /* 到点前续费：加一个预置时长 */
  extend() {
    const t = this.data.task;
    wx.showActionSheet({
      itemList: ['+5 分钟', '+10 分钟', '+15 分钟'],
      success: (r) => {
        const add = [5, 10, 15][r.tapIndex];
        api.extend(t.id, add)
          .then((res) => {
            this.setData({
              task: Object.assign({}, this.data.task, {
                minutes: res.task.minutes, prepaidAmount: res.prepaidAmount, price: res.prepaidAmount
              })
            });
            wx.showToast({ title: `已续 ${add} 分钟，预付 ¥${res.prepaidAmount}` });
          })
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
      }
    });
  },

  /* 买家主动结束：正常结束 / 服务不达标 */
  askEnd() {
    wx.showActionSheet({
      itemList: ['正常结束（按实际时长计费）', '接单人未达标（费用挂起待裁决）'],
      success: (r) => {
        if (r.tapIndex === 0) this.endLive('done');
        else this.endLive('unsatisfied');
      }
    });
  },

  endLive(reason = 'done', silent = false) {
    const t = this.data.task;
    const sec = t.liveStartedAt ? Math.floor((Date.now() - t.liveStartedAt) / 1000) : 0;
    const amt = this.estimate(sec, t.unitPrice, t.minutes);
    const refund = +((t.prepaidAmount || 0) - amt).toFixed(2);

    const doEnd = () => api.end(t.id, { by: 'buyer', reason })
      .then((res) => {
        this.stopTimer();
        const b = res.bill;
        wx.showModal({
          title: reason === 'unsatisfied' ? '已挂起待裁决' : reason === 'timeout' ? '已到时自动断开' : '结算完成',
          content: `用时 ${Math.floor(b.seconds / 60)} 分 ${b.seconds % 60} 秒\n计费 ${b.billableMinutes} 分钟 · ¥${b.amount}\n退回 ¥${b.refund}${b.held ? '\n费用暂不结算给接单人' : ''}`,
          showCancel: false
        });
        this.setData({ task: Object.assign({}, this.data.task, { status: res.task.status, statusText: STATUS[res.task.status] }) });
      })
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }));

    if (silent) return doEnd();
    wx.showModal({
      title: '结束连线',
      content: `已用 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒，预计计费 ¥${amt}，退回 ¥${refund}。确认结束？`,
      success: (r) => { if (r.confirm) doEnd(); }
    });
  },

  /* ---------- 评分 / 举报 ---------- */
  rate() {
    const t = this.data.task;
    if (this.data.rated) return wx.showToast({ title: '本单已评过', icon: 'none' });
    wx.showActionSheet({
      itemList: ['5 分 · 很满意', '4 分 · 满意', '3 分 · 一般', '2 分 · 不满意', '1 分 · 很差'],
      success: (r) => {
        const stars = 5 - r.tapIndex;
        api.rate({ taskId: t.id, from: t.buyer, to: t.taker, stars })
          .then((res) => {
            this.setData({ rated: true, score: res.target });
            wx.showToast({ title: `已评 ${stars} 分，对方均分 ${res.target.avg}` });
          })
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
      }
    });
  },

  reportConflict() {
    const t = this.data.task;
    wx.showModal({
      title: '举报冲突 / 辱骂',
      content: '提交后平台调取本次录像核实。首次违规限制接单 7 天，二次违规封号。恶意举报同样会追责。',
      success: (r) => {
        if (!r.confirm) return;
        api.report({ taskId: t.id, by: t.buyer, against: t.taker, reason: 'conflict', note: '连线中冲突' })
          .then((res) => wx.showModal({ title: '已提交', content: res.rule, showCancel: false }))
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
      }
    });
  },

  openVideo() {
    wx.navigateTo({ url: '/pages/video/video?id=' + this.data.id });
  }
});
