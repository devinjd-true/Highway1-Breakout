import { useGameStore } from '../store/gameStore';
import {
  PAINT_PRESETS,
  TIME_PRESETS,
  type TeleportSpotId,
  type TimeOfDay,
} from '../types/contracts';

const TELEPORT_OPTIONS: { id: TeleportSpotId; label: string; sub: string }[] = [
  { id: 'santa-monica', label: 'Santa Monica 广场', sub: 'Pier & Ocean Ave' },
  { id: 'pch-wide', label: 'PCH 六车道海岸', sub: 'Malibu Coastal Run' },
  { id: 'bixby-bridge', label: 'Bixby 拱桥', sub: 'Big Sur Landmark' },
  { id: 'carmel', label: 'Carmel 小镇', sub: 'Cypress Village' },
];

export function PauseMenu() {
  const carId = useGameStore((s) => s.carId);
  const paintId = useGameStore((s) => s.paintId);
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const muted = useGameStore((s) => s.muted);
  const carsManifest = useGameStore((s) => s.carsManifest);
  const setCarId = useGameStore((s) => s.setCarId);
  const setPaintId = useGameStore((s) => s.setPaintId);
  const setTimeOfDay = useGameStore((s) => s.setTimeOfDay);
  const toggleMute = useGameStore((s) => s.toggleMute);
  const togglePause = useGameStore((s) => s.togglePause);
  const resetToGarage = useGameStore((s) => s.resetToGarage);
  const teleportTo = useGameStore((s) => s.teleportTo);

  const times: TimeOfDay[] = ['sunset', 'noon', 'neon'];
  const activePaint = PAINT_PRESETS.find((p) => p.id === paintId) ?? PAINT_PRESETS[0];

  return (
    <div className="pause-backdrop" role="dialog" aria-modal="true" aria-label="Pause Menu">
      <div className="pause-card">
        <div className="pause-header">
          <div>
            <div className="pause-kicker">PAUSED · 自由漫游暂停</div>
            <h2>一号公路 · 车库与快速传送</h2>
          </div>
          <button type="button" className="pause-close" onClick={togglePause}>
            继续驾驶 (Esc)
          </button>
        </div>

        <div className="pause-section">
          <div className="pause-sec-lbl">快速传送 · CA-1 TELEPORT</div>
          <div className="pause-teleport-grid">
            {TELEPORT_OPTIONS.map((spot) => (
              <button
                key={spot.id}
                type="button"
                className="pause-teleport-btn"
                onClick={() => teleportTo(spot.id)}
              >
                <span className="pause-tp-name">{spot.label}</span>
                <small className="pause-tp-sub">{spot.sub}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="pause-section">
          <div className="pause-sec-lbl">切换实车 · REAL CARS ({carsManifest.length})</div>
          <div className="pause-car-grid">
            {carsManifest.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`pause-car-btn ${carId === c.id ? 'active' : ''}`}
                onClick={() => setCarId(c.id)}
              >
                <div className="pause-car-top">
                  <span className="pause-car-name">{c.name}</span>
                  <span className="ca-plate-micro">{c.plate}</span>
                </div>
                <small>{c.brand} · {c.year} · {c.specs.hp} HP</small>
              </button>
            ))}
          </div>
        </div>

        <div className="pause-two-col">
          <div className="pause-section">
            <div className="pause-sec-lbl">原厂车漆 · PAINT · {activePaint.name}</div>
            <div className="swatch-list">
              {PAINT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  title={p.name}
                  aria-label={p.name}
                  aria-pressed={paintId === p.id}
                  className={`paint-swatch ${paintId === p.id ? 'active' : ''}`}
                  style={{ background: p.swatch }}
                  onClick={() => setPaintId(p.id)}
                />
              ))}
            </div>
          </div>

          <div className="pause-section">
            <div className="pause-sec-lbl">时段光影 · LIGHTING</div>
            <div className="pause-btn-row">
              {times.map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`pause-chip ${timeOfDay === t ? 'active' : ''}`}
                  onClick={() => setTimeOfDay(t)}
                >
                  {TIME_PRESETS[t].name}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="pause-controls-grid">
          <span><b>W / ↑</b> 点火 & 油门</span>
          <span><b>S / ↓</b> 刹车 / 倒车</span>
          <span><b>A / D</b> 转向</span>
          <span><b>Space</b> 手刹漂移</span>
          <span><b>Shift</b> 氮气 N₂O</span>
          <span><b>C</b> 切换视角</span>
          <span><b>M</b> 静音</span>
          <span><b>R</b> 回公路中心</span>
        </div>

        <div className="pause-footer">
          <div className="pause-controls-hint">
            撞击行人触发 CHP 通缉 · 甩开警车倒计时逃脱
          </div>
          <div className="pause-btn-row">
            <button type="button" className="pause-chip" onClick={toggleMute}>
              {muted ? '🔇 音效已关' : '🔊 音效已开'}
            </button>
            <button type="button" className="pause-chip" onClick={resetToGarage}>
              返回选车展厅
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
