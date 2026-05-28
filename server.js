const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const path    = require('path');

const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, '../public')));

// rooms: roomId -> Set of socket IDs
const rooms = new Map();
const MAX_PEERS = 6; // mesh complexity grows as n*(n-1)/2 connections

io.on('connection', socket => {
  console.log('connected:', socket.id);

  // ── Join ─────────────────────────────────────────────────────────
  socket.on('join-room', roomId => {
    const room = rooms.get(roomId) || new Set();

    if (room.size >= MAX_PEERS) {
      socket.emit('room-full', { max: MAX_PEERS });
      return;
    }

    // Tell the newcomer who is already here so they can initiate offers
    socket.emit('room-peers', { peers: [...room], roomId });

    room.add(socket.id);
    rooms.set(roomId, room);
    socket.join(roomId);
    socket.data.roomId = roomId;

    // Tell everyone else a new peer arrived
    socket.to(roomId).emit('peer-joined', { peerId: socket.id });

    console.log(`${socket.id} joined ${roomId} (${room.size}/${MAX_PEERS})`);
  });

  // ── WebRTC signaling (all peer-to-peer, server just routes) ──────
  socket.on('offer',         ({ offer,     to }) => io.to(to).emit('offer',         { offer,     from: socket.id }));
  socket.on('answer',        ({ answer,    to }) => io.to(to).emit('answer',        { answer,    from: socket.id }));
  socket.on('ice-candidate', ({ candidate, to }) => io.to(to).emit('ice-candidate', { candidate, from: socket.id }));

  // ── Chat (broadcast to whole room, server stamps sender id) ──────
  socket.on('chat-message', ({ text }) => {
    const roomId = socket.data.roomId;
    if (!roomId || !text || typeof text !== 'string') return;
    const safe = text.trim().slice(0, 1000);
    if (!safe) return;
    // Broadcast to everyone else in the room
    socket.to(roomId).emit('chat-message', { text: safe, from: socket.id });
  });

  // ── Disconnect ───────────────────────────────────────────────────
  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    if (roomId) {
      const room = rooms.get(roomId);
      if (room) {
        room.delete(socket.id);
        if (room.size === 0) rooms.delete(roomId);
      }
      socket.to(roomId).emit('peer-left', { peerId: socket.id });
    }
    console.log('disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server at http://localhost:${PORT}`));
