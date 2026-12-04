/** The UI kit on its own page: http://localhost:4400/kit.html while the dev server runs. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import Gallery from './ui/Gallery';
import { KitProvider } from './ui';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <KitProvider>
      <Gallery />
    </KitProvider>
  </StrictMode>,
);
