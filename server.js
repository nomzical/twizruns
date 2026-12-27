'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const MAX_PLAYERS_PER_ROOM = Number(process.env.MAX_PLAYERS || 12);
const INDEX_HTML = path.join(__dirname, 'public', 'index.html');

// Room storage: code -> { code, hostId, levelIdx, started, clients: Map<id, Client>, selfies: Map<id, dataUrl> }
const rooms = new Map();

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(code));
  return code;
}

function send(ws, obj) {
  if (ws && ws.readyState === 1) {
    try { ws.send(JSON.stringify(obj)); } catch (_) {}
  }
}

function broadcastRoom(room, obj, excludeId = null) {
  const raw = JSON.stringify(obj);
  for (const [id, c] of room.clients) {
    if (id !== excludeId && c.ws.readyState === 1) {
      try { c.ws.send(raw); } catch (_) {}
    }
  }
}

function roomRoster(room) {
  return Array.from(room.clients.values()).map(c => ({
    id: c.id,
    charId: c.charId,
    name: c.name,
    isHost: c.id === room.hostId,
    hasSelfie: room.selfies.has(c.id),
    finished: c.finished,
    finishTime: c.finishTime,
  }));
}

function cleanupClient(client) {
  if (!client || !client.roomCode) return;
  const room = rooms.get(client.roomCode);
  if (!room) return;
  room.clients.delete(client.id);
  room.selfies.delete(client.id);

  if (room.clients.size === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === client.id) {
    room.hostId = room.clients.keys().next().value;
  }
  broadcastRoom(room, {
    type: 'room_state',
    code: room.code,
    hostId: room.hostId,
    levelIdx: room.levelIdx,
    players: roomRoster(room),
  });
}

// Serve static TwizRuns HTML + health check
const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  if (urlPath === '/' || urlPath === '/index.html') {
    fs.readFile(INDEX_HTML, (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('index.html missing');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

const wss = new WebSocketServer({ server, maxPayload: 512 * 1024 });

wss.on('connection', (ws) => {
  const id = crypto.randomBytes(4).toString('hex');
  const client = {
    id,
    ws,
    roomCode: null,
    charId: 'bloop',
    name: 'Runner',
    finished: false,
    finishTime: null,
    isAlive: true,
  };

  ws.on('pong', () => { client.isAlive = true; });

  send(ws, { type: 'welcome', id });

  ws.on('message', (buf) => {
    let msg;
    try { msg = JSON.parse(buf.toString()); } catch (_) { return; }
    if (!msg || !msg.type) return;

    if (msg.type === 'host') {
      cleanupClient(client);
      const code = genRoomCode();
      client.roomCode = code;
      client.charId = msg.charId || 'bloop';
      client.name = String(msg.name || 'Host').slice(0, 18);
      client.finished = false;
      client.finishTime = null;

      const room = {
        code,
        hostId: id,
        levelIdx: Number(msg.levelIdx) || 0,
        started: false,
        clients: new Map([[id, client]]),
        selfies: new Map(),
      };
      if (msg.selfie && typeof msg.selfie === 'string' && msg.selfie.length < 180000) {
        room.selfies.set(id, msg.selfie);
      }
      rooms.set(code, room);
      send(ws, {
        type: 'room_state',
        code: room.code,
        hostId: room.hostId,
        levelIdx: room.levelIdx,
        players: roomRoster(room),
      });
      return;
    }

    if (msg.type === 'join') {
      const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      const room = rooms.get(code);
      if (!room) {
        send(ws, { type: 'error', message: `Room ${code || '?'} not found.` });
        return;
      }
      if (room.clients.size >= MAX_PLAYERS_PER_ROOM) {
        send(ws, { type: 'error', message: `Room ${code} is full (${MAX_PLAYERS_PER_ROOM} max).` });
        return;
      }
      cleanupClient(client);
      client.roomCode = code;
      client.charId = msg.charId || 'sizzle';
      client.name = String(msg.name || 'Player').slice(0, 18);
      client.finished = false;
      client.finishTime = null;
      room.clients.set(id, client);

      if (msg.selfie && typeof msg.selfie === 'string' && msg.selfie.length < 180000) {
        room.selfies.set(id, msg.selfie);
        broadcastRoom(room, { type: 'selfie', from: id, charId: client.charId, dataUrl: msg.selfie }, id);
      }

      // Send existing cached selfies once to the newly joined player
      for (const [sid, dataUrl] of room.selfies) {
        if (sid !== id) send(ws, { type: 'selfie', from: sid, dataUrl });
      }

      broadcastRoom(room, {
        type: 'room_state',
        code: room.code,
        hostId: room.hostId,
        levelIdx: room.levelIdx,
        players: roomRoster(room),
      });
      return;
    }

    const room = client.roomCode ? rooms.get(client.roomCode) : null;
    if (!room) return;

    if (msg.type === 'selfie') {
      if (typeof msg.dataUrl === 'string' && msg.dataUrl.length < 180000) {
        room.selfies.set(id, msg.dataUrl);
        broadcastRoom(room, { type: 'selfie', from: id, charId: msg.charId || client.charId, dataUrl: msg.dataUrl }, id);
      }
      return;
    }

    if (msg.type === 'update_profile') {
      client.charId = msg.charId || client.charId;
      client.name = String(msg.name || client.name).slice(0, 18);
      broadcastRoom(room, {
        type: 'room_state',
        code: room.code,
        hostId: room.hostId,
        levelIdx: room.levelIdx,
        players: roomRoster(room),
      });
      return;
    }

    if (msg.type === 'start_race') {
      if (room.hostId !== id) return;
      room.levelIdx = Number(msg.levelIdx) || 0;
      room.started = true;
      for (const c of room.clients.values()) {
        c.finished = false;
        c.finishTime = null;
      }
      // 1.5s synced start countdown timestamp so all 10 phones begin together!
      broadcastRoom(room, {
        type: 'start_race',
        levelIdx: room.levelIdx,
        startAt: Date.now() + 1200,
      });
      return;
    }

    if (msg.type === 'pos') {
      // Compact relay packet for silky 10-player performance
      broadcastRoom(room, {
        type: 'pos',
        from: id,
        charId: client.charId,
        name: client.name,
        x: Math.round(msg.x || 0),
        y: Math.round(msg.y || 0),
        vx: Math.round(msg.vx || 0),
        vy: Math.round(msg.vy || 0),
        f: msg.facing || 1,
        w: msg.wallDir || 0,
        fin: client.finished,
        ft: client.finishTime,
      }, id);
      return;
    }

    if (msg.type === 'finish') {
      client.finished = true;
      client.finishTime = Number(msg.finishTime) || 0;
      broadcastRoom(room, {
        type: 'finish',
        from: id,
        name: client.name,
        finishTime: client.finishTime,
      });
    }
  });

  ws.on('close', () => cleanupClient(client));
  ws.on('error', () => cleanupClient(client));
});

// Heartbeat every 25s to clean up dropped mobile connections
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    // find client? simpler: ping all active sockets
    ws.ping();
  });
}, 25000);
wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`TwizRuns 10-player server running on http://localhost:${PORT}`);
});
