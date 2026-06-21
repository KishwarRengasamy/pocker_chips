import React, { useState, useEffect, useRef, useCallback } from 'react';
import { io } from 'socket.io-client';
import confetti from 'canvas-confetti';
import {
  Crown, Users, Copy, Check, LogOut, Menu, X, ChevronRight,
  Shuffle, Play, AlertCircle, Settings, UserMinus, Plus, Minus,
  Volume2, VolumeX, Coins, RotateCcw, Trophy, Zap
} from 'lucide-react';

// ──────────────────────────────────────────────────────────────
//  SOCKET
// ──────────────────────────────────────────────────────────────
const SERVER = import.meta.env.VITE_SERVER_URL || window.location.origin;
let socket;

// Persistent player ID
let MY_PID = localStorage.getItem('pcm_pid');
if (!MY_PID) {
  MY_PID = 'p_' + Math.random().toString(36).substring(2, 14);
  localStorage.setItem('pcm_pid', MY_PID);
}

// ──────────────────────────────────────────────────────────────
//  SEAT POSITIONS (% of oval width/height, centred)
//  For up to 9 players, positions go clockwise from top.
// ──────────────────────────────────────────────────────────────
const SEAT_POSITIONS = {
  1: [{ x: 50, y: 8 }],
  2: [{ x: 50, y: 8 }, { x: 50, y: 92 }],
  3: [{ x: 50, y: 8 }, { x: 88, y: 65 }, { x: 12, y: 65 }],
  4: [{ x: 50, y: 8 }, { x: 90, y: 42 }, { x: 50, y: 92 }, { x: 10, y: 42 }],
  5: [{ x: 50, y: 5 }, { x: 92, y: 35 }, { x: 78, y: 88 }, { x: 22, y: 88 }, { x: 8, y: 35 }],
  6: [{ x: 50, y: 5 }, { x: 90, y: 28 }, { x: 90, y: 72 }, { x: 50, y: 95 }, { x: 10, y: 72 }, { x: 10, y: 28 }],
  7: [{ x: 50, y: 5 }, { x: 85, y: 20 }, { x: 95, y: 58 }, { x: 72, y: 92 }, { x: 28, y: 92 }, { x: 5, y: 58 }, { x: 15, y: 20 }],
  8: [{ x: 50, y: 5 }, { x: 80, y: 12 }, { x: 96, y: 45 }, { x: 85, y: 82 }, { x: 50, y: 95 }, { x: 15, y: 82 }, { x: 4, y: 45 }, { x: 20, y: 12 }],
  9: [{ x: 50, y: 5 }, { x: 76, y: 10 }, { x: 95, y: 35 }, { x: 95, y: 65 }, { x: 76, y: 90 }, { x: 50, y: 96 }, { x: 24, y: 90 }, { x: 5, y: 65 }, { x: 5, y: 35 }],
};

function getSeatPos(n, idx) {
  const positions = SEAT_POSITIONS[Math.min(n, 9)] || SEAT_POSITIONS[9];
  return positions[idx % positions.length] || { x: 50, y: 50 };
}

