// ---- Assistant Profiles ----
const ASSISTANTS = {
  lola: {
    id: 'lola',
    title: 'Lola Voice Live',
    shortLabel: 'Lola',
    assistantLabel: 'Lola',
    subtitle: 'OpenClaw, memória e rotinas da Lola',
  },
  hermes: {
    id: 'hermes',
    title: 'Hermes Voice Live',
    shortLabel: 'H!',
    assistantLabel: 'H!',
    subtitle: 'Hermes com ferramentas, código e raciocínio completo',
  },
};

// ---- DOM Elements ----
const homeView = document.getElementById('homeView');
const listView = document.getElementById('listView');
const chatView = document.getElementById('chatView');
const assistantCards = document.querySelectorAll('.assistant-card[data-assistant]');
const switchAssistantBtn = document.getElementById('switchAssistantBtn');
const assistantEyebrow = document.getElementById('assistantEyebrow');
const assistantSubtitle = document.getElementById('assistantSubtitle');
const listTitle = document.getElementById('listTitle');
const newConvBtn = document.getElementById('newConvBtn');
const convList = document.getElementById('convList');
const backBtn = document.getElementById('backBtn');
const chatAssistantLabel = document.getElementById('chatAssistantLabel');
const chatTitle = document.getElementById('chatTitle');
const connectBtn = document.getElementById('connectBtn');
const disconnectBtn = document.getElementById('disconnectBtn');
const talkBtn = document.getElementById('talkBtn');
const statusText = document.getElementById('statusText');
const latencyText = document.getElementById('latencyText');
const partialText = document.getElementById('partialText');
const finalTexts = document.getElementById('finalTexts');
const reconnectNotice = document.getElementById('reconnectNotice');
const contextInput = document.getElementById('contextInput');
const contextFiles = document.getElementById('contextFiles');
const contextFilesSummary = document.getElementById('contextFilesSummary');
const sendContextBtn = document.getElementById('sendContextBtn');

// ---- State ----
let currentAssistant = null;
let ws = null;
let mediaStream = null;
let audioCtx = null;
let processor = null;
let sourceNode = null;
let isCapturing = false;
let playheadTime = 0;
let currentConversationId = null;
let isSendingContext = false;
let reconnectTimer = null;
let reconnectAttempts = 0;
let shouldReconnect = false;

function assistantProfile() {
  return ASSISTANTS[currentAssistant] || ASSISTANTS.hermes;
}

function assistantQuery() {
  return `assistant=${encodeURIComponent(currentAssistant || 'hermes')}`;
}

// ---- Views ----
function showHomeView() {
  disconnect();
  homeView.style.display = 'flex';
  listView.style.display = 'none';
  chatView.style.display = 'none';
  currentConversationId = null;
}

function selectAssistant(assistantId) {
  currentAssistant = ASSISTANTS[assistantId] ? assistantId : 'hermes';
  document.body.dataset.assistant = currentAssistant;
  showListView();
}

function updateAssistantChrome() {
  const profile = assistantProfile();
  assistantEyebrow.textContent = 'Agent Voice Live';
  assistantSubtitle.textContent = profile.subtitle;
  listTitle.textContent = profile.title;
  chatAssistantLabel.textContent = profile.title;
}

function showListView() {
  disconnect();
  if (!currentAssistant) {
    showHomeView();
    return;
  }
  updateAssistantChrome();
  homeView.style.display = 'none';
  chatView.style.display = 'none';
  listView.style.display = 'block';
  currentConversationId = null;
  loadConversations();
}

function showChatView(convId, title) {
  if (!currentAssistant) selectAssistant('hermes');
  updateAssistantChrome();
  homeView.style.display = 'none';
  listView.style.display = 'none';
  chatView.style.display = 'block';
  currentConversationId = convId;
  chatTitle.textContent = title || `Nova Conversa com ${assistantProfile().shortLabel}`;
  finalTexts.innerHTML = '';
  partialText.textContent = '';
  setStatus('desconectado');
  latencyText.textContent = '-';
  reconnectNotice.style.display = 'none';
  contextInput.value = '';
  contextFiles.value = '';
  updateSelectedFilesSummary();
  updateComposerState();
}

