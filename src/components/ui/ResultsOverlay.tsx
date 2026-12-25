import { useGameStore } from '../../game/store';

export function ResultsOverlay() {
  const stats = useGameStore((s) => s.finalStats);
  const startGame = useGameStore((s) => s.startGame);
  const resetToGarage = useGameStore((s) => s.resetToGarage);

  if (!stats) return null;

  return (
    <div className="modal-backdrop">
      <div className="results-panel">
        <div className="results-grade">{stats.grade}</div>
        <h2 className="pause-title" style={{ marginBottom: 6 }}>
          {stats.won ? '突围成功 · BREAKOUT COMPLETE' : '时间耗尽 · TIME EXPIRED'}
        </h2>
        <p className="pause-sub" style={{ marginBottom: 12 }}>
          {stats.won ? `恭喜冲过 Malibu 终点线 · 总分 ${stats.score.toLocaleString()}` : `再试一次，串联漂移与近距离超车续命！`}
        </p>

        <div className="results-grid">
          <div className="stat-cell">
            <div className="stat-cell-k">最高时速</div>
            <div className="stat-cell-v">{stats.maxSpeedKmh} <small style={{ fontSize: 13 }}>KM/H</small></div>
          </div>
          <div className="stat-cell">
            <div className="stat-cell-k">最高技能链</div>
            <div className="stat-cell-v">×{stats.maxMultiplier.toFixed(1)}</div>
          </div>
          <div className="stat-cell">
            <div className="stat-cell-k">最长漂移</div>
            <div className="stat-cell-v">{stats.longestDriftM} <small style={{ fontSize: 13 }}>M</small></div>
          </div>
          <div className="stat-cell">
            <div className="stat-cell-k">贴身超车</div>
            <div className="stat-cell-v">{stats.nearMissCount}</div>
          </div>
          <div className="stat-cell">
            <div className="stat-cell-k">用时</div>
            <div className="stat-cell-v">{stats.elapsed.toFixed(1)}s</div>
          </div>
          <div className="stat-cell">
            <div className="stat-cell-k">最高通缉</div>
            <div className="stat-cell-v" style={{ color: '#ff2947' }}>{'★'.repeat(stats.wantedStarsMax)}</div>
          </div>
        </div>

        <div className="results-btns">
          <button type="button" className="btn-menu-primary" onClick={startGame}>
            再次突围 · PLAY AGAIN
          </button>
          <button type="button" className="btn-menu-secondary" onClick={resetToGarage}>
            返回车库 · GARAGE
          </button>
        </div>
      </div>
    </div>
  );
}
