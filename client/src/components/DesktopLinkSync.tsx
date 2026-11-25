import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * In the desktop app: follows links from the website (homeworkouthero://plan/…),
 * which the main process turns into an in-app path like /plans?free=<slug>.
 * Renders nothing; anywhere else (a browser, the TV) there's no bridge and it
 * does nothing.
 */
export default function DesktopLinkSync() {
  const navigate = useNavigate();
  useEffect(() => window.myFitnessPlan?.onNavigate?.(to => navigate(to)), [navigate]);
  return null;
}
