const api = require('../../utils/api');
const app = getApp();

const STATUS = {
  published: '待接单', claimed: '已接单', live: '连线中',
  delivered: '已交付', closed: '已结束'
};

Page({
  data: { mine: [], taken: [], nick: '', score: null },

  onShow() {
    const nick = app.globalData.me.nick;
    this.setData({ nick });
    api.score(nick).then(s => this.setData({ score: s })).catch(() => {});
    api.all().then((list) => {
      const deco = (t) => Object.assign({}, t, { statusText: STATUS[t.status] || t.status });
      this.setData({
        mine: list.filter(t => t.buyer === nick).map(deco),
        taken: list.filter(t => t.taker === nick).map(deco)
      });
    }).catch(e => wx.showToast({ title: e.message, icon: 'none' }));
  },

  open(e) {
    wx.navigateTo({ url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id });
  }
});
