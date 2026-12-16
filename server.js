'use strict';

const path = require('path');
const fs = require('fs/promises');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { randomBytes, randomUUID } = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 1e6,
  pingInterval: 25000,
  pingTimeout: 20000
});

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Two private-by-convention player slots. Names are fixed so saves cannot be
// accidentally split across misspellings. This is not password authentication.
const PROFILE_NAMES = new Set(['Harin', 'Zahin Pro']);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PROFILE_FILE = path.join(DATA_DIR, 'profiles.json');
async function readProfiles() {
  try { return JSON.parse(await fs.readFile(PROFILE_FILE, 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return {}; throw err; }
}
let profileWriteQueue = Promise.resolve();
app.get('/api/profiles/:name', async (req, res) => {
  const name = req.params.name;
  if (!PROFILE_NAMES.has(name)) return res.status(400).json({ error: 'Unknown player profile.' });
  try {
    const profiles = await readProfiles();
    const profile = profiles[name];
    return res.json(profile ? { exists: true, state: profile.state, updatedAt: profile.updatedAt } : { exists: false });
  } catch (err) {
    console.error('Could not read cloud profiles:', err);
    return res.status(500).json({ error: 'Could not read cloud saves. Check the persistent storage setup.' });
  }
});
app.put('/api/profiles/:name', async (req, res) => {
  const name = req.params.name;
  const gameState = req.body && req.body.state;
  if (!PROFILE_NAMES.has(name)) return res.status(400).json({ error: 'Unknown player profile.' });
  if (!gameState || typeof gameState !== 'object' || !Array.isArray(gameState.pets) || gameState.pets.length > 500) {
    return res.status(400).json({ error: 'Save data is not valid.' });
  }
  const encoded = JSON.stringify(gameState);
  if (Buffer.byteLength(encoded, 'utf8') > 1_500_000) return res.status(413).json({ error: 'Save data is too large.' });
  const operation = profileWriteQueue.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const profiles = await readProfiles();
    profiles[name] = { state: gameState, updatedAt: new Date().toISOString() };
    const temp = PROFILE_FILE + '.tmp';
    await fs.writeFile(temp, JSON.stringify(profiles), 'utf8');
    await fs.rename(temp, PROFILE_FILE);
  });
  profileWriteQueue = operation.catch(err => console.error('Cloud save write failed:', err));
  try {
    await operation;
    return res.json({ ok: true, savedAt: new Date().toISOString() });
  } catch (err) {
    console.error('Could not write cloud profile:', err);
    return res.status(500).json({ error: 'Could not save online. Check that the Render persistent disk is attached.' });
  }
});

app.get('/health', (_req, res) => res.json({ ok: true, game: 'Battle Pets 2D Multiplayer' }));
app.get('/api/status', (_req, res) => res.json({
  online: [...users.values()].length,
  publicPlayers: rooms.get('public').members.size
}));

const rooms = new Map();
const users = new Map();
const pendingChallenges = new Map();
const duels = new Map();
const trades = new Map();
const activeTrade = new Map();
rooms.set('public', { key: 'public', private: false, code: null, members: new Set(), boss: null, lastCoopAttack: new Map() });

