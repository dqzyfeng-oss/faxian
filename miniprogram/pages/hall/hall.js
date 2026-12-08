const api = require('../../utils/api');

const STATUS = {
  published: '待接单',
  claimed: '已接单',
  live: '连线中',
  delivered: '已交付',
  closed: '已结束',
  disputed: '争议中'
};

const PRICE_OPTS = ['不限', '1 元/分钟', '2 元/分钟', '3 元/分钟', '5 元/分钟'];
const PRICE_VALS = ['', 1, 2, 3, 5];
const MIN_OPTS = ['不限', '10 分钟以上', '20 分钟以上', '30 分钟以上'];
const MIN_VALS = ['', 10, 20, 30];

Page({
  data: {
    list: [], loading: true, err: '', total: 0, hasMore: false,
    city: '',
    priceIdx: 0, priceOpts: PRICE_OPTS,
    minIdx: 0, minOpts: MIN_OPTS
  },

  onShow() { this.load(true); },

  onPullDownRefresh() {
    this.load(true).then(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (this.data.hasMore && !this.data.loading) this.load(false);
  },

  load(reset) {
    const offset = reset ? 0 : this.data.list.length;
    this.setData({ loading: true, err: '' });
    return api.hall({
      offset,
      city: (this.data.city || '').trim(),
      maxPrice: PRICE_VALS[this.data.priceIdx],
      minMinutes: MIN_VALS[this.data.minIdx],
      sort: 'new'
    })
      .then((items) => {
        const deco = items.map(t => Object.assign({}, t, {
          statusText: STATUS[t.status] || t.status
        }));
        const list = reset ? deco : this.data.list.concat(deco);
        this.setData({
          list,
          loading: false,
          hasMore: items.length >= 20,
          total: list.length
        });
      })
      .catch((e) => this.setData({ loading: false, err: e.message }));
  },

  onCity(e) { this.setData({ city: e.detail.value }); },
  onCityConfirm() { this.load(true); },
  onPrice(e) { this.setData({ priceIdx: Number(e.detail.value) }); this.load(true); },
  onMin(e) { this.setData({ minIdx: Number(e.detail.value) }); this.load(true); },
  clearFilters() {
    this.setData({ city: '', priceIdx: 0, minIdx: 0 });
    this.load(true);
  },

  open(e) {
    wx.navigateTo({ url: '/pages/detail/detail?id=' + e.currentTarget.dataset.id });
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/publish/publish' });
  }
});
