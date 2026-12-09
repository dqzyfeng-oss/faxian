// 全局配置：后端地址（正式版改成自有备案域名）
const API_BASE = 'https://faxian-uddk.onrender.com';

App({
  globalData: {
    apiBase: API_BASE,
    me: { nick: '演示用户', role: 'both' },
    openid: '',
    token: ''
  },

  onLaunch() {
    this.login();
  },

  /* wx.login → 服务端换 openid（测试号/未配置时服务端返回 dev 身份，不阻断调试） */
  login() {
    return new Promise((resolve) => {
      wx.login({
        success: (r) => {
          if (!r.code) return resolve(null);
          wx.request({
            url: API_BASE + '/api/login',
            method: 'POST',
            header: { 'Content-Type': 'application/json' },
            data: { code: r.code, nick: this.globalData.me.nick },
            success: (res) => {
              const d = res.data || {};
              if (d.openid) {
                this.globalData.openid = d.openid;
                this.globalData.token = d.token || d.openid;
                if (d.dev) console.warn('[login] 开发态身份', d.note || '');
              }
              resolve(d);
            },
            fail: () => resolve(null)
          });
        },
        fail: () => resolve(null)
      });
    });
  }
});