function cleanText(value, max = 22) {
  return String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
}
function safeNumber(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}
function safePet(p) {
  if (!p || typeof p !== 'object') return null;
  const species = String(p.species || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 40);
  if (!species) return null;
  const stats = p.stats && typeof p.stats === 'object' ? p.stats : {};
  const iv = p.iv && typeof p.iv === 'object' ? p.iv : {};
  return {
    id: safeNumber(p.id, 1, 2_000_000_000, 0),
    species,
    name: cleanText(p.name || species, 32),
    emoji: cleanText(p.emoji || '🐾', 4),
    rarity: cleanText(p.rarity || 'common', 20),
    level: safeNumber(p.level, 1, 1000, 1),
    xp: safeNumber(p.xp, 0, 1_000_000_000, 0),
    elite: !!p.elite,
    tradeable: !!p.tradeable,
    iv: {
      hp: Math.max(0.8, Math.min(1.2, Number(iv.hp) || 1)),
      atk: Math.max(0.8, Math.min(1.2, Number(iv.atk) || 1)),
      def: Math.max(0.8, Math.min(1.2, Number(iv.def) || 1)),
      spd: Math.max(0.8, Math.min(1.2, Number(iv.spd) || 1))
    },
    stats: {
      maxHp: safeNumber(stats.maxHp, 1, 1_000_000_000, 100),
      atk: safeNumber(stats.atk, 1, 1_000_000_000, 20),
      def: safeNumber(stats.def, 0, 1_000_000_000, 5),
      spd: safeNumber(stats.spd, 1, 1_000_000_000, 10)
    }
  };
}
function getUser(socket) { return users.get(socket.id) || null; }
function roomOf(socket) { const u = getUser(socket); return u ? rooms.get(u.roomKey) : null; }
function roomPlayers(room) {
  return [...room.members].map(id => users.get(id)).filter(Boolean);
}
function publicPlayer(u) {
  const p = u.profile && u.profile.activePet;
  return {
    id: u.id,
    name: u.name,
    pet: p ? { name: p.name, emoji: p.emoji, rarity: p.rarity, level: p.level, elite: p.elite } : null,
    petCount: u.profile ? u.profile.pets.length : 0
  };
}
function emitPlayers(room) {
  if (!room) return;
  io.to(room.key).emit('players:update', roomPlayers(room).map(publicPlayer));
}
function safeProfile(data) {
  const pets = Array.isArray(data.pets) ? data.pets.slice(0, 150).map(safePet).filter(p => p && p.id) : [];
  const activePet = safePet(data.activePet);
  return { pets, activePet };
}
function moveToRoom(socket, room) {
  const u = getUser(socket);
  if (!u || !room) return;
  const old = rooms.get(u.roomKey);
  if (old) {
    old.members.delete(socket.id);
    socket.leave(old.key);
    emitPlayers(old);
    if (old.private && old.members.size === 0) rooms.delete(old.key);
  }
  u.roomKey = room.key;
  room.members.add(socket.id);
  socket.join(room.key);
  socket.emit('room:joined', { private: room.private, code: room.code, count: room.members.size });
  emitPlayers(room);
  socket.emit('coop:update', { boss: room.boss });
}
function findSameRoomPlayer(socket, targetId) {
  const room = roomOf(socket);
  if (!room || typeof targetId !== 'string' || !room.members.has(targetId) || targetId === socket.id) return null;
  return users.get(targetId) || null;
}
function makeCode() { return randomBytes(3).toString('hex').toUpperCase(); }
function sendRoomError(socket, message) { socket.emit('mp:error', { message }); }

function cancelUserActivities(socketId) {
  for (const [id, c] of pendingChallenges) {
    if (c.from === socketId || c.to === socketId) {
      io.to(c.from).emit('pvp:notice', { message: 'Challenge cancelled because a player disconnected.' });
      io.to(c.to).emit('pvp:notice', { message: 'Challenge cancelled because a player disconnected.' });
      pendingChallenges.delete(id);
    }
  }
  for (const [id, d] of duels) {
    if (d.players.includes(socketId)) {
      const other = d.players.find(p => p !== socketId);
      io.to(other).emit('pvp:finished', { won: true, coins: 150, message: 'Your opponent disconnected. You win!' });
      duels.delete(id);
    }
  }
  const tradeId = activeTrade.get(socketId);
  if (tradeId) {
    const trade = trades.get(tradeId);
    if (trade) {
      const other = trade.players.find(p => p !== socketId);
      io.to(other).emit('trade:cancelled', { message: 'Trade cancelled because the other player disconnected.' });
      trades.delete(tradeId);
      trade.players.forEach(id => activeTrade.delete(id));
    }
  }
}

