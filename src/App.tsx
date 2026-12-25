import { GameScene } from './components/GameScene';
import { GarageOverlay } from './components/ui/GarageOverlay';
import { HUD } from './components/ui/HUD';
import { PauseMenu } from './components/ui/PauseMenu';
import { ResultsOverlay } from './components/ui/ResultsOverlay';
import { useGameStore } from './game/store';
import './styles/app.css';

export default function App() {
  const phase = useGameStore((s) => s.phase);

  return (
    <div className="app-root">
      <div className="canvas-layer">
        <GameScene />
      </div>

      {phase === 'garage' && <GarageOverlay />}
      {(phase === 'playing' || phase === 'paused') && <HUD />}
      {phase === 'paused' && <PauseMenu />}
      {(phase === 'finished' || phase === 'failed') && <ResultsOverlay />}
    </div>
  );
}
