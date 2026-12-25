import { PAINT_PRESETS, PLAYER_CARS, TIME_PRESETS, type TimeOfDay } from '../../game/assets';
import { useGameStore } from '../../game/store';

export function PauseMenu() {
  const carId = useGameStore((s) => s.carId);
  const paintId = useGameStore((s) => s.paintId);
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const muted = useGameStore((s) => s.muted);
  const setCarId = useGameStore((s) => s.setCarId);
  const setPaintId = useGameStore((s) => s.setPaintId);
  const setTimeOfDay = useGameStore((s) => s.setTimeOfDay);
  const toggleMute = useGameStore((s) => s.toggleMute);
  const togglePause = useGameStore((s) => s.togglePause);
  const startGame = useGameStore((s) => s.startGame);
  const resetToGarage = useGameStore((s) => s.resetToGarage);

  const todKeys: TimeOfDay[] = ['sunset', 'noon', 'neon'];

  return (
    <div className="modal-backdrop">
      <div className="pause-panel">
        <div>
          <h2 className="pause-title">已暂停 · PAUSED</h2>
          <p className="pause-sub">物理模拟、倒计时、社会车流与警车追踪已完全冻结</p>
          <div className="pause-actions">
            <button type="button" id="btn-resume" className="btn-menu-primary" onClick={togglePause}>
              继续突围 · RESUME
            </button>
            <button type="button" className="btn-menu-secondary" onClick={startGame}>
              重新开始 · RESTART
            </button>
            <button type="button" className="btn-menu-secondary" onClick={resetToGarage}>
              返回车库 · GARAGE
            </button>
            <button type="button" className="btn-menu-secondary" onClick={toggleMute}>
              音频状态：{muted ? '已静音' : '开启中'}
            </button>
          </div>
        </div>

        <div>
          <div className="pause-row-group">
            <h3 className="pause-section-title">时段光影 · LIGHTING</h3>
            <div className="chip-grid">
              {todKeys.map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`choice-chip ${timeOfDay === k ? 'active' : ''}`}
                  onClick={() => setTimeOfDay(k)}
                >
                  {TIME_PRESETS[k].name}
                </button>
              ))}
            </div>
          </div>

          <div className="pause-row-group">
            <h3 className="pause-section-title">切换车辆 · VEHICLE</h3>
            <div className="chip-grid">
              {PLAYER_CARS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`choice-chip ${carId === c.id ? 'active' : ''}`}
                  onClick={() => setCarId(c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          <div className="pause-row-group">
            <h3 className="pause-section-title">原厂车漆 · PAINT</h3>
            <div className="paint-swatches">
              {PAINT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  title={p.name}
                  className={`paint-swatch ${paintId === p.id ? 'active' : ''}`}
                  style={{ background: p.swatch }}
                  onClick={() => setPaintId(p.id)}
                />
              ))}
            </div>
          </div>

          <div className="pause-row-group" style={{ marginBottom: 0 }}>
            <h3 className="pause-section-title">操作指南 · CONTROLS</h3>
            <div className="key-guide">
              <div><span className="key-cap">W / ↑</span>加速油门</div>
              <div><span className="key-cap">S / ↓</span>重刹 / 倒车</div>
              <div><span className="key-cap">A / D</span>左右转向</div>
              <div><span className="key-cap">SPACE</span>手刹漂移</div>
              <div><span className="key-cap">SHIFT</span>氮气喷射</div>
              <div><span className="key-cap">C</span>三档视角</div>
              <div><span className="key-cap">R</span>复位回赛道</div>
              <div><span className="key-cap">ESC / P</span>暂停菜单</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
