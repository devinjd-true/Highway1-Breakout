import { audioEngine } from '../audio/audioEngine';
import { useGameStore } from '../store/gameStore';
import {
  PAINT_PRESETS,
  TIME_PRESETS,
  type TimeOfDay,
} from '../types/contracts';

function formatTris(tris: number): string {
  if (!tris || tris <= 0) return 'HD Mesh';
  if (tris >= 1000) return `${Math.round(tris / 1000)}K tris`;
  return `${tris} tris`;
}

export function GarageOverlay() {
  const carId = useGameStore((s) => s.carId);
  const paintId = useGameStore((s) => s.paintId);
  const timeOfDay = useGameStore((s) => s.timeOfDay);
  const carsManifest = useGameStore((s) => s.carsManifest);
  const setCarId = useGameStore((s) => s.setCarId);
  const setPaintId = useGameStore((s) => s.setPaintId);
  const setTimeOfDay = useGameStore((s) => s.setTimeOfDay);
  const startGame = useGameStore((s) => s.startGame);

  const car = carsManifest.find((c) => c.id === carId) ?? carsManifest[0];
  const times: TimeOfDay[] = ['sunset', 'noon', 'neon'];
  const activePaint = PAINT_PRESETS.find((p) => p.id === paintId) ?? PAINT_PRESETS[0];

  if (!car) return null;

  return (
    <div className="garage-overlay">
      <header className="garage-header">
        <div className="garage-brand-block">
          <div className="garage-brand-kicker">CALIFORNIA HIGHWAY 1 · OPEN WORLD 2.0</div>
          <h1 className="garage-title">一号公路：极速突围</h1>
          <p className="garage-subtitle">
            Santa Monica Pier → Malibu → Big Sur → Bixby Bridge → Carmel-by-the-Sea
          </p>
        </div>

        <div className="tod-pills" role="tablist" aria-label="Time of day">
          {times.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={timeOfDay === t}
              className={`tod-pill ${timeOfDay === t ? 'active' : ''}`}
              onClick={() => setTimeOfDay(t)}
            >
              {TIME_PRESETS[t].name}
            </button>
          ))}
        </div>
      </header>

      <div className="garage-main-v2">
        {/* Compact left-edge spec card (276px) keeping front nose, headlights & CA plate completely clear */}
        <aside className="garage-spec-card">
          <div className="car-tag-row">
            <span className="car-tag">{car.brand} · {car.year}</span>
            <span className="ca-plate-mini" title={`California DMV Plate: ${car.plate}`}>
              <span className="ca-plate-mini-hdr">California</span>
              <span className="ca-plate-mini-num">{car.plate}</span>
            </span>
          </div>

          <h2 className="car-name">{car.name}</h2>
          <p className="car-subtitle">
            {car.specs.hp} HP · {formatTris(car.triangles)} · {car.tag}
          </p>
          <p className="car-desc">{car.subtitle}</p>

          <div className="spec-bars">
            <div className="spec-row">
              <span>极速 SPEED</span>
              <div className="spec-track">
                <div
                  className="spec-fill"
                  style={{ width: `${Math.min(100, (car.specs.topSpeedKmh / 340) * 100)}%` }}
                />
              </div>
              <strong>{car.specs.topSpeedKmh}</strong>
            </div>
            <div className="spec-row">
              <span>加速 ACCEL</span>
              <div className="spec-track">
                <div className="spec-fill" style={{ width: `${Math.min(100, car.specs.accel)}%` }} />
              </div>
              <strong>{car.specs.accel}</strong>
            </div>
            <div className="spec-row">
              <span>漂移 DRIFT</span>
              <div className="spec-track">
                <div className="spec-fill" style={{ width: `${Math.min(100, car.specs.drift)}%` }} />
              </div>
              <strong>{car.specs.drift}</strong>
            </div>
            <div className="spec-row">
              <span>操控 HANDL</span>
              <div className="spec-track">
                <div className="spec-fill" style={{ width: `${Math.min(100, car.specs.handling)}%` }} />
              </div>
              <strong>{car.specs.handling}</strong>
            </div>
          </div>

          <div className="paint-section">
            <div className="paint-row-hdr">
              <span className="row-label">原厂清漆</span>
              <span className="paint-name">{activePaint.name}</span>
            </div>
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
        </aside>

        <button
          type="button"
          className="cta-drive-btn"
          onClick={() => {
            audioEngine.unlock();
            startGame();
          }}
        >
          进入加州一号公路 · DRIVE →
        </button>
      </div>

      {/* Bottom 7-car horizontal selector strip */}
      <footer
        className="garage-car-strip"
        style={{ gridTemplateColumns: `repeat(${Math.max(1, carsManifest.length)}, minmax(0, 1fr))` }}
      >
        {carsManifest.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`car-chip ${carId === c.id ? 'active' : ''}`}
            onClick={() => setCarId(c.id)}
          >
            <div className="car-chip-top">
              <span className="car-chip-brand">{c.brand}</span>
              <span className="car-chip-plate">{c.plate}</span>
            </div>
            <div className="car-chip-name">{c.name}</div>
            <div className="car-chip-meta">
              {c.year} · {c.specs.hp} HP · {formatTris(c.triangles)}
            </div>
          </button>
        ))}
      </footer>
    </div>
  );
}
