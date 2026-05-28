const socket = io();

// ── State ────────────────────────────────────────────────────────────
// peers: Map<peerId, RTCPeerConnection>
const peers       = new Map();
let   localStream  = null;
let   screenStream = null;
let   myRoomId     = null;
let   isMuted      = false;
let   isCameraOff  = false;
let   isSharing    = false;
let   chatOpen     = false;
let   unreadCount  = 0;

const ICE_SERVERS = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    // { urls: 'turn:your-server:3478', username: '…', credential: '…' }
  ]
};

// ── DOM refs ─────────────────────────────────────────────────────────
const joinBtn    = document.getElementById('join-btn');
const muteBtn    = document.getElementById('mute-btn');
const cameraBtn  = document.getElementById('camera-btn');
const shareBtn   = document.getElementById('share-btn');
const chatBtn    = document.getElementById('chat-btn');
const hangupBtn  = document.getElementById('hangup-btn');
const roomInput  = document.getElementById('room-input');
const statusEl   = document.getElementById('status');
const lobby      = document.getElementById('lobby');
const callScreen = document.getElementById('call-screen');
const shareLabel = document.getElementById('share-label');
const videoGrid  = document.getElementById('video-grid');
const chatPanel  = document.getElementById('chat-panel');
const chatClose  = document.getElementById('chat-close');
const messagesEl = document.getElementById('messages');
const chatInput  = document.getElementById('chat-input');
const chatSend   = document.getElementById('chat-send');

// ── Status / screen helpers ───────────────────────────────────────────
function setStatus(msg, type = 'info') {
  statusEl.textContent = msg;
  statusEl.className   = 'status ' + type;
}
function showCallScreen() { lobby.classList.add('hidden'); callScreen.classList.remove('hidden'); }
function showLobby()      { lobby.classList.remove('hidden'); callScreen.classList.add('hidden'); }

// ── Video grid ────────────────────────────────────────────────────────
// Each participant (including self) gets a tile: <div.tile> > <video> + <span.label>
function addTile(id, stream, label) {
  if (document.getElementById('tile-' + id)) return; // already exists
  const tile  = document.createElement('div');
  tile.className = 'tile';
  tile.id        = 'tile-' + id;

  const video = document.createElement('video');
  video.autoplay   = true;
  video.playsInline = true;
  if (id === 'local') video.muted = true;
  video.srcObject  = stream;

  const lbl = document.createElement('span');
  lbl.className   = 'tile-label';
  lbl.textContent = label;

  tile.appendChild(video);
  tile.appendChild(lbl);
  videoGrid.appendChild(tile);
  updateGridLayout();
}

function removeTile(id) {
  const tile = document.getElementById('tile-' + id);
  if (tile) tile.remove();
  updateGridLayout();
}

function updateTileStream(id, stream) {
  const tile = document.getElementById('tile-' + id);
  if (tile) tile.querySelector('video').srcObject = stream;
}

// Responsive CSS grid: 1 col up to 1 peer, 2 cols up to 4, 3 cols beyond
function updateGridLayout() {
  const count = videoGrid.children.length;
  let cols = 1;
  if (count >= 2) cols = 2;
  if (count >= 5) cols = 3;
  videoGrid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
}

// ── Media ─────────────────────────────────────────────────────────────
async function getLocalStream() {
  localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  addTile('local', localStream, 'You');
}

// ── Peer connection factory ───────────────────────────────────────────
function createPeerConnection(peerId) {
  if (peers.has(peerId)) return peers.get(peerId);

  const pc = new RTCPeerConnection(ICE_SERVERS);
  peers.set(peerId, pc);

  // Add all local tracks to this connection
  localStream.getTracks().forEach(track => pc.addTrack(track, localStream));

  // When remote tracks arrive, create/update their tile
  pc.ontrack = e => {
    const stream = e.streams[0];
    if (!document.getElementById('tile-' + peerId)) {
      addTile(peerId, stream, 'Peer ' + peerId.slice(0, 4));
    } else {
      updateTileStream(peerId, stream);
    }
    updateStatus();
  };

  // ICE — route candidates back to the right peer
  pc.onicecandidate = e => {
    if (e.candidate) {
      socket.emit('ice-candidate', { candidate: e.candidate, to: peerId });
    }
  };

  pc.onconnectionstatechange = () => {
    console.log(`[${peerId.slice(0,4)}] state:`, pc.connectionState);
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
      closePeer(peerId);
    }
    updateStatus();
  };

  return pc;
}

