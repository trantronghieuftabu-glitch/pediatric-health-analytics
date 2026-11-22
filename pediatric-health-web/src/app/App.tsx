import { lazy, Suspense } from 'react';
import LoadingFallback from './components/LoadingFallback';


const ModernParentPortal = lazy(() => import('./components/parent-modern/ModernParentPortal'));
const ParentExplanationPage = lazy(() => import('./components/parent-modern/ParentExplanationPage'));
const AdminApplication = lazy(() => import('../admin/app/AdminApplication'));

export default function App() {
  const explanation = window.location.pathname.match(/^\/phu-huynh\/giai-thich\/([^/]+)\/?$/i);
  if (explanation) {
    let groupId = '';
    try { groupId = decodeURIComponent(explanation[1]); } catch { /* Invalid URL uses the safe missing-result state. */ }
    return <Suspense fallback={<LoadingFallback fullPage />}><ParentExplanationPage groupId={groupId} /></Suspense>;
  }
  const publicPath = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (publicPath === '/phu-huynh' || publicPath === '/parents') {
    return <Suspense fallback={<LoadingFallback fullPage />}><ModernParentPortal /></Suspense>;
  }
  if (publicPath === '/phu-huynh-cu') {
    return <Suspense fallback={<LoadingFallback fullPage />}><ModernParentPortal /></Suspense>;
  }
  return <Suspense fallback={<LoadingFallback fullPage />}><AdminApplication /></Suspense>;
}
