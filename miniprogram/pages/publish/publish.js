const api = require('../../utils/api');
const app = getApp();

Page({
  data: {
    title: '', desc: '', price: '', minutes: '15', city: '不限',
    recording: false, recorded: 0, voiceTip: ''
  },

  onInput(e) {
    this.setData({ [e.currentTarget.dataset.f]: e.detail.value });
  },

  /* ---------- 按住说话（骨架版：只录音，不转写） ----------
     正式版接「微信同声传译」插件：
       在 mp 后台 设置→第三方设置→插件管理 申请，app.json 声明 plugins，
       用 plugin.getRecordRecognitionManager()，start({lang:'zh_CN', duration:60000})，
       识别结果落在 onRecognize 回调里，直接回填 desc。
     测试号不支持插件，所以这里先录成文件、提示时长。
  ---------------------------------------------------- */
  voiceStart() {
    if (!this.recorder) {
      this.recorder = wx.getRecorderManager();
      this.recorder.onStop((res) => {
        const sec = Math.round(res.duration / 1000);
        this.setData({
          recording: false, recorded: sec,
          voiceTip: `已录 ${sec} 秒（接入同声传译插件后自动转文字）`
        });
      });
      this.recorder.onError((e) => {
        this.setData({ recording: false });
        wx.showToast({ title: '录音失败：' + e.errMsg, icon: 'none' });
      });
    }
    this.setData({ recording: true, voiceTip: '' });
    this.recorder.start({ duration: 60000, format: 'mp3', sampleRate: 16000, numberOfChannels: 1 });
  },

  voiceEnd() {
    if (this.data.recording && this.recorder) this.recorder.stop();
  },

  submit() {
    const { title, desc, price, minutes, city } = this.data;
    if (!title.trim()) return wx.showToast({ title: '请填标题', icon: 'none' });
    const p = Number(price);
    if (!p || p <= 0) return wx.showToast({ title: '请填报酬', icon: 'none' });

    // 金额二次确认（防语音识别错数字）
    wx.showModal({
      title: '确认报酬',
      content: `本次任务报酬 ¥${p}，确认无误？`,
      success: (r) => {
        if (!r.confirm) return;
        api.create({ title, desc, price: p, minutes: Number(minutes), city, buyer: app.globalData.me.nick })
          .then(() => {
            wx.showToast({ title: '已发布' });
            setTimeout(() => wx.navigateBack(), 600);
          })
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
      }
    });
  }
});
