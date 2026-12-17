import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { logEvent } from '@/lib/analytics';

/**
 * Lifecycle emails tag every link with ?src=lc_<email key>. This logs a
 * `lifecycle_email_click` for it (no open-tracking pixels: clicks and what
 * the organizer does next are how those emails are measured) and then
 * drops the param, so it isn't copied into a shared link.
 */
const EVENT_ID_PARAMS = ['id', 'checklist', 'duplicate'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LifecycleClickTracker = () => {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const src = params.get('src');
    if (!src || !/^lc_[a-z0-9_]{2,40}$/.test(src)) return;

    const opsMatch = location.pathname.match(/^\/dashboard\/events\/([^/]+)/);
    const eventId =
      EVENT_ID_PARAMS.map((p) => params.get(p)).find((v) => v && UUID.test(v)) ??
      (opsMatch && UUID.test(opsMatch[1]) ? opsMatch[1] : null);
    logEvent('lifecycle_email_click', eventId ?? null, { key: src.slice(3), path: location.pathname });

    params.delete('src');
    const search = params.toString();
    navigate(`${location.pathname}${search ? `?${search}` : ''}${location.hash}`, {
      replace: true,
      state: location.state,
    });
  }, [location, navigate]);

  return null;
};

export default LifecycleClickTracker;
