import { useMemo } from 'react';
import { useGameStore } from '../store/gameStore';
import {
  BRIDGE_SPAN,
  SANTA_MONICA,
  TELEPORT_SPOTS,
  TOWN_BUILDINGS,
  getRealMinimapData,
  sampleTrack,
  worldToMinimap,
} from '../world/worldMap';

const MAP_SIZE = 160;
const TACH_CX = 90;
const TACH_CY = 74;
const TACH_R = 62;
const TACH_START_DEG = 160;
const TACH_SWEEP_DEG = 220;
const TACH_ARC_LEN = (TACH_R * TACH_SWEEP_DEG * Math.PI) / 180; // ~238.06

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildArcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const start = polarToCartesian(cx, cy, r, startDeg);
  const end = polarToCartesian(cx, cy, r, endDeg);
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const TACH_BG_PATH = buildArcPath(TACH_CX, TACH_CY, TACH_R, TACH_START_DEG, TACH_START_DEG + TACH_SWEEP_DEG);
const TACH_REDLINE_PATH = buildArcPath(TACH_CX, TACH_CY, TACH_R, TACH_START_DEG + TACH_SWEEP_DEG * 0.82, TACH_START_DEG + TACH_SWEEP_DEG);

const TACH_TICKS = Array.from({ length: 9 }, (_, i) => {
  const frac = i / 8;
  const deg = TACH_START_DEG + frac * TACH_SWEEP_DEG;
  const inner = polarToCartesian(TACH_CX, TACH_CY, TACH_R - 9, deg);
  const outer = polarToCartesian(TACH_CX, TACH_CY, TACH_R - 4, deg);
  return { i, frac, x1: inner.x, y1: inner.y, x2: outer.x, y2: outer.y };
});

