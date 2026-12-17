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
// Stable browser identity lets a reconnect resume the previous lobby without
// creating duplicate player entries. This is session routing, not account auth.
const sessions = new Map();
const clientSockets = new Map();

// Signature powers are server-mapped by species. The browser cannot request a
// different power for a pet by editing its profile payload.
// Canonical pet definitions from the game build. PvP recomputes battle stats
// instead of trusting the browser-supplied stats object.
const SPECIES_CATALOG = Object.freeze({"bunny":{"name":"Bunny","emoji":"🐰","rarity":"common","hp":40,"atk":9,"def":5,"spd":8,"skill":{"name":"Hop Smash","type":"strike"}},"chick":{"name":"Chicky","emoji":"🐥","rarity":"common","hp":38,"atk":10,"def":4,"spd":9,"skill":{"name":"Peck Storm","type":"drain"}},"froggy":{"name":"Froggy","emoji":"🐸","rarity":"common","hp":44,"atk":8,"def":6,"spd":6,"skill":{"name":"Tongue Zap","type":"stun"}},"mousey":{"name":"Mousey","emoji":"🐭","rarity":"common","hp":36,"atk":9,"def":5,"spd":10,"skill":{"name":"Cheese Snack","type":"heal"}},"deer":{"name":"Fawn","emoji":"🦌","rarity":"uncommon","hp":46,"atk":11,"def":7,"spd":11,"skill":{"name":"Antler Dash","type":"strike"}},"raccoon":{"name":"Rascal","emoji":"🦝","rarity":"uncommon","hp":48,"atk":10,"def":8,"spd":9,"skill":{"name":"Trash Trick","type":"drain"}},"hedgehog":{"name":"Hedgie","emoji":"🦔","rarity":"uncommon","hp":52,"atk":10,"def":10,"spd":5,"skill":{"name":"Spiky Roll","type":"strike"}},"turtle":{"name":"Shelly","emoji":"🐢","rarity":"uncommon","hp":56,"atk":9,"def":12,"spd":4,"skill":{"name":"Shell Splash","type":"heal"}},"foxy":{"name":"Foxy","emoji":"🦊","rarity":"rare","hp":42,"atk":11,"def":5,"spd":10,"skill":{"name":"Flame Tail","type":"strike"}},"panda":{"name":"Pandy","emoji":"🐼","rarity":"rare","hp":50,"atk":9,"def":7,"spd":6,"skill":{"name":"Bamboo Bash","type":"stun"}},"kitty":{"name":"Kitty","emoji":"🐱","rarity":"rare","hp":40,"atk":11,"def":5,"spd":11,"skill":{"name":"Lucky Scratch","type":"drain"}},"penguin":{"name":"Pengu","emoji":"🐧","rarity":"rare","hp":46,"atk":10,"def":6,"spd":7,"skill":{"name":"Frost Slide","type":"stun"}},"otter":{"name":"Otter","emoji":"🦦","rarity":"rare","hp":48,"atk":12,"def":6,"spd":10,"skill":{"name":"River Rush","type":"drain"}},"bee":{"name":"Buzzy","emoji":"🐝","rarity":"rare","hp":38,"atk":13,"def":4,"spd":13,"skill":{"name":"Sting Storm","type":"strike"}},"koala":{"name":"Koala","emoji":"🐨","rarity":"rare","hp":52,"atk":10,"def":8,"spd":6,"skill":{"name":"Eucalyptus Nap","type":"heal"}},"slime":{"name":"Slime","emoji":"🟢","rarity":"rare","hp":46,"atk":10,"def":8,"spd":8,"skill":{"name":"Sticky Trap","type":"stun"}},"wolfy":{"name":"Wolfy","emoji":"🐺","rarity":"epic","hp":46,"atk":12,"def":6,"spd":11,"skill":{"name":"Moon Howl","type":"drain"}},"tiger":{"name":"Tigra","emoji":"🐯","rarity":"epic","hp":48,"atk":13,"def":6,"spd":9,"skill":{"name":"Thunder Claw","type":"strike"}},"octo":{"name":"Octo","emoji":"🐙","rarity":"epic","hp":50,"atk":11,"def":7,"spd":8,"skill":{"name":"Ink Cloud","type":"stun"}},"unicorn":{"name":"Unicorn","emoji":"🦄","rarity":"epic","hp":52,"atk":11,"def":7,"spd":10,"skill":{"name":"Rainbow Heal","type":"heal"}},"jellyfish":{"name":"Jellyfish","emoji":"🪼","rarity":"epic","hp":48,"atk":12,"def":7,"spd":11,"skill":{"name":"Electric Sting","type":"stun"}},"sharklet":{"name":"Sharklet","emoji":"🦈","rarity":"epic","hp":54,"atk":14,"def":7,"spd":10,"skill":{"name":"Fin Cutter","type":"strike"}},"dragon":{"name":"Dragon","emoji":"🐲","rarity":"legendary","hp":54,"atk":14,"def":7,"spd":9,"skill":{"name":"Inferno Blast","type":"strike"}},"phoenix":{"name":"Phoenix","emoji":"🦅","rarity":"legendary","hp":50,"atk":13,"def":6,"spd":12,"skill":{"name":"Rebirth Flame","type":"heal"}},"lion":{"name":"Leo","emoji":"🦁","rarity":"legendary","hp":56,"atk":13,"def":8,"spd":9,"skill":{"name":"Royal Roar","type":"stun"}},"rexy":{"name":"Rexy","emoji":"🦖","rarity":"legendary","hp":58,"atk":14,"def":7,"spd":8,"skill":{"name":"Mega Chomp","type":"drain"}},"seadrake":{"name":"Sea Drake","emoji":"🐉","rarity":"legendary","hp":60,"atk":15,"def":9,"spd":9,"skill":{"name":"Tidal Breath","type":"strike"}},"griffin":{"name":"Griffin","emoji":"🦅","rarity":"legendary","hp":56,"atk":15,"def":8,"spd":11,"skill":{"name":"Sky Dive","type":"strike"}},"leviathan":{"name":"Leviathan","emoji":"🐋","rarity":"mythic","hp":76,"atk":19,"def":13,"spd":10,"skill":{"name":"Abyssal Wave","type":"stun"}},"stormbird":{"name":"Stormbird","emoji":"🌩️","rarity":"mythic","hp":68,"atk":21,"def":9,"spd":16,"skill":{"name":"Storm Breaker","type":"strike"}},"goldfish":{"name":"Golden Koi","emoji":"🐠","rarity":"goldy","hp":82,"atk":20,"def":15,"spd":14,"skill":{"name":"Golden Current","type":"drain"}},"sunlion":{"name":"Sun Lion","emoji":"🦁","rarity":"goldy","hp":86,"atk":23,"def":14,"spd":12,"skill":{"name":"Solar Roar","type":"stun"}},"emeraldturtle":{"name":"Emerald Turtle","emoji":"🐢","rarity":"emerald","hp":104,"atk":22,"def":23,"spd":8,"skill":{"name":"Jade Fortress","type":"heal"}},"jadefox":{"name":"Jade Fox","emoji":"🦊","rarity":"emerald","hp":88,"atk":26,"def":15,"spd":19,"skill":{"name":"Emerald Fang","type":"drain"}},"galaxywhale":{"name":"Galaxy Whale","emoji":"🐳","rarity":"celestial","hp":132,"atk":30,"def":26,"spd":15,"skill":{"name":"Cosmic Tide","type":"stun"}},"stardragon":{"name":"Star Dragon","emoji":"🐲","rarity":"celestial","hp":118,"atk":34,"def":20,"spd":23,"skill":{"name":"Supernova","type":"strike"}},"frostfang":{"name":"Frostfang","emoji":"🐺","rarity":"mythic","hp":74,"atk":22,"def":11,"spd":17,"skill":{"name":"Glacier Bite","type":"stun"}},"magmagolem":{"name":"Magma Golem","emoji":"🗿","rarity":"mythic","hp":92,"atk":24,"def":18,"spd":7,"skill":{"name":"Lava Slam","type":"strike"}},"auroraserpent":{"name":"Aurora Serpent","emoji":"🐍","rarity":"goldy","hp":94,"atk":27,"def":19,"spd":18,"skill":{"name":"Aurora Coil","type":"stun"}},"tempestroc":{"name":"Tempest Roc","emoji":"🦅","rarity":"goldy","hp":88,"atk":31,"def":15,"spd":25,"skill":{"name":"Thunder Dive","type":"strike"}},"emeraldphoenix":{"name":"Emerald Phoenix","emoji":"🦅","rarity":"emerald","hp":112,"atk":30,"def":20,"spd":24,"skill":{"name":"Verdant Rebirth","type":"heal"}},"jadebehemoth":{"name":"Jade Behemoth","emoji":"🦏","rarity":"emerald","hp":138,"atk":29,"def":30,"spd":8,"skill":{"name":"Emerald Quake","type":"stun"}},"eclipsepegasus":{"name":"Eclipse Pegasus","emoji":"🪽","rarity":"celestial","hp":128,"atk":39,"def":24,"spd":31,"skill":{"name":"Eclipse Rush","type":"strike"}},"nebulakitsune":{"name":"Nebula Kitsune","emoji":"🦊","rarity":"celestial","hp":140,"atk":40,"def":29,"spd":34,"skill":{"name":"Nebula Mirage","type":"drain"}},"twinflaredragon":{"name":"Twinflare Dragon","emoji":"🐉","rarity":"ultimate","hp":190,"atk":62,"def":40,"spd":42,"skill":{"name":"Dual Nova","type":"strike"}},"infernosovereign":{"name":"Inferno Sovereign","emoji":"🔥","rarity":"ultimate","hp":205,"atk":68,"def":43,"spd":36,"skill":{"name":"Inferno Roar","type":"strike"}},"astralsummoner":{"name":"Astral Summoner","emoji":"🌌","rarity":"ultimate","hp":198,"atk":59,"def":46,"spd":39,"skill":{"name":"Astral Pulse","type":"stun"}},"chronoshade":{"name":"Chronoshade","emoji":"⏳","rarity":"ultimate","hp":210,"atk":64,"def":48,"spd":44,"skill":{"name":"Time Lock","type":"stun"}},"cerberus":{"name":"Cerberus","emoji":"🐺","rarity":"secret","hp":230,"atk":70,"def":55,"spd":40,"skill":{"name":"Threefold Howl","type":"stun"}},"voidaegis":{"name":"Void Aegis","emoji":"🛡️","rarity":"secret","hp":252,"atk":65,"def":72,"spd":31,"skill":{"name":"Eternal Guard","type":"heal"}}});
const RARITY_MULTIPLIER = Object.freeze({common:1,uncommon:1.12,rare:1.28,epic:1.58,legendary:2,mythic:2.75,goldy:3.55,emerald:4.55,celestial:5.9,ultimate:8.1,secret:11});
const SIGNATURE_POWER_BY_SPECIES = Object.freeze({
  twinflaredragon: 'twinflareStrike',
  infernosovereign: 'fireBreath',
  astralsummoner: 'celestialCall',
  chronoshade: 'timeLockClone',
  cerberus: 'cerberusWrath',
  voidaegis: 'voidAegis'
});
const SIGNATURE_POWER_COOLDOWNS = Object.freeze({
  fireBreath: 8, celestialCall: 10, twinflareStrike: 10,
  voidAegis: 8, cerberusWrath: 10, timeLockClone: 12
});
const PVP_ABILITIES = Object.freeze({
  forcefield: 10, meteor: 8, rebirth: 12, thunder: 10, restoration: 9,
  berserker: 8, armorbreak: 7, shatter: 8
});
const CELESTIAL_ATTACK_BASE = Object.freeze({
  galaxywhale: 30, stardragon: 34, eclipsepegasus: 39, nebulakitsune: 40
});
const PVP_TURN_TIMEOUT_MS = 60_000;
rooms.set('public', { key: 'public', private: false, code: null, members: new Set(), boss: null });

