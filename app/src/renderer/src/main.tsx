import React, { Suspense, lazy } from 'react'
import ReactDOM from 'react-dom/client'
import './styles/global.css'
import './styles/galleryAndSearch.css'
import './styles/v11Features.css'

// Route-level code splitting: lightweight desktop widgets (#island, #lyrics, #mini) avoid parsing & retaining the 1.3MB main App + AudioEngine bundle
const App = lazy(() => import('./App'))
const DesktopLyricsWidget = lazy(() =>
  import('./components/DesktopLyricsWidget').then((m) => ({ default: m.DesktopLyricsWidget }))
)
const DynamicIslandWidget = lazy(() =>
  import('./components/DynamicIslandWidget').then((m) => ({ default: m.DynamicIslandWidget }))
)
const MiniWidget = lazy(() =>
  import('./components/MiniWidget').then((m) => ({ default: m.MiniWidget }))
)

const routeHash = window.location.hash
const isMiniRoute = routeHash === '#mini'
const isLyricsRoute = routeHash === '#lyrics'
const isIslandRoute = routeHash === '#island'
if (!isMiniRoute && !isLyricsRoute && !isIslandRoute) {
  document.body.classList.add('main-window-body')
  if (window.vinylAPI?.isMac) document.body.classList.add('macos')
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Suspense fallback={null}>
      {isMiniRoute ? (
        <MiniWidget />
      ) : isLyricsRoute ? (
        <DesktopLyricsWidget />
      ) : isIslandRoute ? (
        <DynamicIslandWidget />
      ) : (
        <App />
      )}
    </Suspense>
  </React.StrictMode>
)