function closePeer(peerId) {
  const pc = peers.get(peerId);
  if (pc) { pc.close(); peers.delete(peerId); }
  removeTile(peerId);
  updateStatus();
}

function updateStatus() {
  const count = peers.size;
  if (count === 0) {
    setStatus(`Waiting for others to join room "${myRoomId}"…`, 'waiting');
  } else {
    setStatus(`${count + 1} people in call`, 'connected');
  }
  chatSend.disabled = chatInput.value.trim().length === 0;
}

// ── Screen sharing ────────────────────────────────────────────────────
async function startScreenShare() {
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: 'always' }, audio: false });
    const screenTrack = screenStream.getVideoTracks()[0];

    // Replace video sender on ALL peer connections
    for (const pc of peers.values()) {
      const sender = pc.getSenders().find(s => s.track?.kind === 'video');
      if (sender) await sender.replaceTrack(screenTrack);
    }

    updateTileStream('local', screenStream);
    isSharing = true;
    shareBtn.textContent = '🖥️ Stop sharing';
    shareBtn.classList.add('active');
    if (shareLabel) shareLabel.classList.remove('hidden');
    screenTrack.onended = () => stopScreenShare();
  } catch (err) {
    if (err.name !== 'NotAllowedError') setStatus('Screen share failed: ' + err.message, 'error');
  }
}

async function stopScreenShare() {
  if (!isSharing) return;
  screenStream?.getTracks().forEach(t => t.stop());
  screenStream = null;

  const cameraTrack = localStream.getVideoTracks()[0];
  for (const pc of peers.values()) {
    const sender = pc.getSenders().find(s => s.track?.kind === 'video');
    if (sender && cameraTrack) await sender.replaceTrack(cameraTrack);
  }

  updateTileStream('local', localStream);
  isSharing = false;
  shareBtn.textContent = '🖥️ Share screen';
  shareBtn.classList.remove('active');
  if (shareLabel) shareLabel.classList.add('hidden');
}

// ── Chat ──────────────────────────────────────────────────────────────
function toggleChat(open) {
  chatOpen = open;
  chatPanel.classList.toggle('collapsed', !open);
  chatBtn.classList.toggle('active', open);
  if (open) { clearUnread(); chatInput.focus(); }
}

function clearUnread() {
  unreadCount = 0;
  chatBtn.innerHTML = '💬 Chat';
}

function bumpUnread() {
  if (chatOpen) return;
  unreadCount++;
  chatBtn.innerHTML = `💬 Chat <span class="badge">${unreadCount > 9 ? '9+' : unreadCount}</span>`;
}

function appendMessage(text, type, senderId) {
  const div  = document.createElement('div');
  div.className = 'msg ' + type;

  if (type === 'system') {
    div.textContent = text;
  } else {
    if (type === 'theirs' && senderId) {
      const name = document.createElement('span');
      name.className   = 'msg-sender';
      name.textContent = 'Peer ' + senderId.slice(0, 4);
      div.appendChild(name);
    }
    const body = document.createElement('span');
    body.textContent = text;

    const time = document.createElement('span');
    time.className   = 'msg-time';
    time.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    div.appendChild(body);
    div.appendChild(time);
  }

  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function sendChatMessage() {
  const text = chatInput.value.trim();
  if (!text) return;
  if (peers.size > 0) socket.emit('chat-message', { text }); // server broadcasts to room
  appendMessage(text, 'mine');
  chatInput.value = '';
  chatInput.style.height = 'auto';
  chatSend.disabled = true;
}

chatBtn.addEventListener('click',  () => toggleChat(!chatOpen));
chatClose.addEventListener('click', () => toggleChat(false));
chatSend.addEventListener('click',  sendChatMessage);

chatInput.addEventListener('input', () => {
  chatSend.disabled = chatInput.value.trim().length === 0;
  chatInput.style.height = 'auto';
  chatInput.style.height = Math.min(chatInput.scrollHeight, 80) + 'px';
});

chatInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); }
});

