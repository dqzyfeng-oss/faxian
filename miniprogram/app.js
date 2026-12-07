// 全局配置：后端地址（正式版改成自有备案域名）
const API_BASE = 'https://faxian-uddk.onrender.com';

App({
  globalData: {
    apiBase: API_BASE,
    // 骨架阶段用固定昵称，接微信登录后换成 openid
    me: { nick: '演示用户', role: 'both' }
  },
  onLaunch() {
    // 正式版：wx.login → code 换 openid，存到本地
  }
});