export function HUD() {
  const hud = useGameStore((s) => s.hud);
  const cameraMode = useGameStore((s) => s.cameraMode);
  const muted = useGameStore((s) => s.muted);
  const cycleCameraMode = useGameStore((s) => s.cycleCameraMode);
  const toggleMute = useGameStore((s) => s.toggleMute);
  const togglePause = useGameStore((s) => s.togglePause);

  const mapData = useMemo(() => getRealMinimapData(), []);
  const landPathD = useMemo(
    () =>
      mapData.landPoly
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * MAP_SIZE).toFixed(1)} ${(p.y * MAP_SIZE).toFixed(1)}`)
        .join(' ') + ' Z',
    [mapData]
  );
  const pchPathD = useMemo(
    () =>
      mapData.pchPath
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * MAP_SIZE).toFixed(1)} ${(p.y * MAP_SIZE).toFixed(1)}`)
        .join(' '),
    [mapData]
  );

  // Miniature street-block markers for Santa Monica & Carmel derived from real town footprints
  const townBlocks = useMemo(
    () =>
      TOWN_BUILDINGS.map((b) => {
        const p1 = worldToMinimap(b.minX, b.minZ);
        const p2 = worldToMinimap(b.maxX, b.maxZ);
        const x = Math.min(p1.x, p2.x) * MAP_SIZE;
        const y = Math.min(p1.y, p2.y) * MAP_SIZE;
        const w = Math.max(2.6, Math.abs(p2.x - p1.x) * MAP_SIZE);
        const h = Math.max(1.8, Math.abs(p2.y - p1.y) * MAP_SIZE);
        return { id: b.id, town: b.town, x, y, w, h };
      }),
    []
  );

  const bixbyPt = useMemo(() => {
    const mid = sampleTrack((BRIDGE_SPAN.start + BRIDGE_SPAN.end) * 0.5);
    return worldToMinimap(mid.point.x, mid.point.z);
  }, []);
  const smPt = useMemo(
    () => worldToMinimap(SANTA_MONICA.plaza.spawnX, SANTA_MONICA.plaza.spawnZ),
    []
  );
  const cmPt = useMemo(
    () => worldToMinimap(TELEPORT_SPOTS.carmel.x, TELEPORT_SPOTS.carmel.z),
    []
  );

  const playerPt = worldToMinimap(hud.playerX, hud.playerZ);
  const headingDeg = (-hud.playerHeading * 180) / Math.PI;

  const clampedRpm = Math.max(0, Math.min(1, hud.rpm));
  const rpmDash = clampedRpm * TACH_ARC_LEN;
  const needleTip = polarToCartesian(
    TACH_CX,
    TACH_CY,
    TACH_R,
    TACH_START_DEG + clampedRpm * TACH_SWEEP_DEG
  );

  const arcColor = clampedRpm > 0.85 ? '#ff2947' : hud.isNitro ? '#2be4ff' : '#ff8c38';
  const showWanted = hud.wantedStars > 0;

  return (
    <div className="hud-layer">
      {/* Screen speedlines & impact vignette */}
      <div className="nitro-speedlines" style={{ opacity: hud.isNitro ? 0.85 : 0 }} />
      <div className="impact-vignette" style={{ opacity: hud.hitFlash }} />

      {/* Top bar: Score | Wanted (STRICTLY HIDDEN at 0 stars!) + Utility buttons */}
      <div className="hud-top">
        <div className="hud-score-chip">
          <span className="hud-chip-lbl">SCORE</span>
          <strong className="hud-chip-val">{hud.score.toLocaleString()}</strong>
        </div>

        <div className="hud-top-right">
          {showWanted && (
            <div className={`wanted-widget active ${hud.isEscaping ? 'escaping' : ''}`}>
              <div className="wanted-stars-row" aria-label={`Wanted level ${hud.wantedStars}`}>
                {[1, 2, 3, 4, 5].map((st) => {
                  const filled = st <= hud.wantedStars;
                  const tint = filled
                    ? hud.isEscaping
                      ? hud.wantedFlash
                        ? '#f8fafc'
                        : '#6b7280'
                      : hud.wantedFlash
                        ? '#ff2947'
                        : '#26aaff'
                    : 'rgba(255,255,255,0.20)';
                  return (
                    <svg key={st} viewBox="0 0 24 24" className="wanted-star" style={{ fill: tint }}>
                      <path d="M12 2l2.9 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l7.1-1.01L12 2z" />
                    </svg>
                  );
                })}
              </div>
              {hud.isEscaping ? (
                <div className="escape-timer-badge">逃脱倒计时 {hud.escapeTimer.toFixed(1)}s</div>
              ) : (
                <div className="chase-badge">CHP 追捕 · {hud.activePoliceCount} 台</div>
              )}
            </div>
          )}

          <div className="hud-util-btns">
            <button type="button" className="hud-icon-btn" onClick={cycleCameraMode} title="切换视角 (C)">
              {cameraMode === 'horizon' ? '远' : cameraMode === 'chase' ? '近' : '盖'}
            </button>
            <button type="button" className="hud-icon-btn" onClick={toggleMute} title="静音 (M)">
              {muted ? '🔇' : '🔊'}
            </button>
            <button type="button" className="hud-icon-btn" onClick={togglePause} title="暂停 (Esc)">
              ❚❚
            </button>
          </div>
        </div>
      </div>

      {/* Wanted Cleared Toast */}
      {hud.wantedClearedTimer > 0 && (
        <div className="wanted-cleared-toast">摆脱通缉 · WANTED CLEARED</div>
      )}

      {/* Center Skill Chain Pill */}
      {hud.skillChainScore > 0 && (
        <div className="skill-chain-banner">
          <div className="skill-label">{hud.activeSkillLabel || 'SKILL CHAIN'}</div>
          <div className="skill-value">
            +{hud.skillChainScore.toLocaleString()}{' '}
            <span className="skill-mult">×{hud.skillMultiplier.toFixed(1)}</span>
          </div>
          <div className="skill-bar-bg">
            <div
              className="skill-bar-fill"
              style={{ width: `${Math.max(0, Math.min(100, Math.round(hud.skillTimerNorm * 100)))}%` }}
            />
          </div>
        </div>
      )}

      {hud.skillChainScore === 0 && hud.chainBrokenFlash > 0.08 && (
        <div className="skill-broken-toast" style={{ opacity: Math.min(1, hud.chainBrokenFlash) }}>
          技能链中断 · CHAIN BROKEN
        </div>
      )}

      {/* Engine Ignition Prompt */}
      {hud.ignitionState === 'off' && (
        <div className="ignition-prompt">
          <span className="ign-key">W</span> / <span className="ign-key">↑</span> 点火启动引擎
        </div>
      )}
      {hud.ignitionState === 'cranking' && (
        <div className="ignition-prompt cranking">ENGINE IGNITING · 冷启动点火中…</div>
      )}

      {/* Bottom Corners: Real CA Coastline Minimap | Zone Banner + Curved Tachometer */}
      <div className="hud-bottom">
        <div className="minimap-shell">
          <svg viewBox={`0 0 ${MAP_SIZE} ${MAP_SIZE}`} className="minimap-svg">
            <defs>
              <linearGradient id="caOceanGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#071c32" />
                <stop offset="100%" stopColor="#123d62" />
              </linearGradient>
              <linearGradient id="caLandGrad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#35463a" />
                <stop offset="100%" stopColor="#232c28" />
              </linearGradient>
            </defs>

            {/* Pacific Ocean West */}
            <rect width={MAP_SIZE} height={MAP_SIZE} fill="url(#caOceanGrad)" />
            {/* Coastal surf & shoreline */}
            <path d={landPathD} fill="url(#caLandGrad)" stroke="#7ab8cc" strokeWidth="1.2" strokeOpacity="0.55" />

            {/* Santa Monica & Carmel street-block markers */}
            <rect
              x={smPt.x * MAP_SIZE - 2}
              y={smPt.y * MAP_SIZE - 13}
              width="24"
              height="16"
              rx="2"
              fill="rgba(218, 228, 214, 0.14)"
              stroke="rgba(255, 255, 255, 0.16)"
              strokeWidth="0.6"
            />
            <rect
              x={cmPt.x * MAP_SIZE - 2}
              y={cmPt.y * MAP_SIZE - 8}
              width="22"
              height="16"
              rx="2"
              fill="rgba(218, 228, 214, 0.14)"
              stroke="rgba(255, 255, 255, 0.16)"
              strokeWidth="0.6"
            />
            {townBlocks.map((tb) => (
              <rect
                key={tb.id}
                x={tb.x}
                y={tb.y}
                width={tb.w}
                height={tb.h}
                rx="0.4"
                fill={tb.town === 'santa-monica' ? '#cbd5e1' : '#d6d3c4'}
                fillOpacity="0.58"
              />
            ))}

            {/* Santa Monica Pier extending West */}
            <line
              x1={mapData.pierPts[0].x * MAP_SIZE}
              y1={mapData.pierPts[0].y * MAP_SIZE}
              x2={mapData.pierPts[1].x * MAP_SIZE}
              y2={mapData.pierPts[1].y * MAP_SIZE}
              stroke="#ffd478"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
            <circle
              cx={mapData.pierPts[1].x * MAP_SIZE}
              cy={mapData.pierPts[1].y * MAP_SIZE}
              r="1.9"
              fill="#ff8f44"
            />

            {/* 6-lane Highway 1 PCH */}
            <path
              d={pchPathD}
              fill="none"
              stroke="rgba(10, 14, 22, 0.72)"
              strokeWidth="4.2"
              strokeLinecap="round"
            />
            <path
              d={pchPathD}
              fill="none"
              stroke="#e9c861"
              strokeWidth="2.2"
              strokeLinecap="round"
            />

            {/* Key landmark markers */}
            <circle cx={smPt.x * MAP_SIZE} cy={smPt.y * MAP_SIZE} r="2.7" fill="#38e8ff" stroke="#0b1622" strokeWidth="0.7" />
            <circle cx={bixbyPt.x * MAP_SIZE} cy={bixbyPt.y * MAP_SIZE} r="2.7" fill="#ffffff" stroke="#0b1622" strokeWidth="0.7" />
            <circle cx={cmPt.x * MAP_SIZE} cy={cmPt.y * MAP_SIZE} r="2.7" fill="#6ef094" stroke="#0b1622" strokeWidth="0.7" />

            <text x={bixbyPt.x * MAP_SIZE + 6} y={bixbyPt.y * MAP_SIZE + 2.5} fontSize="6.2" fill="#e2e8f0" fontFamily="JetBrains Mono" fontWeight="700">
              BIXBY
            </text>

            {/* Police blips ONLY when wanted */}
            {showWanted &&
              hud.policeBlips.map((pb, i) => {
                const mp = worldToMinimap(pb.x, pb.z);
                return (
                  <circle
                    key={i}
                    cx={mp.x * MAP_SIZE}
                    cy={mp.y * MAP_SIZE}
                    r="3.2"
                    fill={hud.wantedFlash ? '#ff2947' : '#26b0ff'}
                    stroke="#ffffff"
                    strokeWidth="0.9"
                  />
                );
              })}

            {/* Player directional arrow */}
            <g transform={`translate(${playerPt.x * MAP_SIZE} ${playerPt.y * MAP_SIZE}) rotate(${headingDeg})`}>
              <polygon points="0,-6.2 4.2,4.2 0,1.9 -4.2,4.2" fill="#ff7c38" stroke="#ffffff" strokeWidth="1" />
            </g>

            {/* Compass */}
            <text x="8" y="13" fontSize="8.5" fill="#9bc2df" fontFamily="JetBrains Mono" fontWeight="700">W·海</text>
            <text x="128" y="13" fontSize="8.5" fill="#9bc2df" fontFamily="JetBrains Mono" fontWeight="700">E·山</text>
            <text x="77" y="11" fontSize="8.5" fill="#ffffff" fontFamily="JetBrains Mono" fontWeight="700">N</text>
          </svg>
          <div className="minimap-caption">CA-1 · REAL COAST</div>
        </div>

        <div className="hud-bottom-right">
          {hud.zoneBannerAlpha > 0.05 && (
            <div className="zone-banner" style={{ opacity: Math.min(1, hud.zoneBannerAlpha) }}>
              <div className="zone-title">{hud.zoneTitle}</div>
              <div className="zone-subtitle">{hud.zoneSubtitle}</div>
            </div>
          )}

          <div className="tach-cluster">
            <svg viewBox="0 0 180 112" className="tach-svg">
              {/* Base track */}
              <path
                d={TACH_BG_PATH}
                fill="none"
                stroke="rgba(255,255,255,0.12)"
                strokeWidth="8"
                strokeLinecap="round"
              />
              {/* Redline guide */}
              <path
                d={TACH_REDLINE_PATH}
                fill="none"
                stroke="rgba(255,41,71,0.38)"
                strokeWidth="8"
                strokeLinecap="round"
              />
              {/* Tick marks */}
              {TACH_TICKS.map((t) => (
                <line
                  key={t.i}
                  x1={t.x1}
                  y1={t.y1}
                  x2={t.x2}
                  y2={t.y2}
                  stroke={t.frac >= 0.82 ? 'rgba(255,70,95,0.75)' : 'rgba(255,255,255,0.32)'}
                  strokeWidth={t.i % 2 === 0 ? '1.5' : '0.9'}
                />
              ))}
              {/* Sweeping active RPM arc */}
              <path
                d={TACH_BG_PATH}
                fill="none"
                stroke={arcColor}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={`${rpmDash} 320`}
              />
              {/* Glowing tip indicator */}
              {clampedRpm > 0.01 && (
                <circle cx={needleTip.x} cy={needleTip.y} r="4.5" fill="#ffffff" stroke={arcColor} strokeWidth="2" />
              )}
            </svg>

            <div className="tach-readout">
              <div className="tach-speed">{String(Math.round(hud.speedKmh)).padStart(3, '0')}</div>
              <div className="tach-unit-row">
                <span className="tach-unit">KM/H</span>
                <span className={`tach-gear ${hud.ignitionState === 'off' ? 'park' : ''}`}>
                  {hud.ignitionState === 'off' ? 'P' : `D${Math.max(1, Math.min(6, hud.gear))}`}
                </span>
              </div>
            </div>

            <div className="nitro-bar-wrap">
              <span className="nitro-lbl">N₂O</span>
              <div className="nitro-track">
                <div
                  className="nitro-fill"
                  style={{ width: `${Math.max(0, Math.min(100, hud.nitro))}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
