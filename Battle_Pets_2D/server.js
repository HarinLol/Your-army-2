'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { randomBytes, randomUUID, randomInt } = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6, pingInterval: 25000, pingTimeout: 20000 });
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, game: 'Battle Pets 2D Multiplayer' }));
app.get('/api/status', (_req, res) => res.json({ online: users.size, publicPlayers: rooms.get('public').members.size }));

const rooms = new Map();
const users = new Map();
const pendingChallenges = new Map();
const duels = new Map();
const trades = new Map();
const activeTrade = new Map();
rooms.set('public', { key: 'public', private: false, code: null, members: new Set(), boss: null });

function cleanText(value, max = 22) {
  return String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
}
function safeNumber(value, min, max, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}
const SAFE_ENCHANTS = new Set(['strength1','strength2','strength3','defense1','defense2','defense3','health1','health2','health3','speed1','speed2','speed3','tanker','criticalBeast','overload','piercing']);
const SAFE_ABILITIES = new Set(['forcefield','meteor','rebirth','thunder','restoration','berserker']);
function safePet(p) {
  if (!p || typeof p !== 'object') return null;
  const species = String(p.species || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 40);
  if (!species) return null;
  const stats = p.stats && typeof p.stats === 'object' ? p.stats : {};
  const iv = p.iv && typeof p.iv === 'object' ? p.iv : {};
  const enchantId = String(p.enchant?.id || '');
  const enchant = SAFE_ENCHANTS.has(enchantId) ? {
    id: enchantId,
    type: String(p.enchant?.type || '').slice(0, 24),
    level: safeNumber(p.enchant?.level, 0, 3, 0),
    label: cleanText(p.enchant?.label || enchantId, 32),
    ...(p.enchant?.desc ? { desc: cleanText(p.enchant.desc, 160) } : {})
  } : null;
  const abilityId = String(p.ability || '');
  return {
    id: safeNumber(p.id, 1, 2_000_000_000, 0), species,
    name: cleanText(p.name || species, 32), emoji: cleanText(p.emoji || '🐾', 4),
    rarity: cleanText(p.rarity || 'common', 20), level: safeNumber(p.level, 1, 100, 1),
    xp: safeNumber(p.xp, 0, 1_000_000_000, 0), elite: !!p.elite, evolved: !!p.evolved, tradeable: !!p.tradeable,
    enchant, ability: SAFE_ABILITIES.has(abilityId) ? abilityId : null,
    iv: { hp: Math.max(.8, Math.min(1.2, Number(iv.hp) || 1)), atk: Math.max(.8, Math.min(1.2, Number(iv.atk) || 1)), def: Math.max(.8, Math.min(1.2, Number(iv.def) || 1)), spd: Math.max(.8, Math.min(1.2, Number(iv.spd) || 1)) },
    stats: {
      maxHp: safeNumber(stats.maxHp, 1, 1_000_000_000, 100),
      atk: safeNumber(stats.atk, 1, 1_000_000_000, 20),
      def: safeNumber(stats.def, 0, 1_000_000_000, 5),
      spd: safeNumber(stats.spd, 1, 1_000_000_000, 10)
    }
  };
}
function safeProfile(data) {
  data = data && typeof data === 'object' ? data : {};
  const pets = Array.isArray(data.pets) ? data.pets.slice(0, 150).map(safePet).filter(p => p && p.id) : [];
  const activePet = safePet(data.activePet) || pets[0] || null;
  const teamIds = Array.isArray(data.teamIds) ? [...new Set(data.teamIds.map(v => safeNumber(v, 1, 2_000_000_000, 0)).filter(Boolean))].slice(0, 3) : [];
  const equippedId = safeNumber(data.equippedId, 0, 2_000_000_000, activePet?.id || 0);
  return { pets, activePet, teamIds, equippedId, coins: safeNumber(data.coins, 0, 9_000_000_000_000, 0), gems: safeNumber(data.gems, 0, 9_000_000_000_000, 0) };
}
function getUser(socket) { return users.get(socket.id) || null; }
function roomOf(socket) { const u = getUser(socket); return u ? rooms.get(u.roomKey) : null; }
function roomPlayers(room) { return room ? [...room.members].map(id => users.get(id)).filter(Boolean) : []; }
function publicPlayer(u) {
  const p = u.profile?.activePet;
  return { id: u.id, name: u.name, pet: p ? { name: p.name, emoji: p.emoji, rarity: p.rarity, level: p.level, elite: p.elite } : null, petCount: u.profile?.pets.length || 0 };
}
function emitPlayers(room) { if (room) io.to(room.key).emit('players:update', roomPlayers(room).map(publicPlayer)); }
function moveToRoom(socket, room) {
  const u = getUser(socket); if (!u || !room) return;
  const old = rooms.get(u.roomKey);
  if (old) {
    old.members.delete(socket.id); socket.leave(old.key); emitPlayers(old);
    if (old.boss) {
      old.boss.turnOrder = old.boss.turnOrder.filter(id => id !== socket.id);
      delete old.boss.teams[socket.id];
      if (!old.boss.turnOrder.length) old.boss = null;
      else if (old.boss.turnOrder[old.boss.turnIndex] === socket.id) old.boss.turnIndex %= old.boss.turnOrder.length;
    }
    if (old.private && old.members.size === 0) rooms.delete(old.key);
  }
  u.roomKey = room.key; room.members.add(socket.id); socket.join(room.key);
  socket.emit('room:joined', { private: room.private, code: room.code, count: room.members.size });
  emitPlayers(room); emitCoopState(room);
}
function findSameRoomPlayer(socket, targetId) {
  const room = roomOf(socket);
  if (!room || typeof targetId !== 'string' || !room.members.has(targetId) || targetId === socket.id) return null;
  return users.get(targetId) || null;
}
function makeCode() { return randomBytes(3).toString('hex').toUpperCase(); }
function sendRoomError(socket, message) { socket.emit('mp:error', { message }); }
function uniquePetId(existing) {
  let id;
  do { id = randomInt(1, 2_000_000_000); } while (existing.has(id));
  existing.add(id); return id;
}
function teamForProfile(profile) {
  if (!profile) return [];
  const byId = new Map(profile.pets.map(p => [p.id, p]));
  let ids = profile.teamIds.filter(id => byId.has(id));
  if (profile.equippedId && byId.has(profile.equippedId)) ids = [profile.equippedId, ...ids.filter(id => id !== profile.equippedId)];
  if (!ids.length && profile.activePet) ids = [profile.activePet.id];
  return ids.slice(0, 3).map(id => byId.get(id)).filter(Boolean).map(p => ({
    id: p.id, species: p.species, name: p.name, emoji: p.emoji, rarity: p.rarity, level: p.level, elite: p.elite, evolved: p.evolved,
    maxHp: p.stats.maxHp, hp: p.stats.maxHp, atk: p.stats.atk, def: p.stats.def, spd: p.stats.spd
  }));
}
function aliveIndex(team, preferred = 0) {
  if (!team?.length) return -1;
  if (team[preferred] && team[preferred].hp > 0) return preferred;
  return team.findIndex(p => p.hp > 0);
}
function actionDamage(attacker, defender, multiplier = 1) {
  const crit = Math.random() < 0.12;
  const raw = attacker.atk * multiplier * (0.9 + Math.random() * 0.2) * (30 / (30 + Math.max(0, defender.def))) * 1.1;
  return { damage: Math.max(1, Math.round(raw * (crit ? 1.5 : 1))), crit };
}
function duelStateFor(duel, viewerId, action = null) {
  const otherId = duel.players.find(id => id !== viewerId);
  return {
    duelId: duel.id, yourTurn: duel.turn === viewerId,
    myName: users.get(viewerId)?.name || 'You', opponentName: users.get(otherId)?.name || 'Opponent',
    myTeam: duel.teams[viewerId], enemyTeam: duel.teams[otherId],
    myActiveIndex: duel.active[viewerId], enemyActiveIndex: duel.active[otherId],
    mySpecialCooldown: duel.cooldowns[viewerId] || 0,
    action
  };
}
function emitDuelUpdate(duel, action = null) {
  for (const sid of duel.players) io.to(sid).emit('pvp:update', duelStateFor(duel, sid, action));
}
function finishDuel(duel, winnerId, message) {
  for (const sid of duel.players) io.to(sid).emit('pvp:finished', { won: sid === winnerId, coins: sid === winnerId ? 300 : 75, message: message || (sid === winnerId ? 'Victory! You won the duel.' : 'You lost the duel. Keep training!') });
  duels.delete(duel.id);
}
function coopStateFor(room, viewerId, message = '', action = null) {
  const boss = room.boss;
  if (!boss) return { boss: null, message };
  const team = boss.teams[viewerId] || [];
  const turnId = boss.turnOrder[boss.turnIndex] || null;
  return {
    boss: { id: boss.id, name: boss.name, emoji: boss.emoji, hp: boss.hp, maxHp: boss.maxHp, players: boss.turnOrder.length, round: boss.round },
    myTeam: team, myActiveIndex: boss.active[viewerId] || 0,
    yourTurn: turnId === viewerId, turnName: users.get(turnId)?.name || 'Other player', round: boss.round,
    message, action
  };
}
function emitCoopState(room, message = '', action = null) {
  if (!room) return;
  for (const sid of room.members) io.to(sid).emit('coop:update', coopStateFor(room, sid, message, action));
}
function cancelTrade(trade, message) {
  if (!trade) return;
  for (const sid of trade.players) io.to(sid).emit('trade:cancelled', { message: message || 'Trade cancelled.' });
  trades.delete(trade.id); trade.players.forEach(id => activeTrade.delete(id));
}
function tradeOfferFor(trade, viewerId) {
  const otherId = trade.players.find(id => id !== viewerId);
  const mine = trade.offers[viewerId] || null, theirs = trade.offers[otherId] || null;
  const summary = offer => offer ? ({
    pets: offer.pets.map(p => ({ name: p.name, emoji: p.emoji, rarity: p.rarity, level: p.level, elite: p.elite })),
    coins: offer.coins, gems: offer.gems
  }) : null;
  return { id: trade.id, mine: summary(mine), theirs: summary(theirs), mineLocked: !!mine, theirsLocked: !!theirs, mineConfirmed: trade.confirmed.has(viewerId), theirsConfirmed: trade.confirmed.has(otherId), readyToConfirm: !!mine && !!theirs };
}
function emitTradeState(trade) { for (const sid of trade.players) io.to(sid).emit('trade:state', tradeOfferFor(trade, sid)); }
function completeTrade(trade) {
  const [a, b] = trade.players, ua = users.get(a), ub = users.get(b);
  if (!ua || !ub) return cancelTrade(trade, 'Trade cancelled because a player disconnected.');
  const oa = trade.offers[a], ob = trade.offers[b];
  if (!oa || !ob || ua.profile.coins < oa.coins || ua.profile.gems < oa.gems || ub.profile.coins < ob.coins || ub.profile.gems < ob.gems) return cancelTrade(trade, 'Trade cancelled because one player no longer has the offered currency.');
  const idsA = new Set(ua.profile.pets.map(p => p.id)), idsB = new Set(ub.profile.pets.map(p => p.id));
  ua.profile.pets = ua.profile.pets.filter(p => !oa.petIds.includes(p.id)).concat(ob.pets.map(p => ({ ...p, id: uniquePetId(idsA), tradeable: true })));
  ub.profile.pets = ub.profile.pets.filter(p => !ob.petIds.includes(p.id)).concat(oa.pets.map(p => ({ ...p, id: uniquePetId(idsB), tradeable: true })));
  ua.profile.coins += ob.coins - oa.coins; ua.profile.gems += ob.gems - oa.gems;
  ub.profile.coins += oa.coins - ob.coins; ub.profile.gems += oa.gems - ob.gems;
  io.to(a).emit('trade:complete', { removePetIds: oa.petIds, receivedPets: ob.pets, coinsDelta: ob.coins - oa.coins, gemsDelta: ob.gems - oa.gems });
  io.to(b).emit('trade:complete', { removePetIds: ob.petIds, receivedPets: oa.pets, coinsDelta: oa.coins - ob.coins, gemsDelta: oa.gems - ob.gems });
  trades.delete(trade.id); trade.players.forEach(id => activeTrade.delete(id));
  emitPlayers(rooms.get(ua.roomKey));
}