async function loadConversations() {
  try {
    const res = await fetch(`/api/conversations?${assistantQuery()}&limit=30`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error);

    if (data.conversations.length === 0) {
      convList.innerHTML = '<p class="empty">Nenhuma conversa ainda. Clique em "+ Nova Conversa".</p>';
      return;
    }

    convList.innerHTML = data.conversations
      .map((c) => {
        const date = new Date(c.updatedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        const duration = c.durationMs ? formatDuration(c.durationMs) : 'em andamento';
        const statusIcon = c.status === 'active' ? '🟢' : '⬜';
        const lastMsg = c.lastMessage || 'Sem mensagens';
        return `
          <div class="conv-item" data-id="${c.id}" data-title="${escapeAttr(c.title)}">
            <div class="conv-item-header">
              <span class="conv-status">${statusIcon}</span>
              <span class="conv-title">${escapeHtml(c.title)}</span>
              <button class="edit-title-btn" data-id="${c.id}" title="Editar título">✏️</button>
            </div>
            <div class="conv-item-meta">
              <span>${date}</span> · <span>${c.turnCount || 0} msgs</span> · <span>${duration}</span>
            </div>
            <div class="conv-item-preview">${escapeHtml(lastMsg)}</div>
          </div>`;
      })
      .join('');

    convList.querySelectorAll('.conv-item').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.classList.contains('edit-title-btn')) return;
        openConversation(el.dataset.id, el.dataset.title);
      });
    });

    convList.querySelectorAll('.edit-title-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.id;
        const currentTitle = btn.closest('.conv-item').dataset.title;
        const newTitle = prompt('Novo título:', currentTitle);
        if (newTitle && newTitle.trim()) {
          await fetch(`/api/conversations/${id}?${assistantQuery()}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: newTitle.trim() }),
          });
          loadConversations();
        }
      });
    });
  } catch (err) {
    convList.innerHTML = `<p class="error">Erro ao carregar: ${err.message}</p>`;
  }
}

async function openConversation(convId, title) {
  showChatView(convId, title);
  try {
    const res = await fetch(`/api/conversations/${convId}?${assistantQuery()}`);
    const data = await res.json();
    if (data.ok && data.conversation.turns.length > 0) {
      data.conversation.turns.forEach((turn) => appendTranscript(turn.role, turn.text, turn.attachments, turn.kind));
    }
  } catch {}
}

function startNewConversation() {
  showChatView(null, `Nova Conversa com ${assistantProfile().shortLabel}`);
}

function setStatus(text) {
  statusText.textContent = text;
}

function updateComposerState() {
  const connected = !!ws && ws.readyState === WebSocket.OPEN;
  const disabled = !connected || isSendingContext;
  sendContextBtn.disabled = disabled;
  contextInput.disabled = disabled;
  contextFiles.disabled = disabled;
}

function updateSelectedFilesSummary() {
  const files = Array.from(contextFiles.files || []);
  if (files.length === 0) {
    contextFilesSummary.textContent = 'Nenhum arquivo';
    return;
  }
  if (files.length === 1) {
    contextFilesSummary.textContent = files[0].name;
    return;
  }
  contextFilesSummary.textContent = `${files.length} arquivos selecionados`;
}

function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function showReconnectNotice(message) {
  reconnectNotice.textContent = message;
  reconnectNotice.style.display = 'block';
}

function hideReconnectNotice() {
  reconnectNotice.style.display = 'none';
}

function scheduleReconnect() {
  if (!shouldReconnect || reconnectTimer || !currentConversationId) return;

  reconnectAttempts += 1;
  const delay = Math.min(1500 * reconnectAttempts, 8000);
  showReconnectNotice(`🔄 Reconectando ao app (${reconnectAttempts}) em ${Math.ceil(delay / 1000)}s...`);
  setStatus('reconectando...');

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect({ isReconnect: true });
  }, delay);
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
  talkBtn.textContent = 'Pausar microfone';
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
    ws.send(JSON.stringify({ type: 'client.audio', payload: { audio: toBase64FromInt16(pcm16) } }));
  };
  sourceNode.connect(processor);
  processor.connect(audioCtx.destination);
}

function stopCapture() {
  if (!isCapturing) return;
  isCapturing = false;
  talkBtn.textContent = 'Ativar microfone';
  setStatus('mic pausado');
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

function connect({ isReconnect = false } = {}) {
  if (!currentAssistant) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  clearReconnectTimer();
  shouldReconnect = true;
  ws = new WebSocket(wsUrl());
  setStatus(isReconnect ? 'reconectando...' : 'conectando...');
  updateComposerState();

  ws.onopen = () => {
    reconnectAttempts = 0;
    clearReconnectTimer();
    hideReconnectNotice();
    connectBtn.disabled = true;
    disconnectBtn.disabled = false;
    talkBtn.disabled = false;
    setStatus(`socket conectado, iniciando ${assistantProfile().shortLabel}...`);
    const payload = { assistantId: currentAssistant, ...(currentConversationId ? { conversationId: currentConversationId } : {}) };
    ws.send(JSON.stringify({ type: 'client.start', payload }));
    updateComposerState();
  };

  ws.onmessage = (msg) => {
    const event = JSON.parse(msg.data);

    if (event.type === 'server.ready') {
      if (event.payload?.conversationId) currentConversationId = event.payload.conversationId;
      setStatus('conectado ✅');
      updateComposerState();
      startCapture().catch(() => setStatus('erro ao abrir microfone'));
      return;
    }

    if (event.type === 'server.partial_text') {
      partialText.textContent = event.payload?.text ?? '';
      return;
    }

    if (event.type === 'server.final_text') {
      partialText.textContent = '';
      const role = event.payload?.role || 'assistant';
      appendTranscript(role, event.payload?.text ?? '', event.payload?.attachments ?? [], event.payload?.kind ?? 'voice');
      setStatus('pronto');
      return;
    }

    if (event.type === 'server.context_added') {
      appendTranscript(
        event.payload?.role || 'user',
        event.payload?.text ?? '',
        event.payload?.attachments ?? [],
        event.payload?.kind ?? 'context',
      );
      contextInput.value = '';
      contextFiles.value = '';
      updateSelectedFilesSummary();
      isSendingContext = false;
      updateComposerState();
      setStatus('contexto anexado ✅');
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

    if (event.type === 'server.state') {
      const state = event.payload?.state;
      if (state === 'reconnecting') {
        showReconnectNotice(`🔄 Reconectando Gemini (tentativa ${event.payload.attempt})...`);
        return;
      }
      if (state === 'tool_call') {
        const label = event.payload?.assistantLabel || assistantProfile().assistantLabel;
        setStatus(`🔧 Consultando ${label}... (${event.payload.tool})`);
        return;
      }
      hideReconnectNotice();
      return;
    }

    if (event.type === 'server.error') {
      setStatus('erro');
      console.error('Server error:', event.payload?.message);
      isSendingContext = false;
      updateComposerState();
    }
  };

  ws.onclose = () => {
    ws = null;
    connectBtn.disabled = false;
    disconnectBtn.disabled = true;
    talkBtn.disabled = true;
    stopCapture();
    isSendingContext = false;
    updateComposerState();

    if (shouldReconnect && currentConversationId) {
      scheduleReconnect();
      return;
    }

    setStatus('desconectado');
    hideReconnectNotice();
  };

  ws.onerror = () => {
    setStatus('erro de conexão');
    isSendingContext = false;
    updateComposerState();
  };
}

function disconnect() {
  shouldReconnect = false;
  reconnectAttempts = 0;
  clearReconnectTimer();
  hideReconnectNotice();
  stopCapture();
  ws?.close();
  ws = null;
  updateComposerState();
}

function appendTranscript(role, text, attachments = [], kind = 'voice') {
  const wrapper = document.createElement('div');
  wrapper.className = `turn ${role === 'user' ? 'turn-user' : 'turn-assistant'}${kind === 'context' ? ' turn-context' : ''}`;

  const label = document.createElement('strong');
  if (role === 'assistant') label.textContent = `✨ ${assistantProfile().assistantLabel}`;
  else label.textContent = kind === 'context' ? '📎 Robson' : '🧑 Robson';
  wrapper.appendChild(label);

  const p = document.createElement('p');
  p.textContent = text || '';
  wrapper.appendChild(p);

  if (Array.isArray(attachments) && attachments.length > 0) {
    const files = document.createElement('div');
    files.className = 'attachments';
    attachments.forEach((attachment) => {
      const link = document.createElement('a');
      link.className = 'attachment-link';
      link.href = attachment.url || '#';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = `📄 ${attachment.name}${attachment.size ? ` (${formatFileSize(attachment.size)})` : ''}`;
      files.appendChild(link);
    });
    wrapper.appendChild(files);
  }

  finalTexts.appendChild(wrapper);
  finalTexts.scrollTop = finalTexts.scrollHeight;
}

function formatFileSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return '<1 min';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)}h ${min % 60}min`;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const [, base64 = ''] = result.split(',');
      resolve({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        data: base64,
      });
    };
    reader.onerror = () => reject(reader.error || new Error('Falha ao ler arquivo'));
    reader.readAsDataURL(file);
  });
}

