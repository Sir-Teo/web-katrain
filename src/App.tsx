import { Layout } from './components/Layout';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import { usePwaInstallEngagement } from './hooks/usePwaInstallEngagement';

function App() {
  usePwaInstallEngagement();
  return (
    <>
      <Layout />
      <PwaInstallBanner />
    </>
  );
}

export default App;
