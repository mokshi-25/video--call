# Video Call — WebRTC + Socket.IO

A real-time 1-on-1 video calling app. Two people enter the same room name and connect directly peer-to-peer.

## Quick start

```bash
npm install
npm start
# Open http://localhost:3000 in two browser tabs (or two devices on the same network)
```

For development with auto-reload:
```bash
npm run dev
```

## Project structure

```
video-call/
├── src/
│   └── server.js        # Signaling server (Express + Socket.IO)
├── public/
│   ├── index.html       # UI — lobby + call screen
│   └── client.js        # WebRTC logic + Socket.IO client
└── package.json
```

## How it works

1. Both peers join the same room name via Socket.IO
2. The server relays an SDP offer/answer between them
3. ICE candidates are exchanged to find the best network path
4. Once connected, audio/video flows directly peer-to-peer (no server relay)

## Features

- Camera and microphone access
- Mute / unmute audio
- Show / hide camera
- Hang up and return to lobby
- Automatic cleanup when a peer disconnects
- Room limited to 2 participants

## Production checklist

- **TURN server** — required when peers are behind symmetric NAT (~15% of real-world calls).
  Add credentials to `ICE_SERVERS` in `public/client.js`.
  Recommended: [Metered.ca](https://www.metered.ca/tools/openrelay/) (free tier available) or Twilio.

- **HTTPS** — browsers block `getUserMedia` on non-localhost HTTP.
  Use a reverse proxy (nginx + Let's Encrypt) or deploy to a platform like Railway or Render.

- **Scaling** — the signaling server is stateless per room.
  For multiple server instances, use Socket.IO with a Redis adapter.

## Adding screen share

Replace the video track on the peer connection:

```js
const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
const screenTrack = screenStream.getVideoTracks()[0];
const sender = pc.getSenders().find(s => s.track?.kind === 'video');
sender.replaceTrack(screenTrack);
screenTrack.onended = () => sender.replaceTrack(localStream.getVideoTracks()[0]);
```

## Adding multi-participant support

For 3+ participants, create one `RTCPeerConnection` per remote peer (mesh topology).
For large groups (10+), use a media server like [mediasoup](https://mediasoup.org) or [LiveKit](https://livekit.io).