// ── Socket.IO signaling events ────────────────────────────────────────

// Server sends us the list of peers already in the room.
// We are the newcomer → initiate an offer to each of them.
socket.on('room-peers', async ({ peers: existingPeers, roomId }) => {
  myRoomId = roomId;
  updateStatus();

  for (const peerId of existingPeers) {
    const pc    = createPeerConnection(peerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('offer', { offer, to: peerId });
  }
});

// A new peer joined after us → they will send us an offer, nothing to do yet
socket.on('peer-joined', ({ peerId }) => {
  appendMessage(`Peer ${peerId.slice(0, 4)} joined`, 'system');
});

// We received an offer from a newcomer → create PC, answer
socket.on('offer', async ({ offer, from }) => {
  const pc = createPeerConnection(from);
  await pc.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('answer', { answer, to: from });
});

// Our offer was answered
socket.on('answer', async ({ answer, from }) => {
  const pc = peers.get(from);
  if (pc) await pc.setRemoteDescription(new RTCSessionDescription(answer));
});

// ICE candidate for a specific peer
socket.on('ice-candidate', async ({ candidate, from }) => {
  const pc = peers.get(from);
  if (pc) {
    try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); }
    catch (e) { console.error('ICE error:', e); }
  }
});

// A peer left
socket.on('peer-left', ({ peerId }) => {
  appendMessage(`Peer ${peerId.slice(0, 4)} left`, 'system');
  closePeer(peerId);
});

socket.on('room-full', ({ max }) => setStatus(`Room is full (max ${max} people)`, 'error'));

// Chat from any peer in the room
socket.on('chat-message', ({ text, from }) => {
  appendMessage(text, 'theirs', from);
  bumpUnread();
  if (!chatOpen && unreadCount === 1) toggleChat(true);
});

// ── Controls ──────────────────────────────────────────────────────────
joinBtn.addEventListener('click', async () => {
  const roomId = roomInput.value.trim();
  if (!roomId) return;
  try {
    await getLocalStream();
    showCallScreen();
    socket.emit('join-room', roomId);
    setStatus(`Waiting for others to join room "${roomId}"…`, 'waiting');
    myRoomId = roomId;
  } catch (err) {
    setStatus('Could not access camera/mic: ' + err.message, 'error');
  }
});

muteBtn.addEventListener('click', () => {
  isMuted = !isMuted;
  localStream.getAudioTracks().forEach(t => t.enabled = !isMuted);
  muteBtn.textContent = isMuted ? '🔇 Unmute' : '🎤 Mute';
  muteBtn.classList.toggle('active', isMuted);
});

cameraBtn.addEventListener('click', () => {
  isCameraOff = !isCameraOff;
  localStream.getVideoTracks().forEach(t => t.enabled = !isCameraOff);
  cameraBtn.textContent = isCameraOff ? '📷 Show camera' : '📹 Hide camera';
  cameraBtn.classList.toggle('active', isCameraOff);
});

shareBtn.addEventListener('click', () => {
  if (isSharing) { stopScreenShare(); return; }
  startScreenShare();
});

hangupBtn.addEventListener('click', handleHangup);

function handleHangup() {
  stopScreenShare();
  for (const [id] of peers) closePeer(id);
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }

  // Clear all tiles
  videoGrid.innerHTML = '';

  myRoomId    = null;
  isMuted     = false;
  isCameraOff = false;
  isSharing   = false;

  muteBtn.textContent   = '🎤 Mute';
  cameraBtn.textContent = '📹 Hide camera';
  shareBtn.textContent  = '🖥️ Share screen';
  shareBtn.classList.remove('active');
  if (shareLabel) shareLabel.classList.add('hidden');

  messagesEl.innerHTML = '';
  chatInput.value      = '';
  chatSend.disabled    = true;
  toggleChat(false);
  clearUnread();

  showLobby();
  setStatus('', 'info');
}
