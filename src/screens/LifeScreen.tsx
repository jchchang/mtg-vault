import { useEffect, useRef, useState } from 'react';
import { IBack } from '../components/icons';
import { Sheet } from '../components/ui';
import { useLocalStorage } from '../lib/hooks';
import { back } from '../lib/router';

interface Player {
  name: string;
  life: number;
  poison: number;
  cmd: number[]; // commander damage received from each player index
}

interface Game {
  count: number;
  start: number;
  players: Player[];
}

const COLORS = ['#3b2f6b', '#6b2f2f', '#1f4f3a', '#2b4a6b'];
const fresh = (count: number, start: number): Game => ({
  count,
  start,
  players: Array.from({ length: count }, (_, i) => ({ name: `Player ${i + 1}`, life: start, poison: 0, cmd: Array(count).fill(0) })),
});

export default function LifeScreen() {
  const [game, setGame] = useLocalStorage<Game>('life-game', fresh(4, 40));
  const [setup, setSetup] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const [roll, setRoll] = useState<string | null>(null);
  const wake = useRef<{ release: () => Promise<void> } | null>(null);

  useEffect(() => {
    // keep the screen on during a game (iOS 16.4+ / Chrome)
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((w) => (wake.current = w)).catch(() => undefined);
    return () => {
      void wake.current?.release().catch(() => undefined);
    };
  }, []);

  const update = (i: number, fn: (p: Player) => Player) => setGame({ ...game, players: game.players.map((p, k) => (k === i ? fn({ ...p, cmd: [...p.cmd] }) : p)) });
  const dead = (p: Player) => p.life <= 0 || p.poison >= 10 || p.cmd.some((d) => d >= 21);
  const cols = game.count <= 2 ? 1 : 2;

  return (
    <div style={{ position: 'fixed', inset: 0, background: '#0d0d0d', display: 'flex', flexDirection: 'column', zIndex: 40, paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom)' }}>
      <div className="row-between" style={{ padding: '4px 8px' }}>
        <button className="icon-btn accent" aria-label="Back" onClick={() => back('decks')}><IBack /></button>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn sm" onClick={() => setRoll(`🎲 d20: ${1 + Math.floor(Math.random() * 20)}`)}>d20</button>
          <button className="btn sm" onClick={() => setRoll(`First player: ${game.players[Math.floor(Math.random() * game.count)].name}`)}>Who starts?</button>
          <button className="btn sm" onClick={() => setSetup(true)}>Setup</button>
        </div>
      </div>
      {roll ? (
        <button className="toast" style={{ alignSelf: 'center', marginBottom: 6 }} onClick={() => setRoll(null)}>{roll}</button>
      ) : null}
      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 6, padding: 6 }}>
        {game.players.map((p, i) => {
          const flipped = cols === 2 ? i < 2 : game.count === 2 && i === 0;
          return (
            <div key={i} style={{ position: 'relative', borderRadius: 18, background: COLORS[i % 4], overflow: 'hidden', transform: flipped ? 'rotate(180deg)' : undefined, opacity: dead(p) ? 0.45 : 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', userSelect: 'none' }}>
              <button aria-label={`${p.name} plus one life`} onClick={() => update(i, (x) => ({ ...x, life: x.life + 1 }))} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: '50%', background: 'transparent', border: 0 }} />
              <button aria-label={`${p.name} minus one life`} onClick={() => update(i, (x) => ({ ...x, life: x.life - 1 }))} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '50%', background: 'transparent', border: 0 }} />
              <div style={{ fontSize: 13, opacity: 0.8, pointerEvents: 'none' }}>{p.name}</div>
              <div style={{ fontSize: game.count > 2 ? 64 : 96, fontWeight: 800, lineHeight: 1, pointerEvents: 'none' }} aria-live="polite">{p.life}</div>
              <div className="row" style={{ gap: 8, marginTop: 6, zIndex: 1 }}>
                <button className="btn sm" onClick={() => update(i, (x) => ({ ...x, life: x.life - 5 }))}>−5</button>
                <button className="btn sm" onClick={() => setDetail(i)}>☠ {p.poison} · ⚔ {Math.max(...p.cmd)}</button>
                <button className="btn sm" onClick={() => update(i, (x) => ({ ...x, life: x.life + 5 }))}>+5</button>
              </div>
            </div>
          );
        })}
      </div>

      <Sheet open={setup} onClose={() => setSetup(false)} title="New game">
        <div className="stack">
          <div className="field"><span>Players</span>
            <div className="pills">{[2, 3, 4].map((n) => <button key={n} className={`pill ${game.count === n ? 'active' : ''}`} onClick={() => setGame(fresh(n, game.start))}>{n}</button>)}</div>
          </div>
          <div className="field"><span>Starting life</span>
            <div className="pills">{[20, 25, 30, 40].map((n) => <button key={n} className={`pill ${game.start === n ? 'active' : ''}`} onClick={() => setGame(fresh(game.count, n))}>{n}</button>)}</div>
          </div>
          {game.players.map((p, i) => (
            <input key={i} className="input" value={p.name} aria-label={`Player ${i + 1} name`} onChange={(e) => update(i, (x) => ({ ...x, name: e.target.value }))} />
          ))}
          <button className="btn primary block" onClick={() => { setGame(fresh(game.count, game.start)); setSetup(false); }}>Reset life totals</button>
        </div>
      </Sheet>

      <Sheet open={detail !== null} onClose={() => setDetail(null)} title={detail !== null ? game.players[detail].name : ''}>
        {detail !== null ? (
          <div className="stack">
            <div className="row-between"><span>Poison counters (10 loses)</span>
              <div className="stepper"><button onClick={() => update(detail, (x) => ({ ...x, poison: Math.max(0, x.poison - 1) }))}>−</button><span className="val">{game.players[detail].poison}</span><button onClick={() => update(detail, (x) => ({ ...x, poison: x.poison + 1 }))}>+</button></div>
            </div>
            <div className="small muted">Commander damage received (21 from one commander loses). Commander damage also reduces life.</div>
            {game.players.map((from, j) => j === detail ? null : (
              <div className="row-between" key={j}><span>From {from.name}</span>
                <div className="stepper">
                  <button onClick={() => update(detail, (x) => { x.cmd[j] = Math.max(0, x.cmd[j] - 1); return { ...x, life: x.life + 1 }; })}>−</button>
                  <span className="val">{game.players[detail].cmd[j]}</span>
                  <button onClick={() => update(detail, (x) => { x.cmd[j] += 1; return { ...x, life: x.life - 1 }; })}>+</button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