// ──────────────────────────────────────────────────────────────
//  BOARD CARD COMPONENT
// ──────────────────────────────────────────────────────────────
function BoardCard({ card, visible }) {
  if (!visible || !card) {
    return (
      <div className="board-card face-down">
        <div className="suit-center">♠</div>
      </div>
    );
  }
  const isRed = card.s === 'H' || card.s === 'D';
  const sym = { S: '♠', H: '♥', D: '♦', C: '♣' }[card.s] || '?';
  return (
    <div className="board-card face-up" style={{ color: isRed ? '#dc2626' : '#1e293b' }}>
      <div style={{ fontSize: 9, fontWeight: 800, lineHeight: 1 }}>{card.v}</div>
      <div style={{ fontSize: 14, textAlign: 'center', lineHeight: 1 }}>{sym}</div>
      <div style={{ fontSize: 9, fontWeight: 800, lineHeight: 1, transform: 'rotate(180deg)', alignSelf: 'flex-end' }}>{card.v}</div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
//  PLAYER NODE COMPONENT
// ──────────────────────────────────────────────────────────────
function PlayerNode({ player, isMe, isDealer, isSB, isBB, isActive, room }) {
  const statusColor = player.folded ? '#475569' : player.allIn ? '#f97316' : isActive ? '#ffd700' : '#94a3b8';

  return (
    <div className="player-node" style={{ left: 0, top: 0 }}>
      <div className={`player-card ${isActive ? 'is-active' : ''} ${player.folded ? 'is-folded' : ''} ${player.allIn && !player.folded ? 'is-allin' : ''}`}>
        {/* Dealer badge */}
        {isDealer && <div className="dealer-badge">D</div>}

        {/* Name */}
        <div style={{
          fontSize: 10,
          fontWeight: 700,
          color: isActive ? '#ffd700' : isMe ? '#a5b4fc' : '#e2e8f0',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          maxWidth: 80,
        }}>
          {player.name}{isMe ? ' ★' : ''}
        </div>

        {/* Chips */}
        <div style={{
          fontSize: 13,
          fontWeight: 800,
          fontFamily: "'JetBrains Mono', monospace",
          color: player.folded ? '#475569' : '#f8fafc',
          lineHeight: 1.2,
          marginTop: 2,
        }}>
          {player.chips.toLocaleString()}
        </div>

        {/* SB/BB/All-in indicator */}
        {isSB && !player.folded && <div className="blind-badge sb">SB</div>}
        {isBB && !player.folded && <div className="blind-badge bb">BB</div>}
        {player.allIn && !player.folded && (
          <div style={{ fontSize: 8, fontWeight: 800, color: '#f97316', marginTop: 2, letterSpacing: '0.05em' }}>
            ALL-IN
          </div>
        )}
        {player.folded && (
          <div style={{ fontSize: 8, fontWeight: 700, color: '#64748b', marginTop: 2 }}>FOLDED</div>
        )}

        {/* Online dot */}
        <div style={{ position: 'absolute', top: 4, left: 4 }}>
          <span className={player.online ? 'dot-online' : 'dot-offline'} />
        </div>
      </div>

      {/* Bet badge below card */}
      {player.streetBet > 0 && (
        <div className="bet-badge animate-chip-pop">
          🪙 {player.streetBet.toLocaleString()}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────
//  MAIN APP
// ──────────────────────────────────────────────────────────────
export default function App() {
  // Connection
  const [connected, setConnected] = useState(false);
  // View: 'lobby' | 'game'
  const [view, setView] = useState('lobby');
  const [room, setRoom] = useState(null);

  // Lobby form
  const [tab, setTab] = useState('join');  // 'join' | 'create'
  const [myName, setMyName] = useState(localStorage.getItem('pcm_name') || '');
  const [roomCode, setRoomCode] = useState('');
  const [startChips, setStartChips] = useState(5000);
  const [bigBlind, setBigBlind] = useState(10);
  const [smallBlind, setSmallBlind] = useState(5);

  // Game UI state
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminTab, setAdminTab] = useState('chips'); // 'chips'|'players'|'blinds'
  const [showRaise, setShowRaise] = useState(false);
  const [raiseAmt, setRaiseAmt] = useState(0);
  const [showdown, setShowdown] = useState(false);
  const [potResults, setPotResults] = useState({});
  const [copied, setCopied] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [toast, setToast] = useState(null);

  // Admin controls
  const [adminChipTarget, setAdminChipTarget] = useState('');
  const [adminChipDelta, setAdminChipDelta] = useState('');
  const [adminChipReason, setAdminChipReason] = useState('buy-in');
  const [adminBB, setAdminBB] = useState('');
  const [adminSB, setAdminSB] = useState('');

  const tableRef = useRef(null);

  // Derived
  const me = room?.players.find(p => p.pid === MY_PID);
  const isAdmin = room?.adminPid === MY_PID;
  const isMyTurn = room?.turnPid === MY_PID && ['preflop', 'flop', 'turn', 'river'].includes(room?.phase);
  const callAmt = me ? Math.min(room.highBet - me.streetBet, me.chips) : 0;
  const canCheck = me ? me.streetBet >= room?.highBet : false;
  const minRaise = (room?.highBet || 0) + (room?.bigBlind || 10);

  // ── Sound ─────────────────────────────────────────────────
  const playBeep = useCallback((freq = 440, dur = 0.12, type = 'sine') => {
    if (!soundOn) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.connect(g); g.connect(ctx.destination);
      o.frequency.setValueAtTime(freq, ctx.currentTime);
      g.gain.setValueAtTime(0.05, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      o.start(); o.stop(ctx.currentTime + dur);
    } catch (_) { }
  }, [soundOn]);

  // ── Toast ──────────────────────────────────────────────────
  const showToast = useCallback((msg, type = 'error') => {
    setToast({ msg, type });
    if (type === 'error') playBeep(160, 0.3, 'sawtooth');
    setTimeout(() => setToast(null), 4000);
  }, [playBeep]);

  // ── Socket setup ──────────────────────────────────────────
  useEffect(() => {
    socket = io(SERVER, { transports: ['websocket', 'polling'] });

    socket.on('connect', () => {
      setConnected(true);
      const savedCode = localStorage.getItem('pcm_code');
      const savedPid = MY_PID;
      if (savedCode) socket.emit('rejoin', { code: savedCode, pid: savedPid });
    });

    socket.on('disconnect', () => setConnected(false));

    socket.on('room_created', (r) => {
      setRoom(r);
      setView('game');
      localStorage.setItem('pcm_code', r.code);
      showToast(`Room ${r.code} created!`, 'success');
      playBeep(660, 0.2);
    });

    socket.on('room_state', (r) => {
      setRoom(prev => {
        if (prev?.phase !== r.phase && r.phase === 'showdown') {
          setShowdown(true);
          setPotResults({});
        }
        if (r.phase === 'resolved' && prev?.phase !== 'resolved') {
          setShowdown(false);
        }
        return r;
      });
      setView('game');
      localStorage.setItem('pcm_code', r.code);
    });

    socket.on('rejoined', (r) => {
      setRoom(r);
      setView('game');
      showToast('Reconnected to table.', 'success');
    });

    socket.on('error', (msg) => showToast(msg, 'error'));

    socket.on('kicked', () => {
      showToast('You were removed by the host.', 'error');
      localStorage.removeItem('pcm_code');
      setRoom(null); setView('lobby');
    });

    socket.on('winner_animation', ({ names, amount }) => {
      playBeep(880, 0.3, 'triangle');
      setTimeout(() => playBeep(1100, 0.25, 'triangle'), 200);
      confetti({ particleCount: 180, spread: 90, origin: { y: 0.55 }, colors: ['#ffd700', '#22c55e', '#818cf8', '#f43f5e'] });
      showToast(`🏆 ${names.join(' & ')} won ${amount.toLocaleString()} chips!`, 'success');
    });

    return () => socket.disconnect();
  }, []);

  // Reset raise when turn changes
  useEffect(() => {
    if (isMyTurn && me) {
      setRaiseAmt(minRaise);
      setShowRaise(false);
    }
  }, [room?.turnPid]);

  // ── Handlers ───────────────────────────────────────────────
  const handleCreate = (e) => {
    e.preventDefault();
    if (!myName.trim()) return showToast('Enter your name.');
    localStorage.setItem('pcm_name', myName.trim());
    socket.emit('create_room', {
      pid: MY_PID, name: myName.trim(),
      startChips, bigBlind, smallBlind,
    });
    playBeep(440, 0.1);
  };

  const handleJoin = (e) => {
    e.preventDefault();
    if (!myName.trim()) return showToast('Enter your name.');
    if (!roomCode.trim()) return showToast('Enter room code.');
    localStorage.setItem('pcm_name', myName.trim());
    socket.emit('join_room', { code: roomCode.trim().toUpperCase(), pid: MY_PID, name: myName.trim() });
    playBeep(440, 0.1);
  };

  const handleLeave = () => {
    localStorage.removeItem('pcm_code');
    setRoom(null); setView('lobby');
    setAdminOpen(false); setShowdown(false);
    playBeep(220, 0.15);
  };

  const emit = (event, data = {}) => {
    if (!room) return;
    socket.emit(event, { code: room.code, ...data });
    playBeep(330, 0.08);
  };

  const handleAction = (type, amount) => {
    emit('action', { pid: MY_PID, type, amount: amount || 0 });
    if (type === 'fold') playBeep(180, 0.2, 'sawtooth');
    else if (type === 'raise' || type === 'bet' || type === 'allin') playBeep(660, 0.18);
    setShowRaise(false);
  };

  const handleResolvePots = () => {
    const results = Object.entries(potResults).map(([potIdx, winnerPids]) => ({
      potIdx: parseInt(potIdx),
      winnerPids,
    })).filter(r => r.winnerPids?.length > 0);
    if (!results.length) return showToast('Select at least one winner per pot.');
    emit('resolve_pots', { adminPid: MY_PID, potResults: results });
    setShowdown(false); setPotResults({});
  };

  const copyCode = () => {
    if (!room) return;
    navigator.clipboard.writeText(room.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    playBeep(550, 0.08);
  };

  // ── Pot display logic ─────────────────────────────────────
  const getVisibleCards = () => {
    if (!room?.boardCards?.length) return Array(5).fill(null);
    const phase = room.phase;
    const cards = room.boardCards;
    if (phase === 'preflop') return Array(5).fill(null);
    if (phase === 'flop') return [cards[0], cards[1], cards[2], null, null];
    if (phase === 'turn') return [cards[0], cards[1], cards[2], cards[3], null];
    return cards.slice(0, 5);
  };

  const phaseLabel = {
    lobby: 'Lobby', dealer_selected: 'Ready', preflop: 'Preflop',
    flop: 'Flop', turn: 'Turn', river: 'River',
    showdown: 'Showdown', resolved: 'Resolved',
  };

  const totalPot = (room?.pots || []).reduce((s, p) => s + p.amount, 0)
    + (room?.players || []).reduce((s, p) => s + p.streetBet, 0);

  // ══════════════════════════════════════════════════════════
  //  LOBBY SCREEN
  // ══════════════════════════════════════════════════════════
  if (view === 'lobby') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-4 py-8">
        {/* Connection status */}
        <div className={`fixed top-4 right-4 flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold border ${connected ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'bg-rose-500/10 border-rose-500/20 text-rose-400'}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-400' : 'bg-rose-400'}`} />
          {connected ? 'Connected' : 'Connecting...'}
        </div>

        {/* Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 mb-4">
            <span style={{ fontSize: 32 }}>🃏</span>
          </div>
          <h1 className="text-3xl font-black tracking-tight text-white">Poker Chips</h1>
          <p className="text-slate-400 text-sm mt-1">Real-time multiplayer chip manager</p>
        </div>

        {/* Card */}
        <div className="glass rounded-2xl p-6 w-full max-w-sm shadow-2xl">
          {/* Tabs */}
          <div className="flex bg-slate-900/60 p-1 rounded-xl mb-6 gap-1">
            {[['join', 'Join Table'], ['create', 'Host Table']].map(([id, label]) => (
              <button
                key={id}
                onClick={() => { setTab(id); playBeep(440, 0.06); }}
                className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${tab === id ? 'bg-indigo-600 text-white shadow' : 'text-slate-400 hover:text-slate-300'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Name field (shared) */}
          <div className="mb-4">
            <label className="block text-xs font-semibold text-slate-400 mb-1.5 uppercase tracking-wider">Your Name</label>
            <input
              className="input-field"
              placeholder="Enter your name"
              value={myName}
              onChange={e => setMyName(e.target.value)}
            />
          </div>

          {tab === 'join' ? (
            <form onSubmit={handleJoin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1.5 uppercase tracking-wider">Room Code</label>
                <input
                  className="input-field text-center text-lg font-mono tracking-widest uppercase"
                  placeholder="e.g. AB3XY"
                  maxLength={6}
                  value={roomCode}
                  onChange={e => setRoomCode(e.target.value.toUpperCase())}
                />
              </div>
              <button
                type="submit"
                disabled={!connected}
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-sm transition-all disabled:opacity-50 cursor-pointer shadow-lg shadow-indigo-500/20"
              >
                Join Table →
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-400 mb-1.5 uppercase tracking-wider">
                  Starting Chips — {startChips.toLocaleString()}
                </label>
                <input
                  type="range" min={500} max={50000} step={500}
                  value={startChips} onChange={e => setStartChips(+e.target.value)}
                  className="w-full"
                />
                <div className="flex gap-1.5 mt-2">
                  {[1000, 5000, 10000, 25000].map(v => (
                    <button
                      key={v} type="button"
                      onClick={() => { setStartChips(v); playBeep(440, 0.06); }}
                      className={`flex-1 py-1 rounded text-xs font-bold border transition-all cursor-pointer ${startChips === v ? 'bg-indigo-600/30 border-indigo-500 text-indigo-300' : 'border-slate-700 text-slate-500 hover:border-slate-600'}`}
                    >
                      {v >= 1000 ? `${v / 1000}K` : v}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1.5 uppercase tracking-wider">Big Blind</label>
                  <input className="input-field" type="number" min={2} value={bigBlind} onChange={e => setBigBlind(+e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-400 mb-1.5 uppercase tracking-wider">Small Blind</label>
                  <input className="input-field" type="number" min={1} value={smallBlind} onChange={e => setSmallBlind(+e.target.value)} />
                </div>
              </div>
              <button
                type="submit"
                disabled={!connected}
                className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-sm transition-all disabled:opacity-50 cursor-pointer shadow-lg shadow-emerald-500/20"
              >
                Create Table ✦
              </button>
            </form>
          )}
        </div>

        {toast && (
          <div className={`fixed bottom-6 left-1/2 -translate-x-1/2 px-4 py-2.5 rounded-xl text-sm font-semibold shadow-xl border animate-fade-in ${toast.type === 'error' ? 'bg-rose-950 border-rose-500/30 text-rose-200' : 'bg-emerald-950 border-emerald-500/30 text-emerald-200'}`}>
            {toast.msg}
          </div>
        )}
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════
  //  DEALER SELECTION OVERLAY
  // ══════════════════════════════════════════════════════════
  const DealerSelectModal = () => {
    if (!isAdmin || !['lobby', 'resolved', 'dealer_selected'].includes(room?.phase)) return null;
    // Only show explicitly when admin clicks "Select Dealer" — handled inline in game view
    return null;
  };

  // ══════════════════════════════════════════════════════════
  //  SHOWDOWN MODAL
  // ══════════════════════════════════════════════════════════
  const ShowdownModal = () => {
    if (!showdown || !room || room.phase !== 'showdown') return null;
    const activePlayers = room.players.filter(p => !p.folded);
    const pots = room.pots?.length ? room.pots : [{ amount: totalPot, eligible: activePlayers.map(p => p.pid), label: 'Main Pot', isMain: true }];

    const allPotsResolved = pots.every((_, i) => potResults[i]?.length > 0);

    return (
      <div className="modal-overlay">
        <div className="modal-sheet">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="text-2xl font-black text-white">Showdown</h2>
              <p className="text-slate-400 text-xs mt-0.5">Select pot winner(s)</p>
            </div>
            {!isAdmin && (
              <div className="text-slate-400 text-xs">Waiting for host…</div>
            )}
          </div>

          {pots.map((pot, potIdx) => {
            const eligible = room.players.filter(p => pot.eligible.includes(p.pid));
            const selected = potResults[potIdx] || [];

            return (
              <div key={potIdx} className="mb-5 p-4 rounded-2xl bg-slate-900/60 border border-slate-700/40">
                <div className="flex items-center justify-between mb-3">
                  <span className="font-bold text-white text-sm">{pot.label}</span>
                  <span className="font-black text-lg text-yellow-400" style={{ fontFamily: 'JetBrains Mono' }}>
                    {pot.amount.toLocaleString()}
                  </span>
                </div>

                {pot.eligible.length === 0 ? (
                  <p className="text-slate-500 text-xs">No eligible players</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {eligible.map(p => {
                      const isSel = selected.includes(p.pid);
                      return (
                        <button
                          key={p.pid}
                          onClick={() => {
                            if (!isAdmin) return;
                            playBeep(440, 0.08);
                            setPotResults(prev => {
                              const cur = prev[potIdx] || [];
                              return {
                                ...prev,
                                [potIdx]: isSel ? cur.filter(id => id !== p.pid) : [...cur, p.pid],
                              };
                            });
                          }}
                          disabled={!isAdmin}
                          className={`px-4 py-2 rounded-xl text-sm font-bold border transition-all cursor-pointer ${isSel
                              ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg shadow-indigo-500/25'
                              : 'bg-slate-800 border-slate-600 text-slate-300 hover:border-indigo-500/50'
                            }`}
                        >
                          {isSel && '✓ '}{p.name}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="mt-2 text-xs text-slate-500">
                  {selected.length}/{eligible.length} selected
                </div>
              </div>
            );
          })}

          {isAdmin && (
            <button
              onClick={handleResolvePots}
              disabled={!allPotsResolved}
              className="w-full py-3.5 rounded-2xl font-black text-sm transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              style={{
                background: allPotsResolved ? 'linear-gradient(135deg, #22c55e, #16a34a)' : '#1e293b',
                color: 'white',
                boxShadow: allPotsResolved ? '0 8px 24px rgba(34,197,94,0.3)' : 'none',
              }}
            >
              Next Hand →
            </button>
          )}
        </div>
      </div>
    );
  };

  // ══════════════════════════════════════════════════════════
  //  ADMIN SLIDE-OUT PANEL
  // ══════════════════════════════════════════════════════════
  const AdminPanel = () => (
    <>
      {/* Backdrop */}
      {adminOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" onClick={() => setAdminOpen(false)} />
      )}
      <div className={`admin-panel glass ${adminOpen ? 'open' : ''} flex flex-col`} style={{ boxShadow: '4px 0 40px rgba(0,0,0,0.8)' }}>
        <div className="flex items-center justify-between px-5 pt-5 pb-4 border-b border-slate-700/40">
          <div className="flex items-center gap-2">
            <Crown size={16} className="text-yellow-400" />
            <span className="font-black text-sm text-white">Host Controls</span>
          </div>
          <button onClick={() => setAdminOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
            <X size={18} />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="flex gap-1 px-4 pt-3">
          {[['chips', 'Chips'], ['players', 'Players'], ['blinds', 'Blinds']].map(([id, label]) => (
            <button
              key={id}
              onClick={() => { setAdminTab(id); playBeep(440, 0.06); }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${adminTab === id ? 'bg-yellow-500/15 text-yellow-400 border border-yellow-500/30' : 'text-slate-400 hover:text-slate-300'}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">

          {/* ── Chips Tab ── */}
          {adminTab === 'chips' && (
            <>
              <p className="text-xs text-slate-400 font-semibold">Adjust player chip balance</p>
              <select
                className="input-field"
                value={adminChipTarget}
                onChange={e => setAdminChipTarget(e.target.value)}
              >
                <option value="">— Select Player —</option>
                {room?.players.map(p => (
                  <option key={p.pid} value={p.pid}>{p.name} ({p.chips.toLocaleString()})</option>
                ))}
              </select>
              <input
                className="input-field"
                type="number"
                placeholder="Amount (+/-)"
                value={adminChipDelta}
                onChange={e => setAdminChipDelta(e.target.value)}
              />
              <select className="input-field" value={adminChipReason} onChange={e => setAdminChipReason(e.target.value)}>
                <option value="buy-in">Buy-in</option>
                <option value="rebuy">Rebuy</option>
                <option value="correction">Correction</option>
                <option value="penalty">Penalty</option>
              </select>
              <button
                onClick={() => {
                  if (!adminChipTarget || !adminChipDelta) return showToast('Fill in all fields.');
                  emit('admin_chips', { adminPid: MY_PID, targetPid: adminChipTarget, delta: parseInt(adminChipDelta), reason: adminChipReason });
                  setAdminChipDelta('');
                  showToast('Chips updated.', 'success');
                }}
                className="w-full py-2.5 bg-yellow-600 hover:bg-yellow-500 text-white rounded-xl text-sm font-bold cursor-pointer transition-all"
              >
                Apply
              </button>
            </>
          )}

          {/* ── Players Tab ── */}
          {adminTab === 'players' && (
            <div className="space-y-2">
              {room?.players.map(p => (
                <div key={p.pid} className="flex items-center justify-between bg-slate-800/50 rounded-xl px-3 py-2.5 border border-slate-700/30">
                  <div>
                    <div className="text-sm font-bold text-white">{p.name}</div>
                    <div className="text-xs text-slate-400" style={{ fontFamily: 'JetBrains Mono' }}>{p.chips.toLocaleString()} chips</div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => { emit('admin_fold', { adminPid: MY_PID, targetPid: p.pid }); }}
                      className="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-bold text-slate-300 cursor-pointer transition-all"
                    >
                      {p.folded ? 'Unfold' : 'Fold'}
                    </button>
                    {p.pid !== MY_PID && (
                      <button
                        onClick={() => {
                          if (confirm(`Kick ${p.name}?`)) emit('admin_kick', { adminPid: MY_PID, targetPid: p.pid });
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-900/50 hover:bg-rose-800/60 text-xs font-bold text-rose-400 cursor-pointer transition-all border border-rose-500/20"
                      >
                        Kick
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* ── Blinds Tab ── */}
          {adminTab === 'blinds' && (
            <>
              <p className="text-xs text-slate-400 font-semibold">
                Current: BB {room?.bigBlind} / SB {room?.smallBlind}
              </p>
              <input className="input-field" type="number" min={2} placeholder="Big Blind" value={adminBB} onChange={e => setAdminBB(e.target.value)} />
              <input className="input-field" type="number" min={1} placeholder="Small Blind" value={adminSB} onChange={e => setAdminSB(e.target.value)} />
              <button
                onClick={() => {
                  if (!adminBB && !adminSB) return showToast('Enter at least one blind value.');
                  emit('admin_blinds', { adminPid: MY_PID, bigBlind: adminBB || room.bigBlind, smallBlind: adminSB || room.smallBlind });
                  setAdminBB(''); setAdminSB('');
                  showToast('Blinds updated.', 'success');
                }}
                className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-bold cursor-pointer transition-all"
              >
                Update Blinds
              </button>
            </>
          )}
        </div>

        {/* Admin game controls */}
        <div className="px-4 py-4 border-t border-slate-700/40 space-y-2">
          {/* Dealer selection during lobby/resolved */}
          {['lobby', 'resolved', 'dealer_selected'].includes(room?.phase) && (
            <>
              <p className="text-xs text-slate-500 font-semibold uppercase tracking-wider mb-2">Dealer</p>
              <div className="grid grid-cols-2 gap-2 mb-2">
                {room?.players.map((p, idx) => (
                  <button
                    key={p.pid}
                    onClick={() => { emit('select_dealer', { adminPid: MY_PID, dealerPid: p.pid }); playBeep(550, 0.1); }}
                    className={`py-2 rounded-xl text-xs font-bold cursor-pointer transition-all border ${room.dealerIdx === idx ? 'bg-yellow-500/15 border-yellow-500/40 text-yellow-300' : 'bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-500'}`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              <button
                onClick={() => { emit('randomize_dealer', { adminPid: MY_PID }); playBeep(660, 0.12); }}
                className="w-full py-2.5 bg-slate-700 hover:bg-slate-600 text-white rounded-xl text-sm font-bold cursor-pointer transition-all flex items-center justify-center gap-2"
              >
                <Shuffle size={14} /> Randomize Dealer
              </button>
            </>
          )}

          <button
            onClick={() => { emit('start_hand', { adminPid: MY_PID }); setAdminOpen(false); playBeep(550, 0.15); }}
            className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-sm font-black cursor-pointer transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20"
          >
            <Play size={14} /> Deal Next Hand
          </button>

          <button
            onClick={() => { if (confirm('Reset the current hand?')) emit('admin_reset', { adminPid: MY_PID }); }}
            className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer transition-all flex items-center justify-center gap-2"
          >
            <RotateCcw size={12} /> Reset Hand
          </button>
        </div>
      </div>
    </>
  );

  // ══════════════════════════════════════════════════════════
  //  RAISE DRAWER
  // ══════════════════════════════════════════════════════════
  const RaiseDrawer = () => {
    if (!showRaise || !isMyTurn || !me) return null;
    const canBet = room.highBet === 0;
    const maxRaise = me.chips + me.streetBet; // hard cap at wallet

    const handleRaiseInput = (raw) => {
      const parsed = parseInt(raw) || 0;
      // Allow typing freely — clamp only on blur / confirm
      setRaiseAmt(parsed);
    };

    const clampedRaise = Math.max(minRaise, Math.min(raiseAmt, maxRaise));

    return (
      <div className="fixed bottom-0 left-0 right-0 z-40 animate-slide-up" style={{ maxWidth: 480, margin: '0 auto' }}>
        <div className="glass border-t border-slate-700/40 px-5 pt-4 pb-safe" style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 16px)' }}>

          {/* Header row: label + keyboard input */}
          <div className="flex items-center justify-between mb-3 gap-3">
            <span className="text-sm font-bold text-white shrink-0">{canBet ? 'Bet Amount' : 'Raise To'}</span>
            <input
              type="number"
              inputMode="numeric"
              min={minRaise}
              max={maxRaise}
              value={raiseAmt || ''}
              onChange={e => handleRaiseInput(e.target.value)}
              onBlur={() => setRaiseAmt(Math.max(minRaise, Math.min(raiseAmt || minRaise, maxRaise)))}
              className="input-field text-right font-black text-yellow-400 text-lg"
              style={{ fontFamily: 'JetBrains Mono', maxWidth: 140, padding: '6px 12px' }}
              placeholder={minRaise.toString()}
            />
          </div>

          {/* Balance cap warning */}
          {raiseAmt > maxRaise && (
            <div className="text-xs text-rose-400 font-semibold mb-2 text-right">
              Max: {maxRaise.toLocaleString()} (your stack)
            </div>
          )}

          {/* Slider — capped at wallet */}
          <input
            type="range"
            min={minRaise}
            max={maxRaise}
            step={room.bigBlind || 10}
            value={Math.min(raiseAmt || minRaise, maxRaise)}
            onChange={e => setRaiseAmt(+e.target.value)}
            className="w-full mb-3"
          />

          {/* Quick presets */}
          <div className="flex gap-2 mb-3">
            {[
              { label: 'Min', val: minRaise },
              { label: '2×BB', val: (room.highBet || 0) > 0 ? (room.highBet * 2) : (room.bigBlind * 2) },
              { label: '½ Pot', val: Math.floor(totalPot / 2) },
              { label: 'All', val: maxRaise },
            ].map(({ label, val }) => (
              <button
                key={label}
                onClick={() => { setRaiseAmt(Math.max(minRaise, Math.min(val, maxRaise))); playBeep(440, 0.06); }}
                className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-300 cursor-pointer transition-all border border-slate-700"
              >
                {label}
              </button>
            ))}
          </div>

          {/* Confirm / Cancel */}
          <div className="flex gap-2">
            <button
              onClick={() => { setShowRaise(false); setRaiseAmt(minRaise); }}
              className="flex-1 py-3 rounded-2xl bg-slate-800 text-slate-300 font-bold text-sm cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={() => handleAction(canBet ? 'bet' : 'raise', clampedRaise)}
              disabled={clampedRaise < minRaise}
              className="flex-2 px-6 py-3 rounded-2xl font-black text-sm text-white cursor-pointer disabled:opacity-50"
              style={{ background: 'linear-gradient(135deg,#dc2626,#b91c1c)', flex: 2 }}
            >
              {canBet ? `Bet ${clampedRaise.toLocaleString()}` : `Raise to ${clampedRaise.toLocaleString()}`}
            </button>
          </div>
        </div>
      </div>
    );
  };

  // ══════════════════════════════════════════════════════════
  //  GAME SCREEN
  // ══════════════════════════════════════════════════════════
  if (!room) return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-slate-400 text-sm">Loading...</div>
    </div>
  );

  const boardCards = getVisibleCards();
  const n = room.players.length;
  const turnPlayer = room.players.find(p => p.pid === room.turnPid);
  const pots = room.pots || [];

  return (
    <div className="min-h-screen flex flex-col" style={{ maxWidth: 480, margin: '0 auto' }}>
      {/* ── HEADER ─────────────────────────────────────── */}
      <header className="glass sticky top-0 z-30 flex items-center justify-between px-4 py-3 border-b border-slate-700/30" style={{ borderRadius: 0 }}>
        {/* Menu / Status */}
        {isAdmin ? (
          <button
            onClick={() => { setAdminOpen(true); playBeep(330, 0.08); }}
            className="flex items-center gap-2 px-3 py-1.5 bg-yellow-500/10 border border-yellow-500/25 text-yellow-400 rounded-lg text-xs font-bold cursor-pointer hover:bg-yellow-500/20 transition-all"
          >
            <Menu size={13} /> Menu
          </button>
        ) : (
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-400' : 'bg-rose-400'}`} />
            {me?.name || 'Player'}
          </div>
        )}

        {/* Street name */}
        <div className="text-center">
          <div className="font-black text-base text-white tracking-wide">{phaseLabel[room.phase] || room.phase}</div>
        </div>

        {/* Room code + Blinds */}
        <div className="flex items-center gap-2">
          <div className="glass rounded-lg px-2 py-1 text-center">
            <div className="text-[9px] text-slate-500 uppercase tracking-wider">Blinds</div>
            <div className="text-xs font-black text-slate-200" style={{ fontFamily: 'JetBrains Mono' }}>
              {room.bigBlind}/{room.smallBlind}
            </div>
          </div>
          <button
            onClick={handleLeave}
            className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer transition-all"
          >
            <LogOut size={15} />
          </button>
        </div>
      </header>

      {/* Room code strip */}
      <div className="flex items-center justify-center gap-2 py-1.5 bg-slate-900/40 border-b border-slate-800/40">
        <span className="text-xs text-slate-500">Room</span>
        <span className="font-mono font-black text-sm text-indigo-300 tracking-widest">{room.code}</span>
        <button onClick={copyCode} className="text-slate-500 hover:text-slate-300 cursor-pointer transition-all">
          {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
        </button>
      </div>

      {/* ── POKER TABLE ──────────────────────────────────── */}
      <div className="flex-1 relative px-3 py-4" style={{ paddingBottom: isMyTurn ? 140 : 20 }}>
        <div className="poker-table-wrap" ref={tableRef}>
          <div className="poker-table">

            {/* Player nodes around table */}
            {room.players.map((player, idx) => {
              const pos = getSeatPos(n, idx);
              const isDealer = room.dealerIdx === idx;
              const isSB = room.sbIdx === idx;
              const isBB = room.bbIdx === idx;
              const isActive = room.turnPid === player.pid;

              return (
                <div
                  key={player.pid}
                  className="player-node"
                  style={{
                    left: `${pos.x}%`,
                    top: `${pos.y}%`,
                  }}
                >
                  <PlayerNode
                    player={player}
                    isMe={player.pid === MY_PID}
                    isDealer={isDealer}
                    isSB={isSB}
                    isBB={isBB}
                    isActive={isActive}
                    room={room}
                  />
                </div>
              );
            })}

            {/* Center: Board cards + Pot */}
            <div className="flex flex-col items-center gap-3 z-20 relative">
              {/* Board cards */}
              <div className="flex gap-1.5">
                {boardCards.map((card, i) => (
                  <BoardCard key={i} card={card} visible={!!card} />
                ))}
              </div>

              {/* Pot display */}
              <div className="flex flex-col items-center gap-1.5">
                <div className="pot-pill">
                  <span style={{ fontSize: 12, opacity: 0.6 }}>🏆</span>
                  <span className="font-black text-white" style={{ fontFamily: 'JetBrains Mono', fontSize: 18 }}>
                    {totalPot.toLocaleString()}
                  </span>
                </div>

                {/* Side pots */}
                {pots.length > 1 && pots.map((pot, i) => (
                  <div key={i} className={`px-3 py-0.5 rounded-full text-xs font-bold border ${i === 0 ? 'border-yellow-500/30 text-yellow-300 bg-yellow-500/10' : 'border-orange-500/30 text-orange-300 bg-orange-500/10'}`}>
                    {pot.label}: {pot.amount.toLocaleString()}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Turn indicator (below table) */}
        {room.phase !== 'lobby' && room.phase !== 'resolved' && room.phase !== 'showdown' && (
          <div className="mt-4 flex items-center justify-center">
            {isMyTurn ? (
              <div className="flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold"
                style={{ background: 'rgba(255,215,0,0.12)', border: '1px solid rgba(255,215,0,0.3)', color: '#ffd700', animation: 'pulse-gold 2s infinite' }}>
                <Zap size={14} /> Your Turn!
              </div>
            ) : turnPlayer ? (
              <div className="text-xs text-slate-400 px-3 py-1.5 rounded-full bg-slate-800/60 border border-slate-700/40">
                {turnPlayer.name}'s turn…
              </div>
            ) : null}
          </div>
        )}

        {/* Lobby / Resolved state message */}
        {(room.phase === 'lobby' || room.phase === 'resolved' || room.phase === 'dealer_selected') && (
          <div className="mt-4 text-center">
            {isAdmin ? (
              <div className="space-y-2">
                {room.phase !== 'dealer_selected' && (
                  <p className="text-slate-400 text-xs">Open Menu → Select Dealer, then deal</p>
                )}
                {room.phase === 'dealer_selected' && (
                  <p className="text-yellow-400 text-xs font-bold">
                    Dealer: {room.players[room.dealerIdx]?.name} ✓
                  </p>
                )}
                <button
                  onClick={() => { emit('start_hand', { adminPid: MY_PID }); playBeep(550, 0.15); }}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-sm font-black cursor-pointer transition-all shadow-lg shadow-emerald-500/25 flex items-center gap-2 mx-auto"
                >
                  <Play size={14} /> Deal Hand
                </button>
              </div>
            ) : (
              <p className="text-slate-500 text-xs">Waiting for host to deal…</p>
            )}
          </div>
        )}

        {/* Showdown waiting for non-admin */}
        {room.phase === 'showdown' && !isAdmin && (
          <div className="mt-4 text-center text-slate-400 text-xs animate-pulse">
            Showdown — Host is selecting the winner…
          </div>
        )}

        {/* Activity log */}
        {room.actionHistory?.length > 0 && (
          <div className="mt-4 glass rounded-2xl p-3 max-h-28 overflow-y-auto">
            <div className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Activity</div>
            {room.actionHistory.slice(0, 12).map((entry, i) => (
              <div key={i} className="flex gap-2 text-xs py-0.5">
                <span className="text-slate-600 font-mono shrink-0">{entry.ts}</span>
                <span className={`${entry.text.includes('ALL-IN') || entry.text.includes('all-in') ? 'text-orange-400 font-bold' :
                    entry.text.includes('wins') ? 'text-emerald-400 font-bold' :
                      entry.text.includes('folds') ? 'text-rose-400' :
                        entry.text.includes('raises') || entry.text.includes('bets') ? 'text-indigo-300' :
                          'text-slate-400'
                  }`}>{entry.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── ACTION BAR (my turn only) ─────────────────────── */}
      {isMyTurn && me && !me.folded && !me.allIn && !showRaise && (
        <div
          className="fixed bottom-0 left-0 right-0 z-30 animate-slide-up"
          style={{ maxWidth: 480, margin: '0 auto', background: 'rgba(10,14,26,0.96)', backdropFilter: 'blur(20px)', borderTop: '1px solid rgba(255,255,255,0.08)' }}
        >
          <div className="px-4 pt-3 pb-safe" style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 16px)' }}>
            {/* Call amount indicator */}
            {callAmt > 0 && (
              <div className="text-center mb-2">
                <span className="text-xs text-slate-400">Call: </span>
                <span className="text-base font-black text-yellow-400" style={{ fontFamily: 'JetBrains Mono' }}>{callAmt.toLocaleString()}</span>
              </div>
            )}

            <div className="flex items-end justify-center gap-5">
              {/* Fold */}
              <div className="flex flex-col items-center gap-1">
                <button
                  className="action-btn btn-fold"
                  onClick={() => handleAction('fold')}
                >
                  <span style={{ fontSize: 20, marginBottom: 2 }}>✕</span>
                  <span>Fold</span>
                </button>
              </div>

              {/* Check / Call / forced All-In */}
              <div className="flex flex-col items-center gap-1">
                {canCheck ? (
                  // No bet to match — show Check
                  <button
                    className="action-btn btn-check"
                    style={{ width: 84, height: 84 }}
                    onClick={() => handleAction('check')}
                  >
                    <span style={{ fontSize: 20, marginBottom: 2 }}>✓</span>
                    <span>Check</span>
                  </button>
                ) : callAmt >= me.chips ? (
                  // Call would put player all-in (or they can't cover it) — only show All-In
                  <button
                    className="action-btn btn-allin"
                    style={{ width: 84, height: 84 }}
                    onClick={() => handleAction('allin')}
                  >
                    <span style={{ fontSize: 13, fontFamily: 'JetBrains Mono', marginBottom: 2, fontWeight: 800 }}>{me.chips.toLocaleString()}</span>
                    <span>All-In</span>
                  </button>
                ) : (
                  // Normal call
                  <button
                    className="action-btn btn-call"
                    style={{ width: 84, height: 84 }}
                    onClick={() => handleAction('call')}
                  >
                    <span style={{ fontSize: 11, fontFamily: 'JetBrains Mono', marginBottom: 2, fontWeight: 800 }}>{callAmt.toLocaleString()}</span>
                    <span>Call</span>
                  </button>
                )}
              </div>

              {/* Bet / Raise */}
              <div className="flex flex-col items-center gap-1">
                <button
                  className="action-btn btn-raise"
                  onClick={() => { setShowRaise(true); playBeep(440, 0.08); }}
                  disabled={me.chips <= 0}
                >
                  <span style={{ fontSize: 20, marginBottom: 2 }}>↑</span>
                  <span>{room.highBet > 0 ? 'Raise' : 'Bet'}</span>
                </button>
              </div>

              {/* All-In */}
              <div className="flex flex-col items-center gap-1">
                <button
                  className="action-btn btn-allin"
                  onClick={() => handleAction('allin')}
                  disabled={me.chips <= 0}
                >
                  <span style={{ fontSize: 16, marginBottom: 2 }}>⚡</span>
                  <span>All-In</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Panels & Overlays */}
      {isAdmin && <AdminPanel />}
      <ShowdownModal />
      {isMyTurn && <RaiseDrawer />}

      {/* Toast */}
      {toast && (
        <div className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-sm font-semibold shadow-xl border animate-fade-in whitespace-nowrap ${toast.type === 'error' ? 'bg-rose-950 border-rose-500/30 text-rose-200' : 'bg-emerald-950 border-emerald-500/30 text-emerald-200'}`}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}
