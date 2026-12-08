const api = require('../../utils/api');
const app = getApp();

Page({
  data: {
    title: '', desc: '', city: '不限',
    unitPrice: '1',
    presets: [5, 10, 15, 20, 30, 45, 60],
    minutesIndex: 2,
    total: 15,
    recording: false, recorded: 0, voiceTip: ''
  },

  onInput(e) {
    const d = { [e.currentTarget.dataset.f]: e.detail.value };
    this.setData(d);
    this.recalc();
  },

  onMinutes(e) {
    this.setData({ minutesIndex: Number(e.detail.value) });
    this.recalc();
  },

  recalc() {
    const unit = Number(this.data.unitPrice) || 0;
    const mins = this.data.presets[this.data.minutesIndex];
    this.setData({ total: +(unit * mins).toFixed(2) });
  },

  /* 计费规则说明（与服务端 lib/billing.js 一致） */
  showRules() {
    wx.showModal({
      title: '计费规则',
      content: '1. 单价默认 1 元/分钟，时长按分钟选择\n2. 连线开始即计时\n3. 接通 10 秒内挂断，不计费\n4. 不足 1 分钟的部分：超过 30 秒按 1 分钟算，30 秒内不计\n5. 到预定时长前 1 分钟提醒，未续费自动断开，不会多扣\n6. 买家可随时结束；若认为接单人不达标，可结束并申请裁决，费用先挂起',
      showCancel: false
    });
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
    const { title, desc, city, unitPrice, presets, minutesIndex, total } = this.data;
    if (!title.trim()) return wx.showToast({ title: '请填标题', icon: 'none' });
    const unit = Number(unitPrice);
    if (!unit || unit <= 0) return wx.showToast({ title: '请填单价', icon: 'none' });
    const mins = presets[minutesIndex];

    // 金额二次确认（防语音识别错数字）
    wx.showModal({
      title: '确认报酬',
      content: `本次任务 ${mins} 分钟 × ¥${unit}/分钟 = ¥${total}\n接通 10 秒内挂断不计费，未用完的分钟数原路退回。`,
      success: (r) => {
        if (!r.confirm) return;
        api.create({
          title, desc, city,
          unitPrice: unit, minutes: mins,
          buyer: app.globalData.me.nick
        })
          .then(() => {
            wx.showToast({ title: '已发布' });
            setTimeout(() => wx.navigateBack(), 600);
          })
          .catch(e => wx.showToast({ title: e.message, icon: 'none' }));
      }
    });
  }
});
