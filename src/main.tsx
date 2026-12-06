import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx'
import App from './App.tsx'
import { installGlobalErrorHandlers } from './utils/errorReporting.ts'
import { installNumberInputWheelGuard } from './utils/numberInputWheel.ts'
import { registerServiceWorker, scheduleVersionMetadataUpdateChecks } from './utils/pwa.ts'
import { APP_INFO } from './utils/appInfo.ts'
import { preloadStoredLocaleCatalog } from './i18n/useT.ts'

installGlobalErrorHandlers()
installNumberInputWheelGuard()
registerServiceWorker()
preloadStoredLocaleCatalog()
if (!import.meta.env.DEV) {
  scheduleVersionMetadataUpdateChecks({
    currentGitHash: APP_INFO.commit,
    baseUrl: import.meta.env.BASE_URL || '/',
  })
}

// Batch review's queue and the other study features' background work. Loaded
// apart from the app so none of it delays the first paint.
void import('./store/studyServices.ts').then((services) => services.installStudyServices())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)
