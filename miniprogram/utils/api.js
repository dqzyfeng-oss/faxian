const BASE = getApp().globalData.apiBase;

function req(path, { method = 'GET', data, header } = {}) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: BASE + path,
      method,
      data,
      header: Object.assign({ 'Content-Type': 'application/json' }, header || {}),
      timeout: 60000,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(res.data);
        else reject(new Error((res.data && res.data.error) || 'HTTP ' + res.statusCode));
      },
      fail: (e) => reject(new Error(e.errMsg || '网络错误'))
    });
  });
}

module.exports = {
  BASE,
  hall: () => req('/api/tasks?scope=hall'),
  all: () => req('/api/tasks'),
  create: (task) => req('/api/tasks', { method: 'POST', data: task }),
  claim: (id, taker) => req(`/api/tasks/${id}/claim`, { method: 'POST', data: { taker } }),
  live: (id) => req(`/api/tasks/${id}/live`, { method: 'POST', data: {} }),
  close: (id) => req(`/api/tasks/${id}/close`, { method: 'POST', data: {} }),
  videos: (taskId) => req('/api/videos?taskId=' + taskId)
};
