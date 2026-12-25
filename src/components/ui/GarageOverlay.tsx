import { PAINT_PRESETS, PLAYER_CARS, TIME_PRESETS, getCarSpec, type TimeOfDay } from '../../game/assets';
import { audioEngine } from '../../game/audio';
import { useGameStore } from '../../game/store';

export function GarageOverlay() {
  const carId = useGameStore((s) => s.carId);
  const paintId = useGameStore((s) => s.paintId);
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const setCarId = useGameStore((s) => s.setCarId);
  const setPaintId = useGameStore((s) => s.setPaintId);
  const setTimeOfDay = useGameStore((s) => s.setTimeOfDay);
  const startGame = useGameStore((s) => s.startGame);

  const activeSpec = getCarSpec(carId);
  const todKeys: TimeOfDay[] = ['sunset', 'noon', 'neon'];

  return (
    <div className="garage-overlay">
      <header className="garage-header">
        <div>
          <div className="garage-brand-kicker">CALIFORNIA ROUTE 1 · BIG SUR</div>
          <h1 className="garage-title">一号公路：极速突围</h1>
          <p className="garage-subtitle">4.9 KM 悬崖海岸突围 · 比克斯比拱桥 · 5 星动态警匪追捕</p>
        </div>

        <div className="tod-pills" role="group" aria-label="时段光影">
          {todKeys.map((k) => (
            <button
              key={k}
              type="button"
              id={`tod-btn-${k}`}
              className={`tod-pill ${timeOfDay === k ? 'active' : ''}`}
              onClick={() => setTimeOfDay(k)}
            >
              {TIME_PRESETS[k].name}
            </button>
          ))}
        </div>
      </header>

      <div className="garage-body">
        <div className="car-picker-col">
          {PLAYER_CARS.map((car) => (
            <button
              key={car.id}
              type="button"
              id={`car-btn-${car.id}`}
              className={`car-option ${carId === car.id ? 'active' : ''}`}
              onClick={() => setCarId(car.id)}
            >
              <div className="car-option-top">
                <span className="car-option-name">{car.name}</span>
                <span className="car-option-tag">{car.tag}</span>
              </div>
              <div className="car-option-desc">{car.subtitle}</div>
            </button>
          ))}

          <div className="spec-panel">
            <div className="spec-row">
              <span className="spec-label">极速</span>
              <div className="spec-track">
                <div className="spec-fill" style={{ width: `${(activeSpec.topSpeedKmh / 360) * 100}%` }} />
              </div>
              <span className="spec-val">{activeSpec.topSpeedKmh}</span>
            </div>
            <div className="spec-row">
              <span className="spec-label">加速</span>
              <div className="spec-track">
                <div className="spec-fill" style={{ width: `${activeSpec.accel}%` }} />
              </div>
              <span className="spec-val">{activeSpec.accel}</span>
            </div>
            <div className="spec-row">
              <span className="spec-label">漂移</span>
              <div className="spec-track">
                <div className="spec-fill" style={{ width: `${activeSpec.drift}%` }} />
              </div>
              <span className="spec-val">{activeSpec.drift}</span>
            </div>
            <div className="spec-row">
              <span className="spec-label">操控</span>
              <div className="spec-track">
                <div className="spec-fill" style={{ width: `${activeSpec.handling}%` }} />
              </div>
              <span className="spec-val">{activeSpec.handling}</span>
            </div>
          </div>
        </div>

        <div className="garage-cta-col">
          <div className="paint-bar">
            <span className="paint-label">原厂车漆</span>
            <div className="paint-swatches">
              {PAINT_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  title={p.name}
                  aria-label={p.name}
                  className={`paint-swatch ${paintId === p.id ? 'active' : ''}`}
                  style={{ background: p.swatch }}
                  onClick={() => setPaintId(p.id)}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            id="btn-start-run"
            className="btn-start"
            onClick={() => {
              audioEngine.unlock();
              startGame();
            }}
          >
            <span>开始突围 · START</span>
          </button>

          <div className="garage-hints">
            WASD 驾驶 · SPACE 手刹漂移 · SHIFT 氮气 · C 视角 · R 复位 · ESC 暂停
          </div>
        </div>
      </div>
    </div>
  );
}