function cancelUserActivities(socketId) {
  for (const [id, c] of pendingChallenges) {
    if (c.from === socketId || c.to === socketId) {
      io.to(c.from).emit('pvp:notice', { message: 'Challenge cancelled because a player disconnected.' });
      io.to(c.to).emit('pvp:notice', { message: 'Challenge cancelled because a player disconnected.' });
      pendingChallenges.delete(id);
    }
  }
  for (const [id, duel] of duels) {
    if (duel.players.includes(socketId)) {
      const other = duel.players.find(p => p !== socketId);
      io.to(other).emit('pvp:finished', { won: true, coins: 150, message: 'Your opponent disconnected. You win!' });
      duels.delete(id);
    }
  }
  const tradeId = activeTrade.get(socketId);
  if (tradeId) cancelTrade(trades.get(tradeId), 'Trade cancelled because the other player disconnected.');
}

io.on('connection', socket => {
  socket.on('player:hello', data => {
    const name = cleanText(data && data.name, 18) || 'Player';
    users.set(socket.id, { id: socket.id, name, roomKey: 'public', profile: safeProfile({}) });
    moveToRoom(socket, rooms.get('public'));
    socket.emit('mp:ready', { id: socket.id });
  });
  socket.on('player:rename', data => { const u = getUser(socket); if (!u) return; u.name = cleanText(data && data.name, 18) || 'Player'; emitPlayers(roomOf(socket)); });
  socket.on('profile:update', data => { const u = getUser(socket); if (!u) return; u.profile = safeProfile(data || {}); emitPlayers(roomOf(socket)); });
  socket.on('room:public', () => { const u = getUser(socket); if (u) moveToRoom(socket, rooms.get('public')); });
  socket.on('room:create', () => {
    if (!getUser(socket)) return;
    let code = makeCode(); while (rooms.has('private:' + code)) code = makeCode();
    const room = { key: 'private:' + code, private: true, code, members: new Set(), boss: null };
    rooms.set(room.key, room); moveToRoom(socket, room);
  });
  socket.on('room:join', data => {
    if (!getUser(socket)) return;
    const code = cleanText(data && data.code, 6).toUpperCase(), room = rooms.get('private:' + code);
    if (!room || !room.private) return sendRoomError(socket, 'That private room code was not found. Ask your friend for a fresh code.');
    if (room.members.size >= 8) return sendRoomError(socket, 'That room is full (8 players maximum).');
    moveToRoom(socket, room);
  });

  // Turn-based co-op raid rendered through the same battle arena as wild encounters.
  socket.on('coop:state', () => { const room = roomOf(socket); if (room) socket.emit('coop:update', coopStateFor(room, socket.id)); });
  socket.on('coop:start', () => {
    const room = roomOf(socket); if (!room) return;
    if (room.boss && room.boss.hp > 0) return sendRoomError(socket, 'A co-op boss is already active!');
    const players = roomPlayers(room).filter(u => teamForProfile(u.profile).length);
    const dueling = new Set([...duels.values()].flatMap(d => d.players));
    if (players.some(u => dueling.has(u.id))) return sendRoomError(socket, 'Finish the current PvP duel before starting a co-op boss.');
    if (players.length < 2) return sendRoomError(socket, 'At least two players need a battle team to start co-op.')
    const teams = {}, active = {};
    players.forEach(u => { teams[u.id] = teamForProfile(u.profile); active[u.id] = aliveIndex(teams[u.id], 0); });
    const maxHp = 10000 + Math.max(0, players.length - 2) * 4500;
    room.boss = { id: randomUUID(), name: 'Ancient T-Rex', emoji: '🦖', species: 'rexy', hp: maxHp, maxHp, turnOrder: players.map(u => u.id), turnIndex: 0, teams, active, round: 1, cooldowns: {} };
    emitCoopState(room, 'The Ancient T-Rex appeared! Each player takes one turn per round.');
  });
  socket.on('coop:leave', () => {
    const room = roomOf(socket), boss = room && room.boss;
    if (!room || !boss || !Object.prototype.hasOwnProperty.call(boss.teams, socket.id)) return;
    boss.turnOrder = boss.turnOrder.filter(id => id !== socket.id);
    delete boss.teams[socket.id]; delete boss.active[socket.id]; delete boss.cooldowns[socket.id];
    if (!boss.turnOrder.length) room.boss = null;
    else boss.turnIndex %= boss.turnOrder.length;
    emitCoopState(room, 'A player left the co-op raid.');
  });
  socket.on('coop:action', data => {
    const room = roomOf(socket), boss = room && room.boss;
    if (!room || !boss || !boss.turnOrder.includes(socket.id)) return sendRoomError(socket, 'There is no active co-op boss.');
    if (boss.turnOrder[boss.turnIndex] !== socket.id) return sendRoomError(socket, 'Wait for your turn. The boss only allows one action per turn.');
    const team = boss.teams[socket.id], meIndex = aliveIndex(team, boss.active[socket.id]);
    if (meIndex < 0) return sendRoomError(socket, 'Your team has no pets able to battle.');
    boss.active[socket.id] = meIndex;
    const actor = team[meIndex], move = ['attack', 'special', 'switch'].includes(data && data.move) ? data.move : 'attack';
    let action = { type: move, actorId: socket.id, actorName: users.get(socket.id)?.name || 'Player', attackerIndex: meIndex };
    if (move === 'switch') {
      const next = aliveIndex(team, safeNumber(data && data.targetIndex, 0, team.length - 1, (meIndex + 1) % team.length));
      if (next < 0 || next === meIndex) return sendRoomError(socket, 'No other living teammate to switch to.');
      boss.active[socket.id] = next; action.switchedTo = next; action.message = team[next].name + ' entered the raid.';
    } else {
      let mult = 1;
      if (move === 'special') {
        if ((boss.cooldowns[socket.id] || 0) > 0) return sendRoomError(socket, 'Your special move is recharging.');
        mult = 1.7; boss.cooldowns[socket.id] = 2;
      } else if ((boss.cooldowns[socket.id] || 0) > 0) boss.cooldowns[socket.id]--;
      const result = actionDamage(actor, { def: 8 }, mult);
      boss.hp = Math.max(0, boss.hp - result.damage);
      action.damage = result.damage; action.crit = result.crit; action.message = actor.name + ' dealt ' + result.damage.toLocaleString() + ' damage to the boss.';
    }
    if (boss.hp <= 0) {
      const players = boss.turnOrder.slice(); room.boss = null;
      io.to(room.key).emit('coop:finished', { won: true, message: 'The Ancient T-Rex was defeated!' });
      for (const id of players) io.to(id).emit('coop:reward', { coins: 1500 + Math.max(0, players.length - 2) * 250, xp: 550 });
      emitCoopState(room, 'The co-op boss was defeated!'); return;
    }
    boss.turnIndex++;
    if (boss.turnIndex >= boss.turnOrder.length) {
      boss.turnIndex = 0;
      const hits = [];
      for (const id of boss.turnOrder) {
        const party = boss.teams[id]; let idx = aliveIndex(party, boss.active[id]);
        if (idx < 0) continue;
        const target = party[idx], damage = Math.max(5, Math.round((22 + boss.round * 2) * (30 / (30 + target.def))));
        target.hp = Math.max(0, target.hp - damage);
        if (target.hp <= 0) { const next = aliveIndex(party, idx + 1); if (next >= 0) boss.active[id] = next; }
        hits.push({ playerId: id, petIndex: idx, damage, defeated: target.hp <= 0 });
      }
      action.bossRoundHits = hits; boss.round++;
      const stillFighting = boss.turnOrder.filter(id => aliveIndex(boss.teams[id], boss.active[id]) >= 0);
      if (!stillFighting.length) {
        room.boss = null;
        io.to(room.key).emit('coop:finished', { won: false, message: 'Your teams were defeated. Train your pets and try again!' });
        emitCoopState(room, 'The raid ended in defeat.'); return;
      }
      boss.turnOrder = stillFighting;
    }
    emitCoopState(room, action.message, action);
  });

  // PvP: up to three pets per player, same arena and battle controls as wild battles.
  socket.on('pvp:challenge', data => {
    const u = getUser(socket), target = findSameRoomPlayer(socket, data && data.targetId);
    if (!u || !target) return sendRoomError(socket, 'That player is not in your current lobby.');
    const room = roomOf(socket);
    if (room && room.boss && (Object.prototype.hasOwnProperty.call(room.boss.teams, socket.id) || Object.prototype.hasOwnProperty.call(room.boss.teams, target.id))) return sendRoomError(socket, 'Finish or leave the co-op boss before starting PvP.');
    if (duels.size && [...duels.values()].some(d => d.players.includes(socket.id) || d.players.includes(target.id))) return sendRoomError(socket, 'One of those players is already battling.');
    if (!teamForProfile(u.profile).length || !teamForProfile(target.profile).length) return sendRoomError(socket, 'Both players need at least one pet on their battle team.');
    if ([...pendingChallenges.values()].some(c => c.from === socket.id || c.to === socket.id || c.from === target.id || c.to === target.id)) return sendRoomError(socket, 'One of those players already has a pending challenge.');
    const id = randomUUID(); pendingChallenges.set(id, { id, from: socket.id, to: target.id, roomKey: u.roomKey });
    io.to(target.id).emit('pvp:incoming', { id, from: publicPlayer(u) }); socket.emit('pvp:notice', { message: `Challenge sent to ${target.name}.` });
  });
  socket.on('pvp:respond', data => {
    const challenge = pendingChallenges.get(data && data.id);
    if (!challenge || challenge.to !== socket.id) return;
    pendingChallenges.delete(challenge.id);
    const challenger = users.get(challenge.from), opponent = getUser(socket);
    if (!challenger || !opponent || challenger.roomKey !== opponent.roomKey) return sendRoomError(socket, 'The challenger is no longer available.');
    if (!data.accept) { io.to(challenge.from).emit('pvp:notice', { message: `${opponent.name} declined your challenge.` }); return; }
    const teams = { [challenger.id]: teamForProfile(challenger.profile), [opponent.id]: teamForProfile(opponent.profile) };
    const id = randomUUID();
    const duel = { id, players: [challenger.id, opponent.id], teams, active: { [challenger.id]: 0, [opponent.id]: 0 }, cooldowns: { [challenger.id]: 0, [opponent.id]: 0 }, turn: challenger.id };
    duels.set(id, duel);
    for (const sid of duel.players) io.to(sid).emit('pvp:started', duelStateFor(duel, sid));
    emitDuelUpdate(duel);
  });
  socket.on('pvp:action', data => {
    const duel = duels.get(data && data.duelId);
    if (!duel || !duel.players.includes(socket.id)) return;
    if (duel.turn !== socket.id) return sendRoomError(socket, 'Wait for your turn.');
    const otherId = duel.players.find(id => id !== socket.id), mine = duel.teams[socket.id], theirs = duel.teams[otherId];
    const mineIndex = aliveIndex(mine, duel.active[socket.id]);
    if (mineIndex < 0) return finishDuel(duel, otherId);
    duel.active[socket.id] = mineIndex;
    const move = ['attack', 'special', 'switch'].includes(data && data.move) ? data.move : 'attack';
    const action = { type: move, attackerId: socket.id, targetId: otherId, attackerIndex: mineIndex };
    if (move === 'switch') {
      const requested = safeNumber(data && data.targetIndex, 0, mine.length - 1, (mineIndex + 1) % mine.length);
      const next = aliveIndex(mine, requested);
      if (next < 0 || next === mineIndex) return sendRoomError(socket, 'No other living teammate to switch to.');
      duel.active[socket.id] = next; action.switchedTo = next; action.message = mine[next].name + ' entered the battle!';
    } else {
      const targetIndex = safeNumber(data && data.targetIndex, 0, theirs.length - 1, duel.active[otherId]);
      if (!theirs[targetIndex] || theirs[targetIndex].hp <= 0) return sendRoomError(socket, 'That opponent pet has already fainted. Choose a living target.');
      duel.active[otherId] = targetIndex;
      const attacker = mine[mineIndex], defender = theirs[targetIndex];
      let mult = 1;
      if (move === 'special') {
        if ((duel.cooldowns[socket.id] || 0) > 0) return sendRoomError(socket, 'Your special move is recharging.');
        mult = 1.7; duel.cooldowns[socket.id] = 2;
      } else if ((duel.cooldowns[socket.id] || 0) > 0) duel.cooldowns[socket.id]--;
      const result = actionDamage(attacker, defender, mult);
      defender.hp = Math.max(0, defender.hp - result.damage);
      action.damage = result.damage; action.crit = result.crit; action.targetIndex = targetIndex;
      action.message = attacker.name + ' used ' + (move === 'special' ? 'a special skill' : 'Attack') + ' for ' + result.damage.toLocaleString() + ' damage' + (result.crit ? ' · CRITICAL!' : '') + '!';
      if (defender.hp <= 0) {
        action.defeated = true;
        const next = aliveIndex(theirs, targetIndex + 1);
        if (next >= 0) duel.active[otherId] = next;
        else { finishDuel(duel, socket.id); return; }
      }
    }
    duel.turn = otherId; emitDuelUpdate(duel, action);
  });
  socket.on('pvp:leave', data => {
    const duel = duels.get(data && data.duelId);
    if (!duel || !duel.players.includes(socket.id)) return;
    const other = duel.players.find(id => id !== socket.id);
    io.to(other).emit('pvp:finished', { won: true, coins: 150, message: 'Your opponent left the duel. You win!' });
    io.to(socket.id).emit('pvp:finished', { won: false, coins: 0, message: 'You left the duel.' }); duels.delete(duel.id);
  });

  // Trade revamp: up to six pets plus coins and gems; both players must review and confirm.
  socket.on('trade:invite', data => {
    const u = getUser(socket), target = findSameRoomPlayer(socket, data && data.targetId);
    if (!u || !target) return sendRoomError(socket, 'That player is not in your current lobby.');
    if (activeTrade.has(socket.id) || activeTrade.has(target.id)) return sendRoomError(socket, 'One of you is already in a trade.');
    const id = randomUUID(), trade = { id, players: [socket.id, target.id], status: 'pending', offers: {}, confirmed: new Set() };
    trades.set(id, trade); activeTrade.set(socket.id, id); activeTrade.set(target.id, id);
    io.to(target.id).emit('trade:incoming', { id, from: publicPlayer(u) }); socket.emit('trade:notice', { message: `Trade request sent to ${target.name}.` });
  });
  socket.on('trade:respond', data => {
    const trade = trades.get(data && data.id);
    if (!trade || trade.status !== 'pending' || trade.players[1] !== socket.id) return;
    if (!data.accept) { const from = trade.players[0]; io.to(from).emit('trade:cancelled', { message: 'Your trade request was declined.' }); trades.delete(trade.id); trade.players.forEach(id => activeTrade.delete(id)); return; }
    trade.status = 'active';
    for (const sid of trade.players) io.to(sid).emit('trade:started', { id: trade.id, partnerName: users.get(trade.players.find(x => x !== sid))?.name || 'Player' });
    emitTradeState(trade);
  });
  socket.on('trade:offer', data => {
    const trade = trades.get(data && data.id), u = getUser(socket);
    if (!trade || trade.status !== 'active' || !trade.players.includes(socket.id) || !u || trade.offers[socket.id]) return;
    const petIds = Array.isArray(data.petIds) ? [...new Set(data.petIds.map(id => safeNumber(id, 1, 2_000_000_000, 0)).filter(Boolean))].slice(0, 6) : [];
    const pets = petIds.map(id => u.profile.pets.find(p => p.id === id));
    if (pets.some(p => !p || !p.tradeable || p.id === u.profile.equippedId || u.profile.teamIds.includes(p.id))) return sendRoomError(socket, 'One or more selected pets are protected or unavailable.');
    const coins = safeNumber(data.coins, 0, 9_000_000_000_000, 0), gems = safeNumber(data.gems, 0, 9_000_000_000_000, 0);
    if (coins > u.profile.coins || gems > u.profile.gems) return sendRoomError(socket, 'You do not have enough coins or gems for that offer.');
    if (!pets.length && !coins && !gems) return sendRoomError(socket, 'Add at least one pet, coin, or gem to your offer.');
    trade.offers[socket.id] = { petIds, pets: pets.map(p => ({ ...p })), coins, gems };
    emitTradeState(trade);
  });
  socket.on('trade:confirm', data => {
    const trade = trades.get(data && data.id);
    if (!trade || trade.status !== 'active' || !trade.players.includes(socket.id) || trade.players.some(id => !trade.offers[id])) return;
    trade.confirmed.add(socket.id); emitTradeState(trade);
    if (trade.players.every(id => trade.confirmed.has(id))) completeTrade(trade);
  });
  socket.on('trade:cancel', data => {
    const trade = trades.get(data && data.id);
    if (trade && trade.players.includes(socket.id)) cancelTrade(trade, 'Trade cancelled. Nothing was exchanged.');
  });

  socket.on('disconnect', () => {
    cancelUserActivities(socket.id);
    const u = getUser(socket);
    if (u) {
      const room = rooms.get(u.roomKey);
      if (room) {
        room.members.delete(socket.id);
        if (room.boss) {
          room.boss.turnOrder = room.boss.turnOrder.filter(id => id !== socket.id);
          delete room.boss.teams[socket.id]; delete room.boss.active[socket.id]; delete room.boss.cooldowns[socket.id];
          if (!room.boss.turnOrder.length) room.boss = null;
          else room.boss.turnIndex %= room.boss.turnOrder.length;
          emitCoopState(room, 'A player disconnected. Raid turn order updated.');
        }
        emitPlayers(room); if (room.private && room.members.size === 0) rooms.delete(room.key);
      }
    }
    users.delete(socket.id);
  });
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log(`Battle Pets 2D Multiplayer running on ${port}`));
