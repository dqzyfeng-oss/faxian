# 发现 · 实时视频任务平台（Demo）

> **在线演示（永久地址）**：https://faxian-uddk.onrender.com
> Render 免费实例空闲 15 分钟后休眠，首次打开约需 30–50 秒唤醒，属正常现象。

找人替你"看一眼"。买家发任务，接单人到现场和买家**实时视频连线**；过程录制、保留 **72 小时**、客户端**不可下载**，买家可**收藏**（延长至 180 天）。

本仓库是 **Demo 版**：先把最贵的那条链跑通，再谈资质与上线。

```
发单 → 接单 → 实时连线（WebRTC）→ 录制上传 → 回放 + 水印 → 收藏延长
```

## 快速开始

```bash
npm install
npm start
# 本机：   http://127.0.0.1:3000
# 手机：   http://<电脑局域网IP>:3000   （同一 Wi-Fi）
```

演示步骤：

1. 两台设备打开首页，一台选「我是买家」、一台选「我是接单人」（昵称填不同名字）。
2. 买家发一个任务；接单人在大厅「接单」。
3. 两边分别点「进入连线」；接单人点「开始录制」，结束前点「停止并上传」。
4. 买家端出现「查看回放」：带水印、显示剩余保留小时数，可点「收藏」延长到 180 天。

> 手机浏览器用摄像头需要 `https` 或 `localhost`。局域网 `http://IP:3000` 在 iOS Safari 上拿不到摄像头。

### 手机 / 外部测试（公网 https）

双击桌面的 **发现Demo-公网.command**，它会启动服务并开一条临时 https 隧道，打印形如
`https://xxxxx.app.lhr.life` 的地址 —— 手机直接打开就能用摄像头，发给别人也能测。

手动等价命令：

```bash
ssh -R 80:localhost:3000 nokey@localhost.run      # 免费、免注册，链接每次重启都变
# 备选：cloudflared tunnel --url http://127.0.0.1:3000   （可能被限流 429）
```

注意：免费线路有约 1 秒延迟，链接随进程关闭失效；仅用于演示，不要用于真实交易。

### 固定地址部署（Render，免费）

仓库里已有 `render.yaml`，Dashboard 创建服务时会自动识别：

1. <https://dashboard.render.com> → **Sign in with GitHub**
2. **New → Web Service** → 选 `faxian` 仓库
3. Runtime 选 **Node**，Build `npm install`，Start `npm start`，Plan **Free**，Region **Singapore**
4. Create Web Service，等 2–3 分钟，得到固定地址 `https://faxian-xxxx.onrender.com`

免费实例 15 分钟无访问会休眠，首次打开需等 30 秒左右；数据写在临时磁盘，重启会清空（演示够用）。

## 目录

```
server.js            任务、视频、留存、WebRTC 信令（单文件）
public/index.html    角色选择 + 演示说明
public/buyer.html    买家端：发单 / 我的任务 / 连线 / 回放 / 收藏
public/taker.html    接单端：大厅 / 接单 / 连线 / 录制上传
public/call.js       WebRTC + MediaRecorder（两侧共用）
docs/01-产品与页面.md  9 页清单、状态机、字段
docs/02-数据模型.sql   正式版表结构（Demo 用 JSON 存）
docs/03-合规红线.md    主体、类目、二清、UGC、留存
```

## 这个 Demo 故意没做的事

| 没做 | 为什么 |
|---|---|
| 实名 / 活体 | 要资质与成本，演示用不上 |
| 支付 / 分账 | 需要企业主体 + 商户号；先跑流程 |
| 内容安全审核 | 正式版必须接 `mediaCheckAsync`，演示数据自己可控 |
| 账号体系 | 只用昵称区分两端，方便演示 |

## 上线前必须补齐（按顺序）

1. **主体**：企业或个体工商户（个人主体不能开通分账）
2. **认证**：企业 300 元/年，个体户约 30 元/次
3. **备案**：ICP 备案（管局审）
4. **类目**：工具-视频客服（`wx.join1v1Chat`）+ 工具-效率
5. **支付**：微信支付分账，接单人为 `PERSONAL_OPENID` 接收方，平台不碰本金
6. **UGC**：视频全量过 `mediaCheckAsync` 后才可见

详见 `docs/03-合规红线.md`。

## 路线

- [x] S0 双端 H5 Demo（本仓库）
- [ ] S1 执照 + 小程序主体 + 备案 + 类目（并行）
- [ ] S2 小程序 9 页 + `join1v1Chat`（测试号开发，先不收款）
- [ ] S3 分账、冻结、退款、内容安全全量

## 免责

Demo 里的"任务""昵称""金额"均为本地模拟数据，不构成真实交易；未经合规接入不得用于对外收费。
