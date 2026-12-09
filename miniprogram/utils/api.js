const BASE = getApp().globalData.apiBase;

function req(path, { method = 'GET', data, header } = {}) {
  const g = getApp().globalData || {};
  return new Promise((resolve, reject) => {
    wx.request({
      url: BASE + path,
      method,
      data: data && g.openid ? Object.assign({ openid: g.openid }, data) : data,
      header: Object.assign(
        { 'Content-Type': 'application/json' },
        g.openid ? { 'X-Openid': g.openid } : {},
        header || {}
      ),
      timeout: 60000,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(res.data);
        else reject(new Error((res.data && res.data.error) || 'HTTP ' + res.statusCode));
      },
      fail: (e) => reject(new Error(e.errMsg || '网络错误'))
    });
  });
}

function qs(o) {
  return Object.keys(o || {})
    .filter(k => o[k] !== '' && o[k] != null)
    .map(k => `${k}=${encodeURIComponent(o[k])}`)
    .join('&');
}

module.exports = {
  BASE,
  hall: (p) => req('/api/tasks?' + qs(Object.assign({ scope: 'hall', limit: 20, offset: 0 }, p || {}))),
  all: () => req('/api/tasks?limit=50'),
  get: (id) => req('/api/tasks/' + id),
  create: (task) => req('/api/tasks', { method: 'POST', data: task }),
  claim: (id, taker) => req(`/api/tasks/${id}/claim`, { method: 'POST', data: { taker } }),
  live: (id) => req(`/api/tasks/${id}/live`, { method: 'POST', data: {} }),
  bill: (id) => req(`/api/tasks/${id}/bill`),
  end: (id, payload) => req(`/api/tasks/${id}/end`, { method: 'POST', data: payload }),
  extend: (id, minutes) => req(`/api/tasks/${id}/extend`, { method: 'POST', data: { minutes } }),
  close: (id) => req(`/api/tasks/${id}/close`, { method: 'POST', data: {} }),
  videos: (taskId) => req('/api/videos?taskId=' + taskId),
  favorite: (videoId) => req(`/api/videos/${videoId}/favorite`, { method: 'POST', data: {} }),
  rate: (payload) => req('/api/ratings', { method: 'POST', data: payload }),
  report: (payload) => req('/api/reports', { method: 'POST', data: payload }),
  score: (name) => req('/api/users/' + encodeURIComponent(name)),
  login: (code, nick) => req('/api/login', { method: 'POST', data: { code, nick } }),

  /* 视频直传：读成 ArrayBuffer 后以 raw body POST，服务端 express.raw 直接落盘 */
  uploadVideo(taskId, filePath, uploader) {
    return new Promise((resolve, reject) => {
      wx.getFileSystemManager().readFile({
        filePath,
        success: (f) => {
          wx.request({
            url: `${BASE}/api/videos?taskId=${encodeURIComponent(taskId)}&uploader=${encodeURIComponent(uploader || '')}`,
            method: 'POST',
            data: f.data,
            header: { 'Content-Type': 'video/mp4', 'X-Task-Id': taskId },
            timeout: 120000,
            success: (res) => {
              if (res.statusCode >= 200 && res.statusCode < 300) resolve(res.data);
              else reject(new Error((res.data && res.data.error) || 'HTTP ' + res.statusCode));
            },
            fail: (e) => reject(new Error(e.errMsg || '上传失败'))
          });
        },
        fail: (e) => reject(new Error('读取文件失败：' + e.errMsg))
      });
    });
  }
};
