import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './index.css';
import './i18n';
import { isTv } from './lib/tv';
import { installProfileGuard } from './lib/profiles';
import { installMissingImageFallback } from './lib/missingImages';

// Any API call can learn this device has to pick a profile; see lib/profiles.
installProfileGuard();
// A picture whose file is gone never shows as a broken image; see lib/missingImages.
installMissingImageFallback();

const render = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );

// TV mode's code and styles are a separate download, fetched only inside the
// Android TV app, and in place before the first screen draws.
if (isTv) {
  import('./tv').then(m => m.startTvMode()).finally(render);
} else {
  render();
}
