import { useEffect } from 'react';
import { useStore } from './store';
import Lobby from './screens/Lobby';
import Room from './screens/Room';
import GameTable from './screens/GameTable';
import Scoreboard from './screens/Scoreboard';
import BpSim from './screens/BpSim';
import ErrorBoundary from './components/ErrorBoundary';
import Toast from './components/Toast';
import AuthModal from './components/AuthModal';
import GachaBroadcastBanner from './components/GachaBroadcastBanner';
import './styles/shop-gacha.css';

export default function App() {
  const screen = useStore((s) => s.screen);
  const init = useStore((s) => s.init);

  useEffect(() => {
    init();
  }, [init]);

  return (
    <ErrorBoundary>
      <div className="app">
        <Toast />
        <GachaBroadcastBanner />
        <AuthModal />
        <div className="screen-stage" key={screen}>
          {screen === 'lobby' && <Lobby />}
          {screen === 'room' && <Room />}
          {screen === 'game' && <GameTable />}
          {screen === 'scoreboard' && <Scoreboard />}
          {screen === 'bp' && <BpSim />}
        </div>
      </div>
    </ErrorBoundary>
  );
}
