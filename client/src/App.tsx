import { applyTheme } from './lib/theme';
import { Routes, Route } from 'react-router-dom';
import { useEffect } from 'react';
import Dashboard from './pages/Dashboard';
import Settings from './pages/Settings';
import Calendar from './pages/Calendar';
import Profile from './pages/Profile';
import Player from './pages/Player';
import Plans from './pages/Plans';
import Library from './pages/Library';
import Album from './pages/Album';
import AiCleanupProgress from './components/ai/AiCleanupProgress';
import ScanProgress from './components/ScanProgress';
import AppShell from './components/AppShell';
import ProfileGate from './components/profiles/ProfileGate';
import TvRouteSync from './components/TvRouteSync';
import DesktopLinkSync from './components/DesktopLinkSync';
import { isTv } from './lib/tv';
import { applyGlass } from './lib/glass';
import './styles/tokens.css';
import './styles/shell.css';
import './styles/glass.css';

function App() {

  useEffect(() => {
    // Fetch settings to get the current theme
    fetch('/api/settings')
      .then(res => res.json())
      .then(data => {
        if (data.theme) {
          applyTheme(data.theme);
        }
        applyGlass(data.glass === true, data.glass_motion === true);
      })
      .catch(err => console.error('Failed to fetch theme:', err));
  }, []);

  // Who's using this device decides everything below it: see ProfileGate.
  return (
    <ProfileGate>
      <AppShell>
        <main className="animate-fade-in">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            {/* Not yet redesigned: still wrapped in the old page container so
                their existing layout holds until each one is migrated. */}
            <Route path="/plans" element={<Plans />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/library" element={<Library />} />
            <Route path="/library/:albumId" element={<Album />} />
            <Route path="/library/:albumId/:subId" element={<Album />} />
            <Route path="/player/:videoId/:workoutId" element={<Player />} />
            <Route path="/player/:videoId" element={<Player />} />
          </Routes>
        </main>

        {/* Renders nothing unless a bulk description clean-up is running, so a
            run started on an album keeps reporting across navigation. */}
        <AiCleanupProgress />
        {/* A library scan running in the background (Rescan, auto-scan). The
            TV has no folder settings, so it doesn't report them either. */}
        {!isTv && <ScanProgress />}
        {isTv && <TvRouteSync />}
        {/* Links from the website ("Add to Home Workout Hero"). */}
        {!isTv && <DesktopLinkSync />}
      </AppShell>
    </ProfileGate>
  );
}

export default App;
