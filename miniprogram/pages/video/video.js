const api = require('../../utils/api');
const app = getApp();

Page({
  data: { taskId: '', videos: [], uploading: false, progress: 0, role: 'taker' },

  onLoad(q) {
    this.setData({ taskId: q.id, role: q.role || 'taker' });
    this.reload();
  },

  reload() {
    api.videos(this.data.taskId)
      .then(list => this.setData({
        videos: list.map(v => Object.assign({}, v, {
          url: api.BASE + '/api/videos/' + v.id + '/stream',
          expireText: v.favorited
            ? '已收藏 · 保留至 ' + new Date(v.retentionExpiresAt).toLocaleDateString('zh-CN')
            : '剩余 ' + v.remainingHours + ' 小时'
        }))
      }))
      .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
  },

  /* 录制 / 选择 → 直传服务端 */
  record() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['video'],
      sourceType: ['camera', 'album'],
      maxDuration: 60,
      camera: 'back',
      success: (res) => {
        const f = res.tempFiles[0];
        wx.showLoading({ title: '上传中 0%' });
        this.setData({ uploading: true });
        api.uploadVideo(this.data.taskId, f.tempFilePath, app.globalData.me.nick)
          .then(() => {
            wx.hideLoading();
            wx.showToast({ title: '已上传' });
            this.setData({ uploading: false });
            this.reload();
          })
          .catch(e => {
            wx.hideLoading();
            this.setData({ uploading: false });
            wx.showToast({ title: e.message, icon: 'none' });
          });
      }
    });
  },

  favorite(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '收藏这段视频',
      content: '收藏后保留期从 72 小时延长到 180 天，仅你自己可看，仍不支持下载。',
      success: (r) => {
        if (!r.confirm) return;
        api.favorite(id)
          .then(() => { wx.showToast({ title: '已收藏' }); this.reload(); })
          .catch(err => wx.showToast({ title: err.message, icon: 'none' }));
      }
    });
  },

  /* 长按举报（UGC 必须有入口） */
  report(e) {
    const vid = e.currentTarget.dataset.id;
    wx.showActionSheet({
      itemList: ['内容不当', '涉及隐私', '疑似诈骗'],
      success: (r) => {
        const reasons = ['inappropriate', 'privacy', 'fraud'];
        api.report({
          taskId: this.data.taskId,
          by: app.globalData.me.nick,
          against: this.data.taskId,
          reason: reasons[r.tapIndex] || 'other',
          note: '视频 ' + vid
        }).then(() => wx.showToast({ title: '已提交，等待处理' }))
          .catch(err => wx.showToast({ title: err.message, icon: 'none' }));
      }
    });
  }
});
