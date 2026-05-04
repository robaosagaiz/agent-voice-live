const connectBtn = document.getElementById('connectBtn');
const disconnectBtn = document.getElementById('disconnectBtn');
const talkBtn = document.getElementById('talkBtn');
const statusText = document.getElementById('statusText');
const latencyText = document.getElementById('latencyText');
const partialText = document.getElementById('partialText');
const finalTexts = document.getElementById('finalTexts');

let ws = null;
let mediaStream = null;
let audioCtx = null;
let processor = null;
let sourceNode = null;
let isCapturing = false;
let playheadTime = 0;

function setStatus(text) {
  statusText.textContent = text;
}

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws/live`;
}

function toBase64FromInt16(int16Array) {
  const bytes = new Uint8Array(int16Array.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function downsample(float32Array, inputRate, outputRate) {
  if (outputRate >= inputRate) return float32Array;
  const ratio = inputRate / outputRate;
  const outLength = Math.round(float32Array.length / ratio);
  const out = new Float32Array(outLength);
  let inOffset = 0;
  for (let i = 0; i < outLength; i++) {
    const next = Math.round((i + 1) * ratio);
    let sum = 0;
    let count = 0;
    for (let j = inOffset; j < next && j < float32Array.length; j++) {
      sum += float32Array[j];
      count++;
    }
    out[i] = count > 0 ? sum / count : 0;
    inOffset = next;
  }
  return out;
}

function floatTo16BitPCM(float32Array) {
  const out = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function decodeBase64ToInt16(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

function parseRate(mimeType = '') {
  const m = mimeType.match(/rate=(\d+)/i);
  return m ? Number(m[1]) : 24000;
}

function enqueuePcm(base64, mimeType) {
  if (!audioCtx) audioCtx = new AudioContext();
  const int16 = decodeBase64ToInt16(base64);
  const sampleRate = parseRate(mimeType);
  const buffer = audioCtx.createBuffer(1, int16.length, sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < int16.length; i++) channel[i] = int16[i] / 32768;

  const source = audioCtx.createBufferSource();
  source.buffer = buffer;
  source.connect(audioCtx.destination);

  const now = audioCtx.currentTime;
  if (playheadTime < now) playheadTime = now + 0.02;
  source.start(playheadTime);
  playheadTime += buffer.duration;
}

async function startCapture() {
  if (!ws || ws.readyState !== WebSocket.OPEN || isCapturing) return;
  isCapturing = true;
  setStatus('ouvindo...');

  mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  if (!audioCtx) audioCtx = new AudioContext();

  sourceNode = audioCtx.createMediaStreamSource(mediaStream);
  processor = audioCtx.createScriptProcessor(2048, 1, 1);

  processor.onaudioprocess = (event) => {
    if (!isCapturing || !ws || ws.readyState !== WebSocket.OPEN) return;
    const input = event.inputBuffer.getChannelData(0);
    const down = downsample(input, audioCtx.sampleRate, 16000);
    const pcm16 = floatTo16BitPCM(down);
    ws.send(
      JSON.stringify({
        type: 'client.audio',
        payload: { audio: toBase64FromInt16(pcm16) },
      }),
    );
  };

  sourceNode.connect(processor);
  processor.connect(audioCtx.destination);
}

function stopCapture() {
  if (!isCapturing) return;
  isCapturing = false;
  setStatus('pensando...');

  ws?.send(JSON.stringify({ type: 'client.stop' }));

  processor?.disconnect();
  sourceNode?.disconnect();
  processor = null;
  sourceNode = null;

  if (mediaStream) {
    for (const t of mediaStream.getTracks()) t.stop();
    mediaStream = null;
  }
}

function connect() {
  if (ws && ws.readyState === WebSocket.OPEN) return;
  ws = new WebSocket(wsUrl());

  setStatus('conectando...');

  ws.onopen = () => {
    connectBtn.disabled = true;
    disconnectBtn.disabled = false;
    talkBtn.disabled = false;
    setStatus('socket conectado, iniciando sessão...');
    ws.send(JSON.stringify({ type: 'client.start' }));
  };

  ws.onmessage = (msg) => {
    const event = JSON.parse(msg.data);
    if (event.type === 'server.ready') {
      setStatus('pronto');
      return;
    }
    if (event.type === 'server.partial_text') {
      partialText.textContent = event.payload?.text ?? '';
      return;
    }
    if (event.type === 'server.final_text') {
      partialText.textContent = '';
      const p = document.createElement('p');
      p.textContent = event.payload?.text ?? '';
      finalTexts.prepend(p);
      setStatus('pronto');
      return;
    }
    if (event.type === 'server.audio') {
      setStatus('falando...');
      enqueuePcm(event.payload?.audio, event.payload?.mimeType);
      return;
    }
    if (event.type === 'server.metrics') {
      latencyText.textContent = `${event.payload?.firstByteMs ?? '-'} ms`;
      return;
    }
    if (event.type === 'server.error') {
      setStatus('erro');
      alert(event.payload?.message ?? 'Erro');
    }
  };

  ws.onclose = () => {
    connectBtn.disabled = false;
    disconnectBtn.disabled = true;
    talkBtn.disabled = true;
    stopCapture();
    setStatus('desconectado');
  };

  ws.onerror = () => setStatus('erro de conexão');
}

function disconnect() {
  stopCapture();
  ws?.close();
  ws = null;
}

connectBtn.addEventListener('click', connect);
disconnectBtn.addEventListener('click', disconnect);

const startEvents = ['mousedown', 'touchstart'];
const stopEvents = ['mouseup', 'mouseleave', 'touchend', 'touchcancel'];

for (const ev of startEvents) {
  talkBtn.addEventListener(ev, async (e) => {
    e.preventDefault();
    await startCapture();
  });
}
for (const ev of stopEvents) {
  talkBtn.addEventListener(ev, (e) => {
    e.preventDefault();
    stopCapture();
  });
}