async function sendContext() {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    setStatus('conecte para anexar contexto');
    return;
  }

  const text = contextInput.value.trim();
  const files = Array.from(contextFiles.files || []);

  if (!text && files.length === 0) {
    setStatus('nada para enviar');
    return;
  }

  isSendingContext = true;
  updateComposerState();
  setStatus('anexando contexto...');

  try {
    const attachments = await Promise.all(files.map(fileToBase64));
    ws.send(JSON.stringify({ type: 'client.context', payload: { text, attachments } }));
  } catch (err) {
    console.error(err);
    setStatus('erro ao preparar arquivo');
    isSendingContext = false;
    updateComposerState();
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

function escapeAttr(str) {
  return (str || '').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

chatTitle.addEventListener('click', async () => {
  if (!currentConversationId) return;
  const newTitle = prompt('Novo título:', chatTitle.textContent);
  if (newTitle && newTitle.trim()) {
    await fetch(`/api/conversations/${currentConversationId}?${assistantQuery()}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: newTitle.trim() }),
    });
    chatTitle.textContent = newTitle.trim();
  }
});

assistantCards.forEach((card) => {
  card.addEventListener('click', () => selectAssistant(card.dataset.assistant));
});
switchAssistantBtn.addEventListener('click', showHomeView);
newConvBtn.addEventListener('click', startNewConversation);
backBtn.addEventListener('click', showListView);
connectBtn.addEventListener('click', connect);
disconnectBtn.addEventListener('click', disconnect);
talkBtn.addEventListener('click', async (e) => {
  e.preventDefault();
  if (!isCapturing) await startCapture();
  else {
    stopCapture();
    setStatus('microfone pausado');
  }
});
contextFiles.addEventListener('change', updateSelectedFilesSummary);
sendContextBtn.addEventListener('click', sendContext);

showHomeView();
updateComposerState();
updateSelectedFilesSummary();
