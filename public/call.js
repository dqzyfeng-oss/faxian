/* 实时连线：WebRTC + 信令 + 录制上传（接单端录制） */
function createCall({ taskId, role, mount, onUploaded }) {
  mount.innerHTML = `
    <div class="vid" id="vidBox">
      <video id="remoteVideo" autoplay playsinline></video>
      <video id="localVideo" autoplay playsinline muted
        style="position:absolute;right:10px;bottom:10px;width:26%;max-height:32%;border-radius:10px;border:1px solid rgba(255,255,255,.35);background:#111"></video>
    </div>
    <div class="row" style="margin-top:10px;align-items:center">
      <span class="pulse" id="liveDot"></span>
      <span id="callState" class="note">正在连接…</span>
      <span class="spacer"></span>
      <span id="recState" class="note"></span>
    </div>
    <div class="btn-row">
      <button class="ghost" id="btnMute">静音</button>
      <button class="ghost" id="btnCam">关摄像头</button>
      ${role === 'taker' ? '<button id="btnRec" class="danger">开始录制</button>' : ''}
      <button class="ghost" id="btnHang">挂断</button>
    </div>
    <p class="note" style="margin-top:8px">通话内容将录制并保留 72 小时；客户端不支持下载。</p>
    <p class="note" id="echoTip" style="margin-top:4px;color:#c98a00">听到回音？让对方戴耳机或把音量调小——多半是喇叭声被麦克风又收了一遍。</p>
  `;

  const localVideo = $('#localVideo', mount);
  const remoteVideo = $('#remoteVideo', mount);
  const stateEl = $('#callState', mount);
  const recEl = $('#recState', mount);

  let pc, ws, localStream, recorder, chunks = [], muted = false, camOff = false;
  const setState = (s) => (stateEl.textContent = s);

  async function start() {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, facingMode: 'environment' },
        // 显式开启回声消除/降噪/自动增益：iOS Safari 不传这些参数时经常不开 AEC，导致对方听到自己
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1
        }
      });
      localVideo.srcObject = localStream;
    } catch (e) {
      setState('无法打开摄像头/麦克风：' + e.message);
      return;
    }

    pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        // 免费公共 TURN：手机 4G/5G 对称为 NAT 时靠它兜底（演示用，正式版换自建/腾讯云 TURN）
        { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
        { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
        { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' }
      ],
      iceCandidatePoolSize: 4
    });
    localStream.getTracks().forEach(t => pc.addTrack(t, localStream));

    pc.ontrack = (ev) => { remoteVideo.srcObject = ev.streams[0]; };
    pc.onconnectionstatechange = () => {
      setState({ connected: '已连线', connecting: '连接中…', disconnected: '对方网络中断', failed: '连接失败，可重试', closed: '已挂断' }[pc.connectionState] || pc.connectionState);
    };
    pc.onicecandidate = (ev) => { if (ev.candidate) send({ type: 'ice', candidate: ev.candidate }); };

    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?room=${encodeURIComponent(taskId)}&role=${role}`);
    let offered = false;
    const tryOffer = async () => {
      if (role !== 'taker' || offered) return;
      offered = true;
      await offer();
    };
    ws.onopen = () => setState('已就绪，等待对方进入…');
    ws.onmessage = async (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === 'peers') {
        if (m.roles && m.roles.includes('buyer')) { setState('对方已在房间'); tryOffer(); }
      }
      if (m.type === 'peer-joined') {
        setState('对方已进入');
        if (role === 'taker') tryOffer(); else send({ type: 'ready' });
      }
      if (m.type === 'ready') { tryOffer(); }
      if (m.type === 'offer') {
        if (pc.currentRemoteDescription) return;      // 已建立，忽略重复 offer
        await pc.setRemoteDescription(m.sdp);
        const ans = await pc.createAnswer();
        await pc.setLocalDescription(ans);
        send({ type: 'answer', sdp: pc.localDescription });
      }
      if (m.type === 'answer') {
        if (pc.signalingState === 'have-local-offer') await pc.setRemoteDescription(m.sdp);
      }
      if (m.type === 'ice') { try { await pc.addIceCandidate(m.candidate); } catch (e) {} }
      if (m.type === 'bye') hangup(true);
    };
    ws.onclose = () => setState('信令已断开');
  }

  const send = (obj) => ws && ws.readyState === 1 && ws.send(JSON.stringify(obj));

  async function offer() {
    const o = await pc.createOffer();
    await pc.setLocalDescription(o);
    send({ type: 'offer', sdp: pc.localDescription });
  }

  function hangup(remote) {
    if (!remote) send({ type: 'bye' });
    if (recorder && recorder.state === 'recording') stopRecord();
    localStream && localStream.getTracks().forEach(t => t.stop());
    pc && pc.close();
    ws && ws.close();
    setState('已挂断');
  }

  /* 录制（接单端）：录本地流，挂断时上传 */
  function startRecord() {
    const types = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
    const mime = types.find(t => MediaRecorder.isTypeSupported(t));
    recorder = new MediaRecorder(localStream, mime ? { mimeType: mime } : undefined);
    chunks = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = async () => {
      const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
      recEl.textContent = '上传中…';
      try {
        const v = await api.upload(
          `/api/videos?taskId=${encodeURIComponent(taskId)}&uploader=${encodeURIComponent(whoami().name)}`,
          blob, { 'x-uploader': encodeURIComponent(whoami().name) });
        recEl.textContent = '已上传，保留 72 小时';
        toast('录制已上传');
        onUploaded && onUploaded(v);
      } catch (e) {
        recEl.textContent = '上传失败';
        toast('上传失败：' + e.message);
      }
    };
    recorder.start(1000);
    recEl.textContent = '● 录制中';
    $('#btnRec', mount).textContent = '停止并上传';
    $('#btnRec', mount).classList.add('ok');
  }

  function stopRecord() {
    if (recorder && recorder.state === 'recording') recorder.stop();
    $('#btnRec', mount).textContent = '开始录制';
    $('#btnRec', mount).classList.remove('ok');
  }

  /* 绑定按钮 */
  $('#btnMute', mount).onclick = () => {
    muted = !muted;
    localStream.getAudioTracks().forEach(t => (t.enabled = !muted));
    $('#btnMute', mount).textContent = muted ? '取消静音' : '静音';
  };
  $('#btnCam', mount).onclick = () => {
    camOff = !camOff;
    localStream.getVideoTracks().forEach(t => (t.enabled = !camOff));
    $('#btnCam', mount).textContent = camOff ? '开摄像头' : '关摄像头';
  };
  $('#btnHang', mount).onclick = () => hangup(false);
  if (role === 'taker') {
    $('#btnRec', mount).onclick = () => {
      if (!recorder || recorder.state !== 'recording') startRecord(); else stopRecord();
    };
  }

  return { start, hangup };
}
