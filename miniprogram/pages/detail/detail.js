const api = require('../../utils/api');
const app = getApp();

const STATUS = {
  published: '待接单', claimed: '已接单', live: '连线中',
  delivered: '已交付', closed: '已结束'
};

Page({
  data: { id: '', task: null, videos: [], busy: false },

  onLoad(q) {
    this.setData({ id: q.id });
    this.reload();
  },

  reload() {
    api.all().then((list) => {
      const task = list.find(t => t.id === this.data.id);
      if (!task) return wx.showToast({ title: '任务不存在', icon: 'none' });
      this.setData({
        task: Object.assign({}, task, {
          statusText: STATUS[task.status] || task.status,
          timeText: new Date(task.createdAt).toLocaleString('zh-CN', { hour12: false })
        })
      });
      return api.videos(task.id).then((v) => this.setData({ videos: v }));
    }).catch(e => wx.showToast({ title: e.message, icon: 'none' }));
  },

  claim() {
    const t = this.data.task;
    wx.showModal({
      title: '确认接单',
      content: `「${t.title}」报酬 ¥${t.price}，需在 ${t.minutes} 分钟内完成。`,
      success: (r) => {
        if (!r.confirm) return;
        api.claim(t.id, app.globalData.me.nick)
          .then(() => { wx.showToast({ title: '接单成功' }); this.reload(); })
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
      }
    });
  },

  goLive() {
    api.live(this.data.task.id)
      .then(() => {
        this.reload();
        wx.showModal({
          title: '实时连线',
          content: '小程序内一对一连线需要「工具-视频客服」类目与 wx.join1v1Chat（测试号不可用）。当前可先把浏览器里的 H5 连线页发给对方做演示。',
          showCancel: false
        });
      })
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
  },

  finish() {
    api.close(this.data.task.id)
      .then(() => { wx.showToast({ title: '已结束' }); this.reload(); })
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
  }
});
