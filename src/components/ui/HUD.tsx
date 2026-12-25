import { useMemo } from 'react';
import { CHECKPOINTS, getMinimapData, sampleTrack, worldToMinimap } from '../../game/track';
import { useGameStore } from '../../game/store';

function formatTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const s = Math.floor(clamped);
  const tenths = Math.floor((clamped - s) * 10);
  return `${String(s).padStart(2, '0')}.${tenths}`;
}

export function HUD() {
  const hud = useGameStore((s) => s.hud);
  const cameraMode = useGameStore((s) => s.cameraMode);
  const muted = useGameStore((s) => s.muted);
  const toggleMute = useGameStore((s) => s.toggleMute);
  const togglePause = useGameStore((s) => s.togglePause);
  const cycleCameraMode = useGameStore((s) => s.cycleCameraMode);

  // Precompute minimap polyline once
  const { pathD, cpDots } = useMemo(() => {
    const data = getMinimapData();
    const d = data.points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * 144 + 4).toFixed(1)} ${(p.y * 144 + 4).toFixed(1)}`)
      .join(' ');
    const dots = CHECKPOINTS.map((cp) => {
      const sp = sampleTrack(cp.s);
      const mp = worldToMinimap(sp.point.x, sp.point.z);
      return { id: cp.id, x: mp.x * 144 + 4, y: mp.y * 144 + 4, isFinish: cp.isFinish };
    });
    return { pathD: d, cpDots: dots };
  }, []);

  const playerMap = worldToMinimap(hud.playerX, hud.playerZ);
  const px = playerMap.x * 144 + 4;
  const py = playerMap.y * 144 + 4;

  // Curved RPM arc geometry (220 deg sweep)
  const rpmClamped = Math.min(1, Math.max(0.06, hud.rpm));
  const r = 74;
  const cx = 112;
  const cy = 96;
  const startAng = Math.PI * 0.78;
  const sweep = Math.PI * 1.44;
  const endAng = startAng + sweep * rpmClamped;
  const redAng = startAng + sweep * 0.82;
  const polar = (a: number) => ({
    x: cx + Math.cos(a) * r,
    y: cy + Math.sin(a) * r,
  });
  const bgStart = polar(startAng);
  const bgEnd = polar(startAng + sweep);
  const fillEnd = polar(endAng);
  const redStart = polar(redAng);

  const arcPath = (a0: number, a1: number) => {
    const p0 = polar(a0);
    const p1 = polar(a1);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    return `M ${p0.x.toFixed(1)} ${p0.y.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  };
  void bgStart;
  void bgEnd;
  void fillEnd;
  void redStart;

  const camLabel = cameraMode === 'horizon' ? '远距' : cameraMode === 'chase' ? '近距' : '车头';

  return (
    <>
      {/* Dynamic edge speed lines during Nitro */}
      <div className="nitro-speedlines" style={{ opacity: hud.isNitro ? 0.92 : 0 }} />
      {/* Brief crimson hit vignette on collisions */}
      <div className="impact-vignette" style={{ opacity: hud.hitFlash * 0.85 }} />

      <div className="hud-layer">
        {/* Top-left Score */}
        <div className="hud-score-badge">
          <span className="hud-score-label">SCORE</span>
          <span className="hud-score-value">{hud.score.toLocaleString()}</span>
        </div>

        {/* Top-center Checkpoint & Countdown */}
        <div className="hud-top-center">
          <div className={`hud-timer ${hud.timeLeft < 10 ? 'urgent' : ''}`}>{formatTime(hud.timeLeft)}</div>
          <div className="hud-cp-row">
            <span>
              CP {Math.min(hud.checkpointIndex + 1, hud.totalCheckpoints)}/{hud.totalCheckpoints}
            </span>
            <span style={{ color: '#ff9b54' }}>{hud.checkpointLabel}</span>
            <span>{(hud.distanceLeftM / 1000).toFixed(2)} KM</span>
          </div>
          <div className="hud-progress-track">
            <div className="hud-progress-fill" style={{ width: `${hud.progress * 100}%` }} />
          </div>
        </div>

        {/* Top-right GTA-style Wanted Stars & Controls */}
        <div className="hud-top-right">
          <div className="wanted-stars" aria-label={`通缉星级 ${hud.wantedStars} 星`}>
            {[1, 2, 3, 4, 5].map((n) => {
              const active = n <= hud.wantedStars;
              const cls = !active
                ? 'wanted-star'
                : hud.wantedFlash
                  ? n % 2 === 1
                    ? 'wanted-star active-red'
                    : 'wanted-star active-blue'
                  : n % 2 === 1
                    ? 'wanted-star active-blue'
                    : 'wanted-star active-red';
              return (
                <span key={n} className={cls}>
                  ★
                </span>
              );
            })}
          </div>
          <div className="hud-actions">
            <button type="button" className="hud-icon-btn" onClick={cycleCameraMode}>
              视角·{camLabel} [C]
            </button>
            <button type="button" className="hud-icon-btn" onClick={toggleMute}>
              {muted ? '静音' : '音效'}
            </button>
            <button type="button" id="btn-pause" className="hud-icon-btn" onClick={togglePause}>
              暂停 [P]
            </button>
          </div>
        </div>

        {/* Center-upper Forza-style Skill Chain */}
        {(hud.skillChainScore > 0 || hud.chainBrokenFlash > 0) && (
          <div className="skill-chain">
            {hud.chainBrokenFlash > 0 ? (
              <div className="skill-broken">技能链中断 · BROKEN</div>
            ) : (
              <>
                <div className="skill-top-line">
                  <span className="skill-pts">{hud.skillChainScore.toLocaleString()}</span>
                  <span className="skill-mult">×{hud.skillMultiplier.toFixed(1)}</span>
                </div>
                <div className="skill-label">{hud.activeSkillLabel}</div>
                <div className="skill-bar">
                  <div className="skill-bar-fill" style={{ width: `${hud.skillTimerNorm * 100}%` }} />
                </div>
              </>
            )}
          </div>
        )}

        {/* Bottom-left Route Minimap */}
        <div className="minimap-wrap">
          <svg width="152" height="152" viewBox="0 0 152 152">
            <path d={pathD} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
            <path d={pathD} fill="none" stroke="rgba(255,255,255,0.72)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            {cpDots.map((cp) => (
              <circle
                key={cp.id}
                cx={cp.x}
                cy={cp.y}
                r={cp.isFinish ? 4.2 : 2.6}
                fill={cp.isFinish ? '#ffd15c' : '#ff7c38'}
              />
            ))}
            {hud.policeBlips.map((b, i) => (
              <circle
                key={i}
                cx={worldToMinimap(b.x, b.z).x * 144 + 4}
                cy={worldToMinimap(b.x, b.z).y * 144 + 4}
                r={b.isRoadblock ? 3.8 : 3.2}
                fill={hud.wantedFlash ? '#ff2947' : '#1a9fff'}
                stroke="#ffffff"
                strokeWidth="0.9"
              />
            ))}
            <circle cx={px} cy={py} r="4.8" fill="#ffffff" stroke="#ff7c38" strokeWidth="1.8" />
          </svg>
          <div className="minimap-label">CA-1 · BIG SUR</div>
        </div>

        {/* Bottom-right Curved Tachometer + Speed + Gear + Nitro */}
        <div className="tacho-cluster">
          <svg className="tacho-svg" viewBox="0 0 210 165">
            <path
              d={arcPath(startAng, startAng + sweep)}
              fill="none"
              stroke="rgba(255,255,255,0.16)"
              strokeWidth="10"
              strokeLinecap="round"
            />
            <path
              d={arcPath(redAng, startAng + sweep)}
              fill="none"
              stroke="rgba(255, 41, 71, 0.55)"
              strokeWidth="10"
              strokeLinecap="round"
            />
            <path
              d={arcPath(startAng, endAng)}
              fill="none"
              stroke={hud.isNitro ? '#2be4ff' : rpmClamped > 0.82 ? '#ff2947' : '#ff983f'}
              strokeWidth="10"
              strokeLinecap="round"
            />
          </svg>
          <div className="tacho-readout">
            <div className="tacho-speed">{hud.speedKmh}</div>
            <div className="tacho-unit-row">
              <span className="tacho-unit">KM/H</span>
              <span className="tacho-gear">G{hud.gear}</span>
            </div>
          </div>
          <div className="nitro-meter">
            <span className="nitro-label">N₂O</span>
            <div className="nitro-track">
              <div className="nitro-fill" style={{ width: `${hud.nitro}%` }} />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