io.on('connection', socket => {
  socket.on('player:hello', data => {
    const requestedName = cleanText(data && data.name, 18);
    const name = PROFILE_NAMES.has(requestedName) ? requestedName : 'Harin';
    const user = { id: socket.id, name, roomKey: 'public', profile: { pets: [], activePet: null } };
    users.set(socket.id, user);
    moveToRoom(socket, rooms.get('public'));
    socket.emit('mp:ready', { id: socket.id });
  });

  socket.on('player:rename', data => {
    const u = getUser(socket); if (!u) return;
    const requestedName = cleanText(data && data.name, 18);
    u.name = PROFILE_NAMES.has(requestedName) ? requestedName : u.name;
    emitPlayers(roomOf(socket));
  });

  socket.on('profile:update', data => {
    const u = getUser(socket); if (!u) return;
    u.profile = safeProfile(data || {});
    emitPlayers(roomOf(socket));
  });

  socket.on('room:public', () => {
    const u = getUser(socket); if (!u) return;
    moveToRoom(socket, rooms.get('public'));
  });

  socket.on('room:create', () => {
    if (!getUser(socket)) return;
    let code = makeCode();
    while (rooms.has('private:' + code)) code = makeCode();
    const room = { key: 'private:' + code, private: true, code, members: new Set(), boss: null, lastCoopAttack: new Map() };
    rooms.set(room.key, room);
    moveToRoom(socket, room);
  });

  socket.on('room:join', data => {
    if (!getUser(socket)) return;
    const code = cleanText(data && data.code, 6).toUpperCase();
    const room = rooms.get('private:' + code);
    if (!room || !room.private) return sendRoomError(socket, 'That private room code was not found. Ask your friend for a fresh code.');
    if (room.members.size >= 8) return sendRoomError(socket, 'That room is full (8 players maximum).');
    moveToRoom(socket, room);
  });

  socket.on('coop:state', () => {
    const room = roomOf(socket); if (room) socket.emit('coop:update', { boss: room.boss });
  });

  socket.on('coop:start', () => {
    const room = roomOf(socket); if (!room) return;
    if (room.boss && room.boss.hp > 0) return sendRoomError(socket, 'A co-op boss is already active!');
    const count = room.members.size;
    if (count < 2) return sendRoomError(socket, 'Invite at least one friend into this lobby first.');
    const maxHp = 9000 + Math.max(0, count - 2) * 3500;
    room.boss = { id: randomUUID(), name: 'Ancient T-Rex', emoji: '🦖', hp: maxHp, maxHp, players: count };
    io.to(room.key).emit('coop:update', { boss: room.boss, message: 'The Ancient T-Rex has appeared!' });
  });

  socket.on('coop:attack', data => {
    const room = roomOf(socket), u = getUser(socket);
    if (!room || !u || !room.boss || room.boss.hp <= 0) return sendRoomError(socket, 'There is no active co-op boss.');
    const now = Date.now(), last = room.lastCoopAttack.get(socket.id) || 0;
    if (now - last < 900) return;
    room.lastCoopAttack.set(socket.id, now);
    const active = u.profile && u.profile.activePet;
    const atk = active && active.stats ? active.stats.atk : 30;
    const special = !!(data && data.special);
    const damage = Math.max(5, Math.min(5000, Math.round(atk * (special ? 1.65 : 0.9) * (0.9 + Math.random() * 0.2))));
    room.boss.hp = Math.max(0, room.boss.hp - damage);
    if (room.boss.hp <= 0) {
      const players = roomPlayers(room);
      const coins = 1200 + Math.max(0, players.length - 2) * 250;
      io.to(room.key).emit('coop:update', { boss: null, message: 'The Ancient T-Rex was defeated! Everyone in the room gets a reward.' });
      for (const p of players) io.to(p.id).emit('coop:reward', { coins, xp: 450 });
      room.boss = null;
    } else {
      io.to(room.key).emit('coop:update', { boss: room.boss, message: `${u.name} dealt ${damage.toLocaleString()} damage!` });
    }
  });

  socket.on('pvp:challenge', data => {
    const u = getUser(socket), target = findSameRoomPlayer(socket, data && data.targetId);
    if (!u || !target) return sendRoomError(socket, 'That player is not in your current lobby.');
    if ([...duels.values()].some(d => d.players.includes(socket.id) || d.players.includes(target.id))) return sendRoomError(socket, 'One of those players is already battling.');
    const id = randomUUID();
    pendingChallenges.set(id, { id, from: socket.id, to: target.id, roomKey: u.roomKey });
    io.to(target.id).emit('pvp:incoming', { id, from: publicPlayer(u) });
    socket.emit('pvp:notice', { message: `Challenge sent to ${target.name}.` });
  });

  socket.on('pvp:respond', data => {
    const challenge = pendingChallenges.get(data && data.id);
    if (!challenge || challenge.to !== socket.id) return;
    pendingChallenges.delete(challenge.id);
    const challenger = users.get(challenge.from), opponent = getUser(socket);
    if (!challenger || !opponent || challenger.roomKey !== opponent.roomKey) return sendRoomError(socket, 'The challenger is no longer available.');
    if (!data.accept) {
      io.to(challenge.from).emit('pvp:notice', { message: `${opponent.name} declined your challenge.` });
      return;
    }
    const fighter = u => {
      const p = u.profile && u.profile.activePet;
      const stats = p && p.stats ? p.stats : { maxHp: 100, atk: 20, def: 5 };
      return { name: u.name, pet: p ? p.name : 'Starter Pet', maxHp: stats.maxHp, hp: stats.maxHp, atk: stats.atk, def: stats.def, guarded: false, usedSpecial: false };
    };
    const id = randomUUID();
    const duel = { id, players: [challenger.id, opponent.id], fighters: { [challenger.id]: fighter(challenger), [opponent.id]: fighter(opponent) }, turn: challenger.id };
    duels.set(id, duel);
    for (const sid of duel.players) io.to(sid).emit('pvp:started', { duelId: id, yourTurn: sid === duel.turn, opponent: duel.players.find(x => x !== sid) === challenger.id ? challenger.name : opponent.name });
    emitDuelUpdate(duel, 'The duel begins!');
  });

  function emitDuelUpdate(duel, log) {
    for (const sid of duel.players) {
      const other = duel.players.find(x => x !== sid);
      const me = duel.fighters[sid], opp = duel.fighters[other];
      io.to(sid).emit('pvp:update', { duelId: duel.id, myName: me.name, opponentName: opp.name, myHp: me.hp, myMax: me.maxHp, opponentHp: opp.hp, opponentMax: opp.maxHp, yourTurn: duel.turn === sid, log });
    }
  }

  socket.on('pvp:leave', data => {
    const duel = duels.get(data && data.duelId);
    if (!duel || !duel.players.includes(socket.id)) return;
    const other = duel.players.find(id => id !== socket.id);
    io.to(other).emit('pvp:finished', { won: true, coins: 150, message: 'Your opponent left the duel. You win!' });
    io.to(socket.id).emit('pvp:finished', { won: false, coins: 0, message: 'You left the duel.' });
    duels.delete(duel.id);
  });

  socket.on('pvp:action', data => {
    const duel = duels.get(data && data.duelId);
    if (!duel || !duel.players.includes(socket.id) || duel.turn !== socket.id) return;
    const otherId = duel.players.find(x => x !== socket.id);
    const me = duel.fighters[socket.id], opp = duel.fighters[otherId];
    const move = ['attack', 'special', 'guard'].includes(data.move) ? data.move : 'attack';
    let log;
    if (move === 'guard') {
      me.guarded = true;
      log = `${me.name} is guarding the next hit.`;
    } else {
      const power = move === 'special' && !me.usedSpecial ? 1.55 : 1;
      if (move === 'special') me.usedSpecial = true;
      let damage = Math.max(1, Math.round(me.atk * power * (0.85 + Math.random() * 0.3) - opp.def * 0.22));
      if (opp.guarded) { damage = Math.max(1, Math.round(damage * 0.45)); opp.guarded = false; }
      opp.hp = Math.max(0, opp.hp - damage);
      log = `${me.name} used ${move === 'special' && power > 1 ? 'a special attack' : 'an attack'} for ${damage.toLocaleString()} damage!`;
    }
    if (opp.hp <= 0) {
      for (const sid of duel.players) io.to(sid).emit('pvp:finished', { won: sid === socket.id, coins: sid === socket.id ? 300 : 75, message: sid === socket.id ? 'Victory! You won the duel.' : 'You lost the duel. Keep training!' });
      duels.delete(duel.id);
      return;
    }
    duel.turn = otherId;
    emitDuelUpdate(duel, log);
  });

  socket.on('trade:invite', data => {
    const u = getUser(socket), target = findSameRoomPlayer(socket, data && data.targetId);
    if (!u || !target) return sendRoomError(socket, 'That player is not in your current lobby.');
    if (activeTrade.has(socket.id) || activeTrade.has(target.id)) return sendRoomError(socket, 'One of you is already in a trade.');
    const id = randomUUID();
    const trade = { id, players: [socket.id, target.id], status: 'pending', offers: {} };
    trades.set(id, trade); activeTrade.set(socket.id, id); activeTrade.set(target.id, id);
    io.to(target.id).emit('trade:incoming', { id, from: publicPlayer(u) });
    socket.emit('trade:notice', { message: `Trade request sent to ${target.name}.` });
  });

  socket.on('trade:respond', data => {
    const trade = trades.get(data && data.id);
    if (!trade || trade.status !== 'pending' || trade.players[1] !== socket.id) return;
    if (!data.accept) {
      const from = trade.players[0];
      io.to(from).emit('trade:cancelled', { message: 'Your trade request was declined.' });
      trades.delete(trade.id); trade.players.forEach(id => activeTrade.delete(id));
      return;
    }
    trade.status = 'active';
    for (const sid of trade.players) io.to(sid).emit('trade:started', { id: trade.id, partner: trade.players.find(x => x !== sid) });
    emitTradeState(trade);
  });

  function emitTradeState(trade) {
    for (const sid of trade.players) {
      const other = trade.players.find(x => x !== sid);
      const mine = trade.offers[sid]; const theirs = trade.offers[other];
      io.to(sid).emit('trade:offers', { mine: mine ? { name: mine.name, rarity: mine.rarity, level: mine.level, emoji: mine.emoji, elite: !!mine.elite } : null, theirs: theirs ? { name: theirs.name, rarity: theirs.rarity, level: theirs.level, emoji: theirs.emoji, elite: !!theirs.elite } : null, mineLocked: !!mine, theirsLocked: !!theirs });
    }
  }

  socket.on('trade:offer', data => {
    const trade = trades.get(data && data.id), u = getUser(socket);
    if (!trade || trade.status !== 'active' || !trade.players.includes(socket.id) || !u || trade.offers[socket.id]) return;
    const petId = safeNumber(data.petId, 1, 2_000_000_000, 0);
    const pet = u.profile.pets.find(p => p.id === petId && p.tradeable);
    if (!pet) return sendRoomError(socket, 'That pet cannot be traded. Choose a pet that is not on your battle team.');
    trade.offers[socket.id] = pet;
    emitTradeState(trade);
    if (trade.players.every(id => trade.offers[id])) {
      const [a, b] = trade.players;
      const userA = users.get(a), userB = users.get(b);
      if (!userA || !userB) return;
      const petA = trade.offers[a], petB = trade.offers[b];
      userA.profile.pets = userA.profile.pets.filter(p => p.id !== petA.id).concat({ ...petB, id: randomBytes(4).readUInt32BE(0) + 1 });
      userB.profile.pets = userB.profile.pets.filter(p => p.id !== petB.id).concat({ ...petA, id: randomBytes(4).readUInt32BE(0) + 1 });
      io.to(a).emit('trade:complete', { removePetId: petA.id, receivedPet: petB });
      io.to(b).emit('trade:complete', { removePetId: petB.id, receivedPet: petA });
      trades.delete(trade.id); trade.players.forEach(id => activeTrade.delete(id));
    }
  });

  socket.on('trade:cancel', data => {
    const trade = trades.get(data && data.id);
    if (!trade || !trade.players.includes(socket.id)) return;
    for (const sid of trade.players) io.to(sid).emit('trade:cancelled', { message: 'Trade cancelled.' });
    trades.delete(trade.id); trade.players.forEach(id => activeTrade.delete(id));
  });

  socket.on('disconnect', () => {
    cancelUserActivities(socket.id);
    const u = getUser(socket);
    if (u) {
      const room = rooms.get(u.roomKey);
      if (room) {
        room.members.delete(socket.id);
        emitPlayers(room);
        if (room.private && room.members.size === 0) rooms.delete(room.key);
      }
    }
    users.delete(socket.id);
  });
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log(`Battle Pets 2D Multiplayer running on ${port}`));
