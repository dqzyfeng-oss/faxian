const api = require('../../utils/api');

const STATUS = {
  published: '待接单',
  claimed: '已接单',
  live: '连线中',
  delivered: '已交付',
  closed: '已结束'
};

Page({
  data: { list: [], loading: true, err: '' },

  onShow() { this.load(); },

  load() {
    this.setData({ loading: true, err: '' });
    api.hall()
      .then((list) => {
        this.setData({
          list: list.map(t => Object.assign({}, t, {
            statusText: STATUS[t.status] || t.status,
            timeText: new Date(t.createdAt).toLocaleString('zh-CN', { hour12: false })
          })),
          loading: false
        });
      })
      .catch((e) => this.setData({ loading: false, err: e.message }));
  },

  open(e) {
    wx.navigateTo({ url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id });
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/publish/publish' });
  }
});