function cleanText(value, max = 22) {
  return String(value ?? '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
}
function safeNumber(value, min, max, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : fallback;
}
function calculateCanonicalPetStats(species, level, elite, evolved, enchantId, iv) {
  const meta = SPECIES_CATALOG[species];
  if (!meta) return null;
  const mult = RARITY_MULTIPLIER[meta.rarity] || 1;
  const boost = elite ? 1.2 : 1;
  const out = {
    maxHp: Math.round((meta.hp + level * 7) * mult * iv.hp * boost),
    atk: Math.round((meta.atk + level * 1.8) * mult * iv.atk * boost),
    def: Math.round((meta.def + level * 1.2) * mult * iv.def * boost),
    spd: Math.round((meta.spd + level * 0.8) * mult * iv.spd * boost)
  };
  const match = /^(strength|defense|health|speed)([123])$/.exec(enchantId || '');
  if (match) {
    const stat = match[1] === 'health' ? 'maxHp' : match[1] === 'strength' ? 'atk' : match[1] === 'defense' ? 'def' : 'spd';
    out[stat] = Math.round(out[stat] * (1 + Number(match[2]) * 0.1));
  } else if (enchantId === 'tanker') out.def = Math.round(out.def * 1.5);
  else if (enchantId === 'criticalBeast') out.atk = Math.round(out.atk * 1.2);
  else if (enchantId === 'overload') { for (const key of Object.keys(out)) out[key] = Math.round(out[key] * 1.2); }
  if (evolved) for (const key of Object.keys(out)) out[key] = Math.round(out[key] * 1.35);
  return out;
}
function safePet(p) {
  if (!p || typeof p !== 'object') return null;
  const species = String(p.species || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 40);
  if (!species) return null;
  const stats = p.stats && typeof p.stats === 'object' ? p.stats : {};
  const meta = SPECIES_CATALOG[species] || null;
  const ivRaw = p.iv && typeof p.iv === 'object' ? p.iv : {};
  const iv = { hp: Math.max(.8, Math.min(1.2, Number(ivRaw.hp) || 1)), atk: Math.max(.8, Math.min(1.2, Number(ivRaw.atk) || 1)), def: Math.max(.8, Math.min(1.2, Number(ivRaw.def) || 1)), spd: Math.max(.8, Math.min(1.2, Number(ivRaw.spd) || 1)) };
  const enchantId = String(p.enchant && p.enchant.id || '');
  const allowedEnchants = new Set([
    'strength1','strength2','strength3','defense1','defense2','defense3',
    'health1','health2','health3','speed1','speed2','speed3',
    'tanker','criticalBeast','overload','piercing'
  ]);
  const abilityId = String(p.ability || '');
  const allowedAbilities = new Set(['forcefield','meteor','rebirth','thunder','restoration','berserker','armorbreak','shatter']);
  const rawSkill = meta?.skill || (p.skill && typeof p.skill === 'object' ? p.skill : {});
  const allowedSkillTypes = new Set(['strike','drain','heal','stun']);
  const skill = { name: cleanText(rawSkill.name || 'Special', 32), type: allowedSkillTypes.has(String(rawSkill.type || '')) ? String(rawSkill.type) : 'strike' };
  const level = safeNumber(p.level, 1, 100, 1), elite = !!p.elite, evolved = !!p.evolved;
  const canonicalStats = calculateCanonicalPetStats(species, level, elite, evolved, enchantId, iv);
  return {
    id: safeNumber(p.id, 1, 2_000_000_000, 0), species,
    name: cleanText(meta?.name || p.name || species, 32), emoji: cleanText(meta?.emoji || p.emoji || '🐾', 4),
    rarity: cleanText(meta?.rarity || p.rarity || 'common', 20), level,
    xp: safeNumber(p.xp, 0, 1_000_000_000, 0), elite, evolved,
    enchant: allowedEnchants.has(enchantId) ? { id: enchantId } : null,
    ability: allowedAbilities.has(abilityId) ? abilityId : null,
    skill, power: SIGNATURE_POWER_BY_SPECIES[species] || null, tradeable: !!p.tradeable,
    iv,
    stats: canonicalStats || {
      maxHp: safeNumber(stats.maxHp, 1, 1_000_000, 100),
      atk: safeNumber(stats.atk, 1, 100_000, 20),
      def: safeNumber(stats.def, 0, 100_000, 5),
      spd: safeNumber(stats.spd, 1, 100_000, 10)
    }
  };
}
function safeProfile(data) {
  data = data && typeof data === 'object' ? data : {};
  const petMap = new Map();
  if (Array.isArray(data.pets)) {
    for (const raw of data.pets.slice(0, 150)) {
      const pet = safePet(raw);
      if (pet && pet.id && !petMap.has(pet.id)) petMap.set(pet.id, pet);
    }
  }
  const pets = [...petMap.values()];
  const activePet = safePet(data.activePet) || pets[0] || null;
  const unlockedSlots = safeNumber(data.unlockedSlots, 1, 3, 1);
  const teamIds = Array.isArray(data.teamIds) ? [...new Set(data.teamIds.map(v => safeNumber(v, 1, 2_000_000_000, 0)).filter(Boolean))].slice(0, unlockedSlots) : [];
  const knownSpecies = Array.isArray(data.knownSpecies) ? [...new Set(data.knownSpecies.map(v => String(v).replace(/[^a-z0-9_-]/gi, '').slice(0, 40)).filter(Boolean))].slice(0, 300) : [];
  const equippedId = safeNumber(data.equippedId, 0, 2_000_000_000, activePet?.id || 0);
  return { pets, activePet, teamIds, unlockedSlots, knownSpecies, equippedId, coins: safeNumber(data.coins, 0, 9_000_000_000_000, 0), gems: safeNumber(data.gems, 0, 9_000_000_000_000, 0) };
}
function getUser(socket) { return users.get(socket.id) || null; }
function roomOf(socket) { const u = getUser(socket); return u ? rooms.get(u.roomKey) : null; }
function roomPlayers(room) { return room ? [...room.members].map(id => users.get(id)).filter(Boolean) : []; }
function publicPlayer(u) {
  const p = u.profile?.activePet;
  return { id: u.id, name: u.name, pet: p ? { name: p.name, emoji: p.emoji, rarity: p.rarity, level: p.level, elite: p.elite, evolved: p.evolved } : null, petCount: u.profile?.pets.length || 0 };
}
function emitPlayers(room) { if (room) io.to(room.key).emit('players:update', roomPlayers(room).map(publicPlayer)); }
function moveToRoom(socket, room) {
  const u = getUser(socket); if (!u || !room) return;
  const old = rooms.get(u.roomKey);
  if (old && old.key === room.key) {
    sessions.set(u.clientId, { roomKey: room.key, name: u.name });
    socket.emit('room:joined', { private: room.private, code: room.code, count: room.members.size });
    emitPlayers(room); emitCoopState(room); return;
  }
  if (old) {
    cancelActivitiesForMove(socket.id);
    removePlayerFromRaid(old, socket.id, 'A player changed lobbies. Raid turn order updated.', true);
    old.members.delete(socket.id); socket.leave(old.key); emitPlayers(old);
    if (old.private && old.members.size === 0) rooms.delete(old.key);
  }
  u.roomKey = room.key; room.members.add(socket.id); socket.join(room.key);
  sessions.set(u.clientId, { roomKey: room.key, name: u.name });
  socket.emit('room:joined', { private: room.private, code: room.code, count: room.members.size });
  emitPlayers(room); emitCoopState(room);
}
function findSameRoomPlayer(socket, targetId) {
  const room = roomOf(socket);
  if (!room || typeof targetId !== 'string' || !room.members.has(targetId) || targetId === socket.id) return null;
  return users.get(targetId) || null;
}
function makeCode() { return randomBytes(3).toString('hex').toUpperCase(); }
function cleanClientId(value) { return String(value ?? '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 100); }
function stopTimer(item) { if (item && item.timer) { clearTimeout(item.timer); item.timer = null; } }
function sendRoomError(socket, message) { socket.emit('mp:error', { message }); }
function inDuel(playerId) { return [...duels.values()].some(d => d.players.includes(playerId)); }
function inRaid(playerId) {
  const u = users.get(playerId), room = u && rooms.get(u.roomKey);
  return !!(room && room.boss && room.boss.turnOrder.includes(playerId));
}
function removePlayerFromRaid(room, playerId, message = 'A player left the co-op raid.', forfeitReward = false) {
  const boss = room && room.boss;
  if (!boss) return false;
  if (forfeitReward && boss.rewardEligible) boss.rewardEligible.delete(playerId);
  if (!boss.turnOrder.includes(playerId)) { if (forfeitReward) emitCoopState(room, message); return false; }
  const currentTurnId = boss.turnOrder[boss.turnIndex] || null;
  boss.turnOrder = boss.turnOrder.filter(id => id !== playerId);
  delete boss.teams[playerId]; delete boss.active[playerId]; delete boss.cooldowns[playerId];
  if (!boss.turnOrder.length) room.boss = null;
  else {
    const preservedIndex = currentTurnId && currentTurnId !== playerId ? boss.turnOrder.indexOf(currentTurnId) : -1;
    boss.turnIndex = preservedIndex >= 0 ? preservedIndex : boss.turnIndex % boss.turnOrder.length;
  }
  emitCoopState(room, message);
  return true;
}
function cancelActivitiesForMove(playerId) {
  for (const [id, challenge] of pendingChallenges) {
    if (challenge.from === playerId || challenge.to === playerId) {
      stopTimer(challenge); pendingChallenges.delete(id);
      for (const sid of challenge.players || [challenge.from, challenge.to]) io.to(sid).emit('pvp:cancelled', { id, message: 'Challenge cancelled because a player changed lobbies.' });
    }
  }
  const tradeId = activeTrade.get(playerId);
  if (tradeId) cancelTrade(trades.get(tradeId), 'Trade cancelled because a player changed lobbies.');
  for (const duel of [...duels.values()]) {
    if (duel.players.includes(playerId)) {
      const other = duel.players.find(id => id !== playerId);
      finishDuel(duel, other, 'Your opponent changed lobbies. You win!');
    }
  }
}
function uniquePetId(existing) {
  let id;
  do { id = randomInt(1, 2_000_000_000); } while (existing.has(id));
  existing.add(id); return id;
}
function teamForProfile(profile) {
  if (!profile) return [];
  const byId = new Map(profile.pets.map(p => [p.id, p]));
  // Only species present in this server build can enter a PvP match. Unknown
  // client-defined species must never gain a battle slot using submitted stats.
  let ids = profile.teamIds.filter(id => byId.has(id) && !!SPECIES_CATALOG[byId.get(id).species]);
  if (ids.length && profile.equippedId && ids.includes(profile.equippedId)) ids = [profile.equippedId, ...ids.filter(id => id !== profile.equippedId)];
  if (!ids.length && profile.equippedId && byId.has(profile.equippedId) && SPECIES_CATALOG[byId.get(profile.equippedId).species]) ids = [profile.equippedId];
  if (!ids.length && profile.activePet && byId.has(profile.activePet.id) && SPECIES_CATALOG[byId.get(profile.activePet.id).species]) ids = [profile.activePet.id];
  return ids.slice(0, 3).map(id => byId.get(id)).filter(Boolean).map(p => {
    const base = { maxHp: p.stats.maxHp, atk: p.stats.atk, def: p.stats.def, spd: p.stats.spd };
    return {
      id: p.id, species: p.species, name: p.name, emoji: p.emoji, rarity: p.rarity, level: p.level, elite: p.elite,
      evolved: p.evolved, enchant: p.enchant, ability: p.ability || null, skill: p.skill || { name: 'Special', type: 'strike' }, power: p.power || null,
      maxHp: base.maxHp, hp: base.maxHp, atk: base.atk, def: base.def, spd: base.spd,
      cd: 0, specialCdFresh: false, powerCd: 0, powerCdFresh: false, abilityCd: 0, abilityCdFresh: false,
      stunTurns: 0, defBreakTurns: 0, defBreakFresh: false, defBreakPct: 0,
      signatureBuffTurns: 0, signatureBuffFresh: false, signatureBuffType: null, berserkerTurns: 0, berserkerFresh: false,
      overloadMeter: 0, overloadTurns: 0, overloadFresh: false,
      barrierTurns: 0, barrierFresh: false,
      base: { ...base }
    };
  });
}

function aliveIndex(team, preferred = 0) {
  if (!team?.length) return -1;
  if (team[preferred] && team[preferred].hp > 0) return preferred;
  return team.findIndex(p => p.hp > 0);
}
function syncDuelBuffStats(fighter) {
  if (!fighter || !fighter.base) return;
  const all = fighter.signatureBuffTurns > 0 && fighter.signatureBuffType === 'all' ? 3 : 1;
  const defense = fighter.signatureBuffTurns > 0 && fighter.signatureBuffType === 'defense' ? 1.5 : 1;
  const berserker = fighter.berserkerTurns > 0 ? 3 : 1;
  const berserkerDefense = fighter.berserkerTurns > 0 ? 0.5 : 1;
  const overload = fighter.overloadTurns > 0 ? 2 : 1;
  fighter.maxHp = Math.max(1, Math.round(fighter.base.maxHp * all * overload));
  fighter.atk = Math.max(1, Math.round(fighter.base.atk * all * berserker * overload));
  fighter.def = Math.max(1, Math.round(fighter.base.def * all * defense * berserkerDefense * overload));
  fighter.spd = Math.max(1, Math.round(fighter.base.spd * all * overload));
}
function gainDuelOverload(fighter, amount = 20) {
  if (!fighter || fighter.enchant?.id !== 'overload' || fighter.overloadTurns > 0) return;
  fighter.overloadMeter = Math.min(100, (fighter.overloadMeter || 0) + amount);
  if (fighter.overloadMeter >= 100) {
    const oldMax = fighter.maxHp;
    fighter.overloadMeter = 0;
    fighter.overloadTurns = 5;
    fighter.overloadFresh = true;
    syncDuelBuffStats(fighter);
    if (fighter.maxHp > oldMax) fighter.hp = Math.min(fighter.maxHp, Math.round(fighter.hp * fighter.maxHp / oldMax));
    fighter.overloadActivated = true;
  }
}
function actionDamage(attacker, defender, multiplier = 1) {
  if ((defender.barrierTurns || 0) > 0) return { damage: 0, crit: false, blocked: true };
  const critChance = attacker.enchant?.id === 'criticalBeast' ? 0.2 : 0.1;
  const crit = Math.random() < critChance;
  const pierce = attacker.enchant?.id === 'piercing' ? 0.25 : 0;
  const effectiveDef = Math.max(1, Math.round(Math.max(0, defender.def || 0) * (1 - Math.max(0, Math.min(0.8, defender.defBreakPct || 0))) * (1 - pierce)));
  const raw = attacker.atk * multiplier * (0.9 + Math.random() * 0.2) * (30 / (30 + effectiveDef)) * 1.1;
  const damage = Math.max(1, Math.round(raw * (crit ? 1.5 : 1)));
  gainDuelOverload(attacker, 20);
  gainDuelOverload(defender, 20);
  return { damage, crit };
}
function tickDuelFighter(fighter) {
  if (!fighter) return;
  if (fighter.specialCdFresh) fighter.specialCdFresh = false;
  else if (fighter.cd > 0) fighter.cd--;
  if (fighter.powerCdFresh) fighter.powerCdFresh = false;
  else if (fighter.powerCd > 0) fighter.powerCd--;
  if (fighter.abilityCdFresh) fighter.abilityCdFresh = false;
  else if (fighter.abilityCd > 0) fighter.abilityCd--;
  if (fighter.barrierTurns > 0) {
    if (fighter.barrierFresh) fighter.barrierFresh = false;
    else fighter.barrierTurns--;
  }
  if (fighter.berserkerTurns > 0) {
    if (fighter.berserkerFresh) fighter.berserkerFresh = false;
    else fighter.berserkerTurns--;
  }
  if (fighter.signatureBuffTurns > 0) {
    if (fighter.signatureBuffFresh) fighter.signatureBuffFresh = false;
    else if (--fighter.signatureBuffTurns <= 0) fighter.signatureBuffType = null;
  }
  if (fighter.overloadTurns > 0) {
    if (fighter.overloadFresh) fighter.overloadFresh = false;
    else fighter.overloadTurns--;
  }
  if (fighter.defBreakTurns > 0) {
    if (fighter.defBreakFresh) fighter.defBreakFresh = false;
    else if (--fighter.defBreakTurns <= 0) fighter.defBreakPct = 0;
  }
  const oldMax = fighter.maxHp;
  syncDuelBuffStats(fighter);
  if (fighter.maxHp < oldMax) fighter.hp = Math.min(fighter.hp, fighter.maxHp);
}
function applyDuelDefenseBreak(target, pct, turns) {
  if (!target || target.hp <= 0) return;
  if (pct >= (target.defBreakPct || 0)) { target.defBreakPct = pct; target.defBreakTurns = turns; target.defBreakFresh = false; }
  else target.defBreakTurns = Math.max(target.defBreakTurns || 0, turns);
}
function tickDuelTeam(team) {
  (team || []).forEach(tickDuelFighter);
}
function tickDuelBarriers(team) {
  (team || []).forEach(f => { if (f && f.barrierTurns > 0) { if (f.barrierFresh) f.barrierFresh = false; else f.barrierTurns--; } });
}
function makeDuelShadow(attacker) {
  const maxHp = Math.max(1, Math.round(attacker.maxHp * 0.5));
  return {
    name: attacker.name + ' Shadow Copy', species: 'chronoshade', level: attacker.level,
    maxHp, hp: Math.max(1, Math.round(attacker.hp * 0.5)),
    atk: Math.max(1, Math.round(attacker.atk * 0.5)), def: Math.max(1, Math.round(attacker.def * 0.5)),
    spd: Math.max(1, Math.round(attacker.spd * 0.5)), turns: 0, fresh: true
  };
}
function armDuelTurnTimer(duel) {
  if (!duel || !duels.has(duel.id)) return;
  if (duel.turnTimer) clearTimeout(duel.turnTimer);
  const expectedTurn = duel.turn;
  duel.turnTimer = setTimeout(() => {
    if (!duels.has(duel.id) || duel.turn !== expectedTurn) return;
    const winner = duel.players.find(id => id !== expectedTurn);
    finishDuel(duel, winner, 'Your opponent ran out of time and forfeited the duel.');
  }, PVP_TURN_TIMEOUT_MS);
  duel.turnTimer.unref?.();
}
function duelStateFor(duel, viewerId, action = null) {
  const otherId = duel.players.find(id => id !== viewerId);
  const mine = duel.teams[viewerId] || [], theirs = duel.teams[otherId] || [];
  const myIndex = duel.active[viewerId] || 0, enemyIndex = duel.active[otherId] || 0;
  return {
    duelId: duel.id, yourTurn: duel.turn === viewerId,
    myName: users.get(viewerId)?.name || 'You', opponentName: users.get(otherId)?.name || 'Opponent',
    myTeam: mine, enemyTeam: theirs,
    myActiveIndex: myIndex, enemyActiveIndex: enemyIndex,
    mySpecialCooldown: mine[myIndex]?.cd || 0, myPowerCooldown: mine[myIndex]?.powerCd || 0, myAbilityCooldown: mine[myIndex]?.abilityCd || 0,
    myShadow: duel.shadows?.[viewerId] || null, enemyShadow: duel.shadows?.[otherId] || null,
    myTeamStunTurns: duel.teamStunTurns?.[viewerId] || 0,
    enemyTeamStunTurns: duel.teamStunTurns?.[otherId] || 0,
    turnTimeMs: PVP_TURN_TIMEOUT_MS,
    action
  };
}
function emitDuelUpdate(duel, action = null) {
  for (const sid of duel.players) io.to(sid).emit('pvp:update', duelStateFor(duel, sid, action));
  armDuelTurnTimer(duel);
}
function finishDuel(duel, winnerId, message) {
  if (!duel || !duels.has(duel.id)) return;
  if (duel.turnTimer) clearTimeout(duel.turnTimer);
  duels.delete(duel.id);
  for (const sid of duel.players) io.to(sid).emit('pvp:finished', { won: sid === winnerId, coins: sid === winnerId ? 300 : 75, message: message || (sid === winnerId ? 'Victory! You won the duel.' : 'You lost the duel. Keep training!') });
}
function consumeDuelTurn(duel, actorId, action) {
  const otherId = duel.players.find(id => id !== actorId);
  tickDuelTeam(duel.teams[actorId]);
  tickDuelBarriers(duel.teams[otherId]);
  if (!otherId) { finishDuel(duel, actorId); return; }
  const otherTeam = duel.teams[otherId] || [];
  const activeIndex = aliveIndex(otherTeam, duel.active[otherId] || 0);
  if (activeIndex < 0) { finishDuel(duel, actorId); return; }
  duel.active[otherId] = activeIndex;
  if ((duel.teamStunTurns[otherId] || 0) > 0) {
    tickDuelTeam(otherTeam);
    duel.teamStunTurns[otherId]--;
    action.skippedPlayerId = otherId; action.skipReason = 'Time Lock';
    action.stunRemaining = duel.teamStunTurns[otherId];
    action.message = (action.message ? action.message + ' ' : '') + (users.get(otherId)?.name || 'Your opponent') + ' is trapped by Time Lock and loses this turn!';
    duel.turn = actorId;
  } else if ((otherTeam[activeIndex].stunTurns || 0) > 0) {
    tickDuelTeam(otherTeam);
    otherTeam[activeIndex].stunTurns--;
    action.skippedPlayerId = otherId; action.skipReason = 'Stunned';
    action.message = (action.message ? action.message + ' ' : '') + (users.get(otherId)?.name || 'Your opponent') + ' is stunned and loses this turn!';
    duel.turn = actorId;
  } else duel.turn = otherId;
  emitDuelUpdate(duel, action);
}
function runDuelShadowTurn(duel, ownerId, action) {
  const shadow = duel.shadows?.[ownerId];
  if (!shadow || shadow.hp <= 0) return null;
  if (shadow.fresh) { shadow.fresh = false; return null; }
  shadow.turns = (shadow.turns || 0) + 1;
  if (shadow.turns < 3) return null;
  shadow.turns = 0;
  const otherId = duel.players.find(id => id !== ownerId), otherTeam = duel.teams[otherId] || [];
  const targetIndex = aliveIndex(otherTeam, duel.active[otherId] || 0);
  if (targetIndex < 0) return ownerId;
  duel.active[otherId] = targetIndex;
  const target = otherTeam[targetIndex], hit = actionDamage(shadow, target, 1);
  target.hp = Math.max(0, target.hp - hit.damage);
  action.shadowHit = { damage: hit.damage, crit: hit.crit, targetIndex, defeated: target.hp <= 0 };
  if (target.hp <= 0) {
    const next = aliveIndex(otherTeam, targetIndex + 1);
    if (next >= 0) duel.active[otherId] = next;
    else return ownerId;
  }
  return null;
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
  stopTimer(trade);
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
  if (!oa || !ob || ua.roomKey !== ub.roomKey) return cancelTrade(trade, 'Trade cancelled because the players are no longer in the same lobby.');
  const resolveOffer = (user, recipient, offer) => {
    if (user.profile.coins < offer.coins || user.profile.gems < offer.gems) return null;
    const pets = offer.petIds.map(id => user.profile.pets.find(p => p.id === id));
    if (pets.some(p => !p || !p.tradeable || p.id === user.profile.equippedId || user.profile.teamIds.includes(p.id))) return null;
    // Avoid silently deleting a traded pet when the receiving browser is on an older game build.
    if (pets.length && (!recipient.profile.knownSpecies.length || pets.some(p => !recipient.profile.knownSpecies.includes(p.species)))) return null;
    return pets.map(p => ({ ...p }));
  };
  // Re-check ownership and protection at confirmation time. The local save can
  // change while a trade window is open, so never trust only the old snapshot.
  const petsA = resolveOffer(ua, ub, oa), petsB = resolveOffer(ub, ua, ob);
  if (!petsA || !petsB) return cancelTrade(trade, 'Trade cancelled: an item changed, is protected, or the other player needs to update their game to support that pet. Nothing was exchanged.');
  const idsA = new Set(ua.profile.pets.map(p => p.id)), idsB = new Set(ub.profile.pets.map(p => p.id));
  ua.profile.pets = ua.profile.pets.filter(p => !oa.petIds.includes(p.id)).concat(petsB.map(p => ({ ...p, id: uniquePetId(idsA), tradeable: true })));
  ub.profile.pets = ub.profile.pets.filter(p => !ob.petIds.includes(p.id)).concat(petsA.map(p => ({ ...p, id: uniquePetId(idsB), tradeable: true })));
  ua.profile.coins += ob.coins - oa.coins; ua.profile.gems += ob.gems - oa.gems;
  ub.profile.coins += oa.coins - ob.coins; ub.profile.gems += oa.gems - ob.gems;
  io.to(a).emit('trade:complete', { removePetIds: oa.petIds, receivedPets: petsB, coinsDelta: ob.coins - oa.coins, gemsDelta: ob.gems - oa.gems });
  io.to(b).emit('trade:complete', { removePetIds: ob.petIds, receivedPets: petsA, coinsDelta: oa.coins - ob.coins, gemsDelta: oa.gems - ob.gems });
  trades.delete(trade.id); trade.players.forEach(id => activeTrade.delete(id));
  emitPlayers(rooms.get(ua.roomKey));
}

function cancelUserActivities(socketId) {
  for (const [id, c] of pendingChallenges) {
    if (c.from === socketId || c.to === socketId) {
      stopTimer(c); pendingChallenges.delete(id);
      io.to(c.from).emit('pvp:cancelled', { id, message: 'Challenge cancelled because a player disconnected.' });
      io.to(c.to).emit('pvp:cancelled', { id, message: 'Challenge cancelled because a player disconnected.' });
    }
  }
  for (const duel of [...duels.values()]) {
    if (duel.players.includes(socketId)) {
      const other = duel.players.find(p => p !== socketId);
      finishDuel(duel, other, 'Your opponent disconnected. You win!');
    }
  }
  const tradeId = activeTrade.get(socketId);
  if (tradeId) cancelTrade(trades.get(tradeId), 'Trade cancelled because the other player disconnected.');
}

io.on('connection', socket => {
  socket.on('player:hello', data => {
    const clientId = cleanClientId(data && data.clientId) || randomUUID();
    const saved = sessions.get(clientId);
    const oldSocketId = clientSockets.get(clientId);
    if (oldSocketId && oldSocketId !== socket.id) {
      const oldSocket = io.sockets && io.sockets.sockets && io.sockets.sockets.get(oldSocketId);
      if (oldSocket) oldSocket.disconnect(true);
    }
    const name = cleanText(data && data.name, 18) || saved?.name || 'Player';
    users.set(socket.id, { id: socket.id, clientId, name, roomKey: 'public', profile: safeProfile({}) });
    clientSockets.set(clientId, socket.id);
    let resumeRoom = saved && rooms.get(saved.roomKey);
    if (!resumeRoom && saved && String(saved.roomKey || '').startsWith('private:')) {
      const code = saved.roomKey.slice('private:'.length);
      if (/^[A-F0-9]{6}$/.test(code)) {
        resumeRoom = { key: saved.roomKey, private: true, code, members: new Set(), boss: null };
        rooms.set(resumeRoom.key, resumeRoom);
      }
    }
    moveToRoom(socket, resumeRoom || rooms.get('public'));
    socket.emit('mp:ready', { id: socket.id });
  });
  socket.on('player:rename', data => { const u = getUser(socket); if (!u) return; u.name = cleanText(data && data.name, 18) || 'Player'; sessions.set(u.clientId, { roomKey: u.roomKey, name: u.name }); emitPlayers(roomOf(socket)); });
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
    if (room.members.size >= 8 && !room.members.has(socket.id)) return sendRoomError(socket, 'That room is full (8 players maximum).');
    moveToRoom(socket, room);
  });

  // Turn-based co-op raid rendered through the same battle arena as wild encounters.
  socket.on('coop:state', () => { const room = roomOf(socket); if (room) socket.emit('coop:update', coopStateFor(room, socket.id)); });
  socket.on('coop:start', () => {
    const room = roomOf(socket); if (!room) return;
    if (room.boss && room.boss.hp > 0) return sendRoomError(socket, 'A co-op boss is already active!');
    const players = roomPlayers(room).filter(u => teamForProfile(u.profile).length);
    const dueling = new Set([...duels.values()].flatMap(d => d.players));
    const challenged = new Set([...pendingChallenges.values()].flatMap(c => [c.from, c.to]));
    if (players.some(u => dueling.has(u.id) || activeTrade.has(u.id) || challenged.has(u.id))) return sendRoomError(socket, 'Finish any active trade, PvP duel, or pending challenge before starting a co-op boss.');
    if (players.length < 2) return sendRoomError(socket, 'At least two players need a battle team to start co-op.')
    const teams = {}, active = {};
    players.forEach(u => { teams[u.id] = teamForProfile(u.profile); active[u.id] = aliveIndex(teams[u.id], 0); });
    const maxHp = 10000 + Math.max(0, players.length - 2) * 4500;
    const participantIds = players.map(u => u.id);
    room.boss = { id: randomUUID(), name: 'Ancient T-Rex', emoji: '🦖', species: 'rexy', hp: maxHp, maxHp, turnOrder: participantIds.slice(), participants: participantIds.slice(), rewardEligible: new Set(participantIds), turnIndex: 0, teams, active, round: 1, cooldowns: {} };
    emitCoopState(room, 'The Ancient T-Rex appeared! Each player takes one turn per round.');
  });
  socket.on('coop:leave', () => {
    const room = roomOf(socket);
    if (!room || !room.boss || !Object.prototype.hasOwnProperty.call(room.boss.teams, socket.id)) return;
    removePlayerFromRaid(room, socket.id, 'A player left the co-op raid. Turn order updated.', true);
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
      const players = (boss.participants || boss.turnOrder).filter(id => boss.rewardEligible ? boss.rewardEligible.has(id) : boss.turnOrder.includes(id)).filter(id => room.members.has(id)); room.boss = null;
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
    if (room && room.boss && (room.boss.turnOrder.includes(socket.id) || room.boss.turnOrder.includes(target.id))) return sendRoomError(socket, 'Finish or leave the co-op boss before starting PvP.');
    if (activeTrade.has(socket.id) || activeTrade.has(target.id)) return sendRoomError(socket, 'Finish the active trade before starting PvP.');
    if (duels.size && [...duels.values()].some(d => d.players.includes(socket.id) || d.players.includes(target.id))) return sendRoomError(socket, 'One of those players is already battling.');
    if (!teamForProfile(u.profile).length || !teamForProfile(target.profile).length) return sendRoomError(socket, 'Both players need at least one pet on their battle team.');
    if ([...pendingChallenges.values()].some(c => c.from === socket.id || c.to === socket.id || c.from === target.id || c.to === target.id)) return sendRoomError(socket, 'One of those players already has a pending challenge.');
    const id = randomUUID(), challenge = { id, from: socket.id, to: target.id, roomKey: u.roomKey, timer: null };
    challenge.timer = setTimeout(() => {
      if (pendingChallenges.get(id) !== challenge) return;
      pendingChallenges.delete(id);
      io.to(challenge.from).emit('pvp:cancelled', { id, message: 'PvP challenge expired. Try again.' });
      io.to(challenge.to).emit('pvp:cancelled', { id, message: 'PvP challenge expired.' });
    }, 45000);
    challenge.timer.unref?.(); pendingChallenges.set(id, challenge);
    io.to(target.id).emit('pvp:incoming', { id, from: publicPlayer(u) }); socket.emit('pvp:notice', { message: `Challenge sent to ${target.name}.` });
  });
  socket.on('pvp:respond', data => {
    const challenge = pendingChallenges.get(data && data.id);
    if (!challenge || challenge.to !== socket.id) return;
    stopTimer(challenge); pendingChallenges.delete(challenge.id);
    const challenger = users.get(challenge.from), opponent = getUser(socket);
    if (!challenger || !opponent || challenger.roomKey !== opponent.roomKey) {
      io.to(challenge.from).emit('pvp:cancelled', { id: challenge.id, message: 'The challenger is no longer available.' });
      return sendRoomError(socket, 'The challenger is no longer available.');
    }
    if (!data.accept) { io.to(challenge.from).emit('pvp:notice', { message: `${opponent.name} declined your challenge.` }); return; }
    const room = roomOf(socket);
    if (activeTrade.has(challenger.id) || activeTrade.has(opponent.id) || inDuel(challenger.id) || inDuel(opponent.id) || (room && room.boss && (room.boss.turnOrder.includes(challenger.id) || room.boss.turnOrder.includes(opponent.id)))) {
      io.to(challenge.from).emit('pvp:cancelled', { id: challenge.id, message: 'Challenge cancelled because a player entered another activity.' });
      return sendRoomError(socket, 'Challenge cancelled because a player entered another activity.');
    }
    const teams = { [challenger.id]: teamForProfile(challenger.profile), [opponent.id]: teamForProfile(opponent.profile) };
    if (!teams[challenger.id].length || !teams[opponent.id].length) {
      io.to(challenge.from).emit('pvp:cancelled', { id: challenge.id, message: 'Challenge cancelled because a battle team is unavailable.' });
      return sendRoomError(socket, 'Both players need a battle team.');
    }
    const id = randomUUID();
    const duel = { id, players: [challenger.id, opponent.id], teams, active: { [challenger.id]: 0, [opponent.id]: 0 }, shadows: { [challenger.id]: null, [opponent.id]: null }, teamStunTurns: { [challenger.id]: 0, [opponent.id]: 0 }, turn: challenger.id, turnTimer: null };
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
    const move = ['attack', 'special', 'power', 'ability', 'switch'].includes(data && data.move) ? data.move : 'attack';
    const attacker = mine[mineIndex];
    const action = { type: move, attackerId: socket.id, targetId: otherId, attackerIndex: mineIndex };

    if (move === 'switch') {
      const requested = safeNumber(data && data.targetIndex, 0, mine.length - 1, (mineIndex + 1) % mine.length);
      const next = aliveIndex(mine, requested);
      if (next < 0 || next === mineIndex) return sendRoomError(socket, 'No other living teammate to switch to.');
      duel.active[socket.id] = next; action.switchedTo = next; action.message = mine[next].name + ' entered the battle!';
    } else {
      const requestedTarget = safeNumber(data && data.targetIndex, 0, theirs.length - 1, duel.active[otherId]);
      if (!theirs[requestedTarget] || theirs[requestedTarget].hp <= 0) return sendRoomError(socket, 'That opponent pet has already fainted. Choose a living target.');
      duel.active[otherId] = requestedTarget;
      let defender = theirs[requestedTarget];
      const shadow = duel.shadows?.[otherId];
      const directPower = move === 'power' && ['fireBreath','twinflareStrike'].includes(attacker.power);
      const targetShadow = (move === 'attack' || move === 'special' || directPower) && shadow && shadow.hp > 0 && Math.random() < 0.22;
      if (targetShadow) defender = shadow;
      action.targetIndex = requestedTarget; action.targetIsShadow = !!targetShadow;

      if (move === 'ability' && !attacker.ability) return sendRoomError(socket, 'This pet has no Ability Token skill equipped.');
      if (move === 'ability' && (attacker.abilityCd || 0) > 0) return sendRoomError(socket, 'Your pet ability is recharging.');
      if (move === 'special' && attacker.power) return sendRoomError(socket, 'This pet uses its unique signature power. Tap its gold Power button.');
      if (move === 'power' && !attacker.power) return sendRoomError(socket, 'This pet does not have a signature power.');
      if (move === 'special' && (attacker.cd || 0) > 0) return sendRoomError(socket, 'Your special move is recharging.');
      if (move === 'power' && (attacker.powerCd || 0) > 0) return sendRoomError(socket, 'Your signature power is recharging.');

      if (move === 'attack') {
        const result = actionDamage(attacker, defender, 1);
        defender.hp = Math.max(0, defender.hp - result.damage);
        action.damage = result.damage; action.crit = result.crit; action.blocked = !!result.blocked;
        action.message = result.blocked ? '🛡️ Forcefield blocked the attack!' : attacker.name + ' attacked for ' + result.damage.toLocaleString() + ' damage' + (result.crit ? ' · CRITICAL!' : '') + '!';
      } else if (move === 'special') {
        const skill = attacker.skill || { name: 'Special', type: 'strike' };
        const multiplier = ({ strike: 1.9, drain: 1.3, heal: 0.8, stun: 1.1 })[skill.type] || 1.9;
        const result = actionDamage(attacker, defender, multiplier);
        defender.hp = Math.max(0, defender.hp - result.damage);
        action.damage = result.damage; action.crit = result.crit; action.blocked = !!result.blocked; action.skillType = skill.type;
        action.message = attacker.name + ' used ' + skill.name + ' for ' + result.damage.toLocaleString() + ' damage' + (result.crit ? ' · CRITICAL!' : '') + '!';
        if (!result.blocked && skill.type === 'drain') { const before = attacker.hp, amount = Math.max(1, Math.round(result.damage / 2)); attacker.hp = Math.min(attacker.maxHp, attacker.hp + amount); action.heal = attacker.hp - before; }
        else if (!result.blocked && skill.type === 'heal') { const before = attacker.hp, amount = Math.max(1, Math.round(attacker.maxHp * 0.3)); attacker.hp = Math.min(attacker.maxHp, attacker.hp + amount); action.heal = attacker.hp - before; }
        else if (skill.type === 'stun' && defender !== shadow && defender.hp > 0) defender.stunTurns = Math.max(defender.stunTurns || 0, 1);
        attacker.cd = 3; attacker.specialCdFresh = true;
      } else if (move === 'ability') {
        const key = attacker.ability;
        action.abilityKey = key;
        attacker.abilityCd = PVP_ABILITIES[key] || 8;
        attacker.abilityCdFresh = true;
        if (key === 'forcefield') {
          mine.filter(f => f.hp > 0).forEach(f => { f.barrierTurns = 3; f.barrierFresh = true; });
          action.message = '🛡️ FORCEFIELD! Your whole team is protected for 3 enemy turns!';
        } else if (key === 'meteor') {
          const hits = [];
          theirs.forEach((target, targetIndex) => {
            if (target.hp <= 0) return;
            const result = actionDamage(attacker, target, 3);
            target.hp = Math.max(0, target.hp - result.damage);
            hits.push({ targetIndex, damage: result.damage, crit: result.crit, blocked: !!result.blocked, defeated: target.hp <= 0 });
          });
          action.extraHits = hits; action.damage = hits.reduce((sum, h) => sum + h.damage, 0);
          action.message = '☄️ METEOR SHOWER! Every living enemy was hit for 3× damage!';
        } else if (key === 'rebirth') {
          const fallenIndex = mine.findIndex(f => f.hp <= 0);
          if (fallenIndex < 0) { attacker.abilityCd = 0; attacker.abilityCdFresh = false; return sendRoomError(socket, 'Rebirth needs a fainted teammate.'); }
          const fallen = mine[fallenIndex]; fallen.hp = Math.max(1, Math.round(fallen.maxHp * 0.5)); fallen.stunTurns = 0;
          action.reborn = { targetIndex: fallenIndex, hp: fallen.hp, maxHp: fallen.maxHp };
          action.message = '🪽 REBIRTH! ' + fallen.name + ' returned with 50% HP!';
        } else if (key === 'thunder') {
          duel.teamStunTurns[otherId] = Math.max(duel.teamStunTurns[otherId] || 0, 2);
          action.message = '⚡ THUNDER PRISON! The entire enemy team is stunned for 2 turns!';
        } else if (key === 'restoration') {
          const heals = [];
          mine.forEach((f, targetIndex) => {
            const before = f.hp; f.hp = Math.min(f.maxHp, f.hp + Math.round(f.maxHp * 0.6));
            if (f.hp > before) heals.push({ targetIndex, heal: f.hp - before, hp: f.hp });
          });
          action.extraHeals = heals;
          action.message = '🌟 DIVINE RESTORATION! Your whole team recovered up to 60% HP!';
        } else if (key === 'berserker') {
          attacker.berserkerTurns = 3; attacker.berserkerFresh = true;
          syncDuelBuffStats(attacker);
          action.message = '🔥 BERSERKER! 3× ATK and 50% less DEF for 3 turns!';
        } else if (key === 'armorbreak' || key === 'shatter') {
          const pct = key === 'armorbreak' ? 0.40 : 0.60, turns = key === 'armorbreak' ? 3 : 1;
          applyDuelDefenseBreak(defender, pct, turns);
          action.defBreak = Math.round(pct * 100);
          action.message = (key === 'armorbreak' ? '🧨 ARMOR BREAK!' : '💥 SHATTER!') + ' Enemy DEF reduced by ' + action.defBreak + '% for ' + turns + ' turn(s)!';
        } else { attacker.abilityCd = 0; attacker.abilityCdFresh = false; return sendRoomError(socket, 'Unknown ability. Update your game and reconnect.'); }
      } else if (move === 'power') {
        const key = attacker.power;
        action.powerKey = key;
        attacker.powerCd = SIGNATURE_POWER_COOLDOWNS[key] || 8;
        attacker.powerCdFresh = true;
        if (key === 'fireBreath') {
          const result = actionDamage(attacker, defender, 2.5);
          defender.hp = Math.max(0, defender.hp - result.damage); if (!result.blocked) applyDuelDefenseBreak(defender, 0.50, 3);
          action.damage = result.damage; action.crit = result.crit; action.blocked = !!result.blocked; action.defBreak = result.blocked ? 0 : 50;
          action.message = result.blocked ? '🛡️ Forcefield blocked Inferno Breath!' : '🔥 INFERNO BREATH! ' + result.damage.toLocaleString() + ' damage and 50% DEF break for 3 turns!';
        } else if (key === 'twinflareStrike') {
          const result = actionDamage(attacker, defender, 10);
          defender.hp = Math.max(0, defender.hp - result.damage);
          action.damage = result.damage; action.crit = result.crit; action.blocked = !!result.blocked;
          action.message = result.blocked ? '🛡️ Forcefield blocked Twinflare Strike!' : '🐉 TWINFLARE 10× STRIKE! ' + result.damage.toLocaleString() + ' damage!';
        } else if (key === 'celestialCall') {
          const pool = Object.entries(CELESTIAL_ATTACK_BASE);
          const summonLevel = Math.max(1, attacker.level - 5);
          const hits = [];
          for (let i = 0; i < 3; i++) {
            const living = aliveIndex(theirs, duel.active[otherId]);
            if (living < 0) break;
            duel.active[otherId] = living;
            const target = theirs[living];
            const [species, baseAtk] = pool[Math.floor(Math.random() * pool.length)];
            const summonAtk = Math.max(1, Math.round((baseAtk + summonLevel * 1.8) * 5.9));
            const result = actionDamage({ atk: summonAtk, enchant: null }, target, 2);
            target.hp = Math.max(0, target.hp - result.damage);
            hits.push({ species, level: summonLevel, damage: result.damage, crit: result.crit, blocked: !!result.blocked, targetIndex: living, defeated: target.hp <= 0 });
            if (target.hp <= 0) {
              const next = aliveIndex(theirs, living + 1);
              if (next >= 0) duel.active[otherId] = next;
              else break;
            }
          }
          action.extraHits = hits; action.damage = hits.reduce((sum, h) => sum + h.damage, 0);
          action.message = '🌠 CELESTIAL CALL! Three Celestials swooped in for ' + action.damage.toLocaleString() + ' total damage!';
        } else if (key === 'voidAegis') {
          attacker.signatureBuffTurns = 3; attacker.signatureBuffFresh = true; attacker.signatureBuffType = 'defense';
          syncDuelBuffStats(attacker);
          action.message = '🛡️ VOID AEGIS! ' + attacker.name + ' gains +50% DEF for 3 turns!';
        } else if (key === 'cerberusWrath') {
          const previousMax = attacker.maxHp;
          attacker.signatureBuffTurns = 3; attacker.signatureBuffFresh = true; attacker.signatureBuffType = 'all';
          syncDuelBuffStats(attacker);
          if (attacker.maxHp > previousMax) attacker.hp = Math.min(attacker.maxHp, Math.round(attacker.hp * attacker.maxHp / previousMax));
          if (!(defender.barrierTurns > 0)) applyDuelDefenseBreak(defender, 0.30, 3);
          action.defBreak = 30; action.message = '🐺 CERBERUS WRATH! All stats tripled and target DEF reduced by 30% for 3 turns!';
        } else if (key === 'timeLockClone') {
          duel.teamStunTurns[otherId] = Math.max(duel.teamStunTurns[otherId] || 0, 5);
          if (!duel.shadows[socket.id] || duel.shadows[socket.id].hp <= 0) duel.shadows[socket.id] = makeDuelShadow(attacker);
          action.shadowSummoned = !!duel.shadows[socket.id];
          action.message = '⏳ TIME LOCK! The opponent team is trapped for 5 turns, and Chronoshade summons its Shadow Copy!';
        } else return sendRoomError(socket, 'Unknown signature power. Update your game and reconnect.');
      }

      if (targetShadow && defender.hp <= 0) { action.shadowDefeated = true; action.message += ' The Shadow Copy was defeated!'; }
      if (!targetShadow && defender.hp <= 0) {
        action.defeated = true;
        const next = aliveIndex(theirs, requestedTarget + 1);
        if (next >= 0) duel.active[otherId] = next;
        else { finishDuel(duel, socket.id); return; }
      }

    }

    // Every player action (including switching pets) advances the Shadow Copy's
    // independent three-turn counter. Its attack is an extra action, not a replacement.
    const shadowWinner = runDuelShadowTurn(duel, socket.id, action);
    if (shadowWinner) { finishDuel(duel, shadowWinner); return; }
    consumeDuelTurn(duel, socket.id, action);
  });
  socket.on('pvp:leave', data => {
    const duel = duels.get(data && data.duelId);
    if (!duel || !duel.players.includes(socket.id)) return;
    const other = duel.players.find(id => id !== socket.id);
    finishDuel(duel, other, 'Your opponent left the duel. You win!');
  });

  // Trade revamp: up to six pets plus coins and gems; both players must review and confirm.
  socket.on('trade:invite', data => {
    const u = getUser(socket), target = findSameRoomPlayer(socket, data && data.targetId);
    if (!u || !target) return sendRoomError(socket, 'That player is not in your current lobby.');
    if (activeTrade.has(socket.id) || activeTrade.has(target.id)) return sendRoomError(socket, 'One of you is already in a trade.');
    const room = roomOf(socket);
    if (inDuel(socket.id) || inDuel(target.id) || (room && room.boss && (room.boss.turnOrder.includes(socket.id) || room.boss.turnOrder.includes(target.id)))) return sendRoomError(socket, 'Finish the active battle before trading.');
    if ([...pendingChallenges.values()].some(c => [c.from,c.to].includes(socket.id) || [c.from,c.to].includes(target.id))) return sendRoomError(socket, 'Finish or decline the pending PvP challenge before trading.');
    const id = randomUUID(), trade = { id, players: [socket.id, target.id], status: 'pending', offers: {}, confirmed: new Set(), timer: null };
    trade.timer = setTimeout(() => { if (trades.get(id) === trade && trade.status === 'pending') cancelTrade(trade, 'Trade request expired. Send a new request.'); }, 45000);
    trade.timer.unref?.(); trades.set(id, trade); activeTrade.set(socket.id, id); activeTrade.set(target.id, id);
    io.to(target.id).emit('trade:incoming', { id, from: publicPlayer(u) }); socket.emit('trade:notice', { message: `Trade request sent to ${target.name}.` });
  });
  socket.on('trade:respond', data => {
    const trade = trades.get(data && data.id);
    if (!trade || trade.status !== 'pending' || trade.players[1] !== socket.id) return;
    if (!data.accept) { const from = trade.players[0]; cancelTrade(trade, 'Your trade request was declined.'); return; }
    const [fromId, toId] = trade.players, fromUser = users.get(fromId), toUser = getUser(socket), room = roomOf(socket);
    if (!fromUser || !toUser || fromUser.roomKey !== toUser.roomKey || inDuel(fromId) || inDuel(toId) || (room && room.boss && (room.boss.turnOrder.includes(fromId) || room.boss.turnOrder.includes(toId)))) return cancelTrade(trade, 'Trade cancelled because a player entered another activity.');
    stopTimer(trade); trade.status = 'active';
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
      sessions.set(u.clientId, { roomKey: u.roomKey, name: u.name });
      if (room) {
        removePlayerFromRaid(room, socket.id, 'A player disconnected. Raid turn order updated.', true);
        room.members.delete(socket.id);
        emitPlayers(room); if (room.private && room.members.size === 0) rooms.delete(room.key);
      }
      if (clientSockets.get(u.clientId) === socket.id) clientSockets.delete(u.clientId);
    }
    users.delete(socket.id);
  });
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log(`Battle Pets 2D Multiplayer running on ${port}`));
