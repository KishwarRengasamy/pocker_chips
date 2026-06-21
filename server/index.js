const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Serve built React frontend (builds into server/public via Vite config)
const publicPath = path.join(__dirname, 'public');
app.use(express.static(publicPath));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/socket.io')) return next();
  const indexFile = path.join(publicPath, 'index.html');
  res.sendFile(indexFile, (err) => {
    if (err) res.status(200).json({ status: 'Poker Server Online', port: PORT });
  });
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });

// ══════════════════════════════════════════════════════════════
//  IN-MEMORY STORE
// ══════════════════════════════════════════════════════════════
const rooms = {};

// ══════════════════════════════════════════════════════════════
//  UTILITIES
// ══════════════════════════════════════════════════════════════
function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 5; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

function timestamp() {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function log(room, text) {
  room.actionHistory = [{ ts: timestamp(), text }, ...(room.actionHistory || [])].slice(0, 100);
}

function broadcast(roomCode) {
  const room = rooms[roomCode];
  if (room) io.to(roomCode).emit('room_state', room);
}

function nextActivePid(room, fromPid, skipAllIn = false) {
  const players = room.players;
  const fromIdx = players.findIndex(p => p.pid === fromPid);
  for (let i = 1; i <= players.length; i++) {
    const p = players[(fromIdx + i) % players.length];
    if (p && !p.folded && (!skipAllIn || !p.allIn)) return p.pid;
  }
  return null;
}

// ══════════════════════════════════════════════════════════════
//  SIDE-POT CALCULATOR
//  Takes a snapshot of all player contributions for this street
//  and returns an ordered array of pots with eligible winners.
// ══════════════════════════════════════════════════════════════
function buildPots(players) {
  // Work only with players who have put chips in (folded players still contributed)
  const all = players.map(p => ({
    pid: p.pid,
    name: p.name,
    contrib: p.streetBet,   // total bet this street
    folded: p.folded,
    allIn: p.allIn,
  })).filter(p => p.contrib > 0 || !p.folded);

  // Sort all-in amounts ascending to build pot levels
  const allInAmounts = [...new Set(
    all.filter(p => p.allIn && !p.folded).map(p => p.contrib)
  )].sort((a, b) => a - b);

  const pots = [];
  let remaining = all.map(p => ({ ...p, left: p.contrib }));
  let prevLevel = 0;

  for (const level of allInAmounts) {
    const take = level - prevLevel;
    if (take <= 0) continue;

    let amount = 0;
    const eligible = [];
    for (const r of remaining) {
      const chip = Math.min(r.left, take);
      amount += chip;
      r.left -= chip;
      if (!r.folded) eligible.push(r.pid);
    }
    if (amount > 0) pots.push({ amount, eligible, isMain: pots.length === 0 });
    prevLevel = level;
  }

  // Remaining chips (from players who aren't all-in at max level)
  const leftover = remaining.reduce((s, r) => s + r.left, 0);
  if (leftover > 0) {
    const eligible = remaining
      .filter(r => !r.folded && r.left >= 0)
      .filter(r => {
        // Eligible for leftover = not folded AND either not all-in, or all-in at max level
        const orig = all.find(a => a.pid === r.pid);
        return orig && !orig.folded;
      })
      .map(r => r.pid);

    // Actually: side pot eligible = non-folded players who matched the max or aren't all-in
    const deepEligible = players
      .filter(p => !p.folded && (!p.allIn || p.streetBet > (allInAmounts[allInAmounts.length - 1] ?? 0)))
      .map(p => p.pid);

    pots.push({ amount: leftover, eligible: deepEligible.length ? deepEligible : eligible, isMain: pots.length === 0 });
  }

  return pots;
}

// Merge new pots into room.pots accumulator
function accumulatePots(room) {
  const hasAllIn = room.players.some(p => p.allIn && !p.folded);

  if (hasAllIn && room.players.filter(p => !p.folded).length > 1) {
    const newPots = buildPots(room.players);

    if (room.pots.length === 0) {
      room.pots = newPots.map((p, i) => ({
        ...p,
        label: i === 0 ? 'Main Pot' : `Side Pot ${i}`,
      }));
    } else {
      // Merge: add to existing pots or create new ones
      newPots.forEach((np, i) => {
        if (room.pots[i]) {
          room.pots[i].amount += np.amount;
          room.pots[i].eligible = np.eligible;
        } else {
          room.pots.push({ ...np, label: `Side Pot ${i}` });
        }
      });
    }
  } else {
    // Simple: all bets go to main pot
    const total = room.players.reduce((s, p) => s + p.streetBet, 0);
    if (total > 0) {
      if (room.pots.length === 0) {
        room.pots = [{ amount: total, eligible: room.players.filter(p => !p.folded).map(p => p.pid), label: 'Main Pot', isMain: true }];
      } else {
        room.pots[0].amount += total;
        room.pots[0].eligible = room.players.filter(p => !p.folded).map(p => p.pid);
      }
    }
  }
}

// ══════════════════════════════════════════════════════════════
//  ROUND COMPLETION CHECK
// ══════════════════════════════════════════════════════════════
function roundComplete(room) {
  const active = room.players.filter(p => !p.folded);
  if (active.length <= 1) return true;

  const canAct = active.filter(p => !p.allIn);
  if (canAct.length === 0) return true; // everyone all-in

  return canAct.every(p => p.acted && p.streetBet === room.highBet);
}

// ══════════════════════════════════════════════════════════════
//  STREET ADVANCEMENT
// ══════════════════════════════════════════════════════════════
const STREETS = ['preflop', 'flop', 'turn', 'river'];

function advanceStreet(roomCode) {
  const room = rooms[roomCode];
  if (!room) return;

  // Accumulate this street's bets into pots
  accumulatePots(room);

  // Reset per-street state
  room.players.forEach(p => { p.streetBet = 0; p.acted = false; });
  room.highBet = 0;

  const active = room.players.filter(p => !p.folded);

  if (active.length === 1) {
    // Everyone else folded: award pot
    singleWinner(roomCode, active[0]);
    return;
  }

  const curIdx = STREETS.indexOf(room.street);

  if (curIdx >= STREETS.length - 1) {
    // River complete → Showdown
    room.street = 'showdown';
    room.phase = 'showdown';
    room.turnPid = null;
    log(room, '🏆 Showdown! Host selects winner(s).');
    broadcast(roomCode);
    return;
  }

  room.street = STREETS[curIdx + 1];
  room.phase = STREETS[curIdx + 1]; // keep phase in sync so frontend reveals correct cards
  log(room, `${capitalize(room.street)} begins.`);

  // Check if all remaining non-folded players are all-in
  const canAct = active.filter(p => !p.allIn);
  if (canAct.length === 0) {
    // Auto-advance through remaining streets
    log(room, 'All players all-in — auto-advancing streets.');
    advanceStreet(roomCode);
    return;
  }

  // First to act on new street: first active non-all-in player left of dealer
  let nextPid = null;
  for (let i = 1; i <= room.players.length; i++) {
    const p = room.players[(room.dealerIdx + i) % room.players.length];
    if (p && !p.folded && !p.allIn) { nextPid = p.pid; break; }
  }
  room.turnPid = nextPid;
  broadcast(roomCode);
}

function singleWinner(roomCode, winner) {
  const room = rooms[roomCode];
  accumulatePots(room);
  const total = room.pots.reduce((s, p) => s + p.amount, 0);
  winner.chips += total;
  room.pots = [];
  room.phase = 'resolved';
  room.street = 'resolved';
  room.turnPid = null;
  room.players.forEach(p => { p.streetBet = 0; });
  log(room, `${winner.name} wins ${total.toLocaleString()} chips (all others folded).`);
  io.to(roomCode).emit('winner_animation', { names: [winner.name], amount: total });
  broadcast(roomCode);
}

function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

// ══════════════════════════════════════════════════════════════
//  SOCKET HANDLERS
// ══════════════════════════════════════════════════════════════
io.on('connection', (socket) => {
  // ─── CREATE ROOM ─────────────────────────────────────────────
  socket.on('create_room', ({ pid, name, startChips, bigBlind, smallBlind }) => {
    if (!pid || !name) return socket.emit('error', 'Missing name or player ID.');

    let code;
    do { code = genCode(); } while (rooms[code]);

    const chips = Math.max(100, parseInt(startChips) || 5000);
    const bb = Math.max(2, parseInt(bigBlind) || 10);
    const sb = Math.max(1, parseInt(smallBlind) || Math.floor(bb / 2));

    rooms[code] = {
      code,
      adminPid: pid,
      startChips: chips,
      bigBlind: bb,
      smallBlind: sb,
      phase: 'lobby',         // lobby | dealer_select | preflop | flop | turn | river | showdown | resolved
      street: 'preflop',
      dealerIdx: 0,
      sbIdx: -1,
      bbIdx: -1,
      turnPid: null,
      highBet: 0,
      pots: [],               // [{ amount, eligible, label, isMain }]
      boardCards: [],
      actionHistory: [],
      players: [{
        pid,
        sid: socket.id,
        name,
        chips,
        streetBet: 0,
        folded: false,
        allIn: false,
        acted: false,
        online: true,
        isAdmin: true,
        seat: 0,
      }]
    };

    socket.join(code);
    log(rooms[code], `${name} created the room. Starting chips: ${chips.toLocaleString()} | Blinds: ${bb}/${sb}`);
    socket.emit('room_created', rooms[code]);
    broadcast(code);
  });

  // ─── JOIN ROOM ────────────────────────────────────────────────
  socket.on('join_room', ({ code, pid, name }) => {
    if (!code || !pid || !name) return socket.emit('error', 'Missing parameters.');
    const room = rooms[code.toUpperCase()];
    if (!room) return socket.emit('error', 'Room not found. Check the code.');
    if (room.phase !== 'lobby' && room.phase !== 'resolved') return socket.emit('error', 'Game in progress. Wait for next hand.');
    if (room.players.length >= 9) return socket.emit('error', 'Table is full (max 9 players).');

    const existing = room.players.find(p => p.pid === pid);
    if (existing) {
      existing.sid = socket.id;
      existing.online = true;
      existing.name = name;
      socket.join(room.code);
      log(room, `${name} reconnected.`);
    } else {
      room.players.push({
        pid, sid: socket.id, name,
        chips: room.startChips,
        streetBet: 0, folded: false, allIn: false, acted: false,
        online: true, isAdmin: false,
        seat: room.players.length,
      });
      socket.join(room.code);
      log(room, `${name} joined the table.`);
    }
    broadcast(room.code);
  });

  // ─── RECONNECT ─────────────────────────────────────────────────
  socket.on('rejoin', ({ code, pid }) => {
    const room = rooms[(code || '').toUpperCase()];
    if (!room) return socket.emit('error', 'Room no longer active.');
    const p = room.players.find(pl => pl.pid === pid);
    if (!p) return socket.emit('error', 'Player not found in this room.');
    p.sid = socket.id;
    p.online = true;
    if (room.adminPid === pid) p.isAdmin = true;
    socket.join(room.code);
    log(room, `${p.name} rejoined.`);
    socket.emit('rejoined', room);
    broadcast(room.code);
  });

  // ─── SELECT DEALER ────────────────────────────────────────────
  socket.on('select_dealer', ({ code, adminPid, dealerPid }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');
    const idx = room.players.findIndex(p => p.pid === dealerPid);
    if (idx === -1) return socket.emit('error', 'Player not found.');
    room.dealerIdx = idx;
    room.phase = 'dealer_selected';
    log(room, `${room.players[idx].name} selected as Dealer.`);
    broadcast(code);
  });

  // ─── RANDOMIZE DEALER ─────────────────────────────────────────
  socket.on('randomize_dealer', ({ code, adminPid }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');
    if (room.players.length < 2) return socket.emit('error', 'Need at least 2 players.');
    room.dealerIdx = Math.floor(Math.random() * room.players.length);
    room.phase = 'dealer_selected';
    log(room, `Dealer randomized: ${room.players[room.dealerIdx].name}.`);
    broadcast(code);
  });

  // ─── START HAND ───────────────────────────────────────────────
  socket.on('start_hand', ({ code, adminPid }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');

    const eligible = room.players.filter(p => p.chips > 0);
    if (eligible.length < 2) return socket.emit('error', 'Need at least 2 players with chips.');

    // Advance dealer if not explicitly set this session
    if (room.phase !== 'dealer_selected') {
      let nextD = (room.dealerIdx + 1) % room.players.length;
      let tries = 0;
      while (room.players[nextD]?.chips <= 0 && tries < room.players.length) {
        nextD = (nextD + 1) % room.players.length;
        tries++;
      }
      room.dealerIdx = nextD;
    }

    // Reset player hand state
    room.players.forEach(p => {
      p.streetBet = 0;
      p.folded = p.chips <= 0;
      p.allIn = false;
      p.acted = false;
    });

    room.pots = [];
    room.highBet = 0;
    room.street = 'preflop';
    room.phase = 'preflop';

    // Board cards (5 face-down, revealed per street)
    const suits = ['S', 'H', 'D', 'C'];
    const vals = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
    const deck = [];
    for (const s of suits) for (const v of vals) deck.push({ s, v });
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    room.boardCards = deck.slice(0, 5);

    const n = room.players.length;

    // Find SB and BB (heads-up: dealer=SB, next=BB)
    let sbIdx, bbIdx;
    if (eligible.length === 2) {
      sbIdx = room.dealerIdx;
    } else {
      sbIdx = -1;
      for (let i = 1; i <= n; i++) {
        const idx = (room.dealerIdx + i) % n;
        if (!room.players[idx].folded) { sbIdx = idx; break; }
      }
    }

    bbIdx = -1;
    for (let i = 1; i <= n; i++) {
      const idx = (sbIdx + i) % n;
      if (!room.players[idx].folded && idx !== sbIdx) { bbIdx = idx; break; }
    }

    room.sbIdx = sbIdx;
    room.bbIdx = bbIdx;

    // Post SB
    if (sbIdx >= 0) {
      const sb = room.players[sbIdx];
      const amt = Math.min(room.smallBlind, sb.chips);
      sb.chips -= amt;
      sb.streetBet = amt;
      if (sb.chips === 0) sb.allIn = true;
      log(room, `${sb.name} posts Small Blind: ${amt}`);
    }

    // Post BB
    if (bbIdx >= 0) {
      const bb = room.players[bbIdx];
      const amt = Math.min(room.bigBlind, bb.chips);
      bb.chips -= amt;
      bb.streetBet = amt;
      room.highBet = amt;
      if (bb.chips === 0) bb.allIn = true;
      // BB has acted (they can re-raise pre-flop)
      bb.acted = true;
      log(room, `${bb.name} posts Big Blind: ${amt}`);
    }

    // First to act pre-flop: player after BB
    let turnPid = null;
    for (let i = 1; i <= n; i++) {
      const p = room.players[(bbIdx + i) % n];
      if (p && !p.folded && !p.allIn) { turnPid = p.pid; break; }
    }
    room.turnPid = turnPid;

    log(room, `New hand. Dealer: ${room.players[room.dealerIdx].name} | Blinds: ${room.bigBlind}/${room.smallBlind}`);
    broadcast(code);
  });

  // ─── PLAYER ACTION ────────────────────────────────────────────
  socket.on('action', ({ code, pid, type, amount }) => {
    const room = rooms[code];
    if (!room) return socket.emit('error', 'Room not found.');
    if (!['preflop','flop','turn','river'].includes(room.phase)) return socket.emit('error', 'No active betting round.');
    if (room.turnPid !== pid) return socket.emit('error', 'Not your turn.');

    const player = room.players.find(p => p.pid === pid);
    if (!player || player.folded || player.allIn) return socket.emit('error', 'Invalid player state.');

    const amt = Math.max(0, parseInt(amount) || 0);

    switch (type) {
      case 'check': {
        if (player.streetBet < room.highBet)
          return socket.emit('error', `Cannot check — must call ${room.highBet - player.streetBet} or fold.`);
        player.acted = true;
        log(room, `${player.name} checks.`);
        break;
      }
      case 'call': {
        const diff = room.highBet - player.streetBet;
        if (diff <= 0) return socket.emit('error', 'Nothing to call. Use Check.');
        const callAmt = Math.min(diff, player.chips);
        player.chips -= callAmt;
        player.streetBet += callAmt;
        player.acted = true;
        if (player.chips === 0) { player.allIn = true; log(room, `${player.name} calls ${callAmt} (ALL-IN!).`); }
        else log(room, `${player.name} calls ${callAmt}.`);
        break;
      }
      case 'bet': {
        if (room.highBet > 0) return socket.emit('error', 'Use Raise — a bet already exists.');
        if (amt <= 0) return socket.emit('error', 'Bet must be > 0.');
        if (amt > player.chips) return socket.emit('error', 'Insufficient chips.');
        player.chips -= amt;
        player.streetBet = amt;
        room.highBet = amt;
        room.players.forEach(p => { if (p.pid !== pid) p.acted = false; });
        player.acted = true;
        if (player.chips === 0) { player.allIn = true; log(room, `${player.name} bets ${amt} (ALL-IN!).`); }
        else log(room, `${player.name} bets ${amt}.`);
        break;
      }
      case 'raise': {
        const total = amt; // total raise amount
        if (total <= room.highBet) return socket.emit('error', `Raise must exceed ${room.highBet}.`);
        const extra = total - player.streetBet;
        if (extra > player.chips) return socket.emit('error', 'Insufficient chips to raise.');
        player.chips -= extra;
        player.streetBet = total;
        room.highBet = total;
        room.players.forEach(p => { if (p.pid !== pid && !p.allIn) p.acted = false; });
        player.acted = true;
        if (player.chips === 0) { player.allIn = true; log(room, `${player.name} raises to ${total} (ALL-IN!).`); }
        else log(room, `${player.name} raises to ${total}.`);
        break;
      }
      case 'fold': {
        player.folded = true;
        player.acted = true;
        log(room, `${player.name} folds.`);
        break;
      }
      case 'allin': {
        const allAmt = player.chips;
        if (allAmt <= 0) return socket.emit('error', 'No chips left.');
        player.chips = 0;
        player.streetBet += allAmt;
        player.allIn = true;
        if (player.streetBet > room.highBet) {
          room.highBet = player.streetBet;
          room.players.forEach(p => { if (p.pid !== pid && !p.allIn) p.acted = false; });
        }
        player.acted = true;
        log(room, `${player.name} goes ALL-IN! (${allAmt} chips)`);
        break;
      }
      default: return socket.emit('error', 'Unknown action.');
    }

    // Check if only 1 active player left
    const active = room.players.filter(p => !p.folded);
    if (active.length === 1) {
      singleWinner(code, active[0]);
      return;
    }

    // Check if round is complete
    if (roundComplete(room)) {
      advanceStreet(code);
      return;
    }

    // Next turn — skip folded and all-in players
    let nxt = null;
    const fromIdx = room.players.findIndex(p => p.pid === pid);
    for (let i = 1; i <= room.players.length; i++) {
      const p = room.players[(fromIdx + i) % room.players.length];
      if (p && !p.folded && !p.allIn) { nxt = p.pid; break; }
    }
    room.turnPid = nxt;
    if (!nxt) { advanceStreet(code); return; }
    broadcast(code);
  });

  // ─── RESOLVE POTS (Showdown) ──────────────────────────────────
  // potResults = [{ potIdx, winnerPids[] }]
  socket.on('resolve_pots', ({ code, adminPid, potResults }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');
    if (!potResults?.length) return socket.emit('error', 'No pot results provided.');

    let totalAwarded = 0;
    const winnerNames = new Set();

    for (const { potIdx, winnerPids } of potResults) {
      const pot = room.pots[potIdx];
      if (!pot || !winnerPids?.length) continue;

      // Validate eligibility
      const validPids = winnerPids.filter(wid => pot.eligible.includes(wid));
      if (!validPids.length) continue;

      const share = Math.floor(pot.amount / validPids.length);
      const rem = pot.amount % validPids.length;
      validPids.forEach((wid, i) => {
        const p = room.players.find(pl => pl.pid === wid);
        if (p) { p.chips += share + (i === 0 ? rem : 0); winnerNames.add(p.name); }
      });

      const names = validPids.map(wid => room.players.find(pl => pl.pid === wid)?.name).join(', ');
      log(room, `${pot.label} (${pot.amount}) → ${names}`);
      totalAwarded += pot.amount;
    }

    // Cleanup
    room.pots = [];
    room.highBet = 0;
    room.turnPid = null;
    room.phase = 'resolved';
    room.street = 'resolved';
    room.players.forEach(p => { p.streetBet = 0; p.folded = false; p.allIn = false; p.acted = false; });

    io.to(code).emit('winner_animation', { names: [...winnerNames], amount: totalAwarded });
    broadcast(code);
  });

  // ─── ADMIN: MODIFY CHIPS ──────────────────────────────────────
  socket.on('admin_chips', ({ code, adminPid, targetPid, delta, reason }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');
    const target = room.players.find(p => p.pid === targetPid);
    if (!target) return socket.emit('error', 'Player not found.');
    const d = parseInt(delta) || 0;
    if (d === 0) return;
    target.chips = Math.max(0, target.chips + d);
    log(room, `Admin ${d > 0 ? 'added' : 'removed'} ${Math.abs(d)} chips ${d > 0 ? 'to' : 'from'} ${target.name}${reason ? ` (${reason})` : ''}.`);
    broadcast(code);
  });

  // ─── ADMIN: KICK PLAYER ───────────────────────────────────────
  socket.on('admin_kick', ({ code, adminPid, targetPid }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');
    const idx = room.players.findIndex(p => p.pid === targetPid);
    if (idx === -1) return socket.emit('error', 'Player not found.');
    const player = room.players[idx];
    if (player.sid) {
      io.to(player.sid).emit('kicked');
      const s = io.sockets.sockets.get(player.sid);
      if (s) s.leave(code);
    }
    if (room.turnPid === targetPid) room.turnPid = nextActivePid(room, targetPid, true);
    log(room, `${player.name} was removed by the host.`);
    room.players.splice(idx, 1);
    broadcast(code);
  });

  // ─── ADMIN: ADJUST BLINDS ────────────────────────────────────
  socket.on('admin_blinds', ({ code, adminPid, bigBlind, smallBlind }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');
    const bb = Math.max(2, parseInt(bigBlind) || room.bigBlind);
    const sb = Math.max(1, parseInt(smallBlind) || room.smallBlind);
    room.bigBlind = bb;
    room.smallBlind = sb;
    log(room, `Blinds updated to ${bb}/${sb} by host.`);
    broadcast(code);
  });

  // ─── ADMIN: TOGGLE FOLD ───────────────────────────────────────
  socket.on('admin_fold', ({ code, adminPid, targetPid }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');
    const target = room.players.find(p => p.pid === targetPid);
    if (!target) return socket.emit('error', 'Player not found.');
    target.folded = !target.folded;
    log(room, `Admin ${target.folded ? 'folded' : 'unfolded'} ${target.name}.`);
    if (room.turnPid === targetPid && target.folded)
      room.turnPid = nextActivePid(room, targetPid);
    const active = room.players.filter(p => !p.folded);
    if (active.length === 1) { singleWinner(code, active[0]); return; }
    broadcast(code);
  });

  // ─── ADMIN: RESET HAND ────────────────────────────────────────
  socket.on('admin_reset', ({ code, adminPid }) => {
    const room = rooms[code];
    if (!room || room.adminPid !== adminPid) return socket.emit('error', 'Unauthorized.');
    room.pots = [];
    room.highBet = 0;
    room.turnPid = null;
    room.phase = 'lobby';
    room.street = 'preflop';
    room.boardCards = [];
    room.players.forEach(p => { p.streetBet = 0; p.folded = false; p.allIn = false; p.acted = false; });
    log(room, 'Table reset by host.');
    broadcast(code);
  });

  // ─── DISCONNECT ───────────────────────────────────────────────
  socket.on('disconnect', () => {
    for (const code in rooms) {
      const room = rooms[code];
      const p = room.players.find(pl => pl.sid === socket.id);
      if (p) {
        p.online = false;
        log(room, `${p.name} disconnected.`);
        broadcast(code);
        break;
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`🃏 Poker Chips Manager → http://localhost:${PORT}`);
});
