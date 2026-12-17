import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';

/**
 * Admin client for the lifecycle-emails edge function
 * (supabase/functions/lifecycle-emails). Everything goes through the
 * function: the settings row, the log and the candidate rules are
 * service-role only.
 */

export type LifecycleMode = 'off' | 'dry_run' | 'live';

export interface LifecycleSettings {
  mode: LifecycleMode;
  from_address: string;
  reply_to: string;
  postal_address: string | null;
  feedback_url: string | null;
  updated_at: string;
}

export interface RenderedLifecycleEmail {
  email_key: string;
  label: string;
  subject: string;
  preheader: string;
  html: string;
  text: string;
}

export interface UpcomingLifecycleEmail extends RenderedLifecycleEmail {
  to: string;
  event_id: string;
  event_name: string;
  event_date: string | null;
}

export interface LifecycleLogRow {
  id: number;
  event_id: string | null;
  email_key: string;
  status: 'sending' | 'sent' | 'failed' | 'dry_run';
  to_email: string | null;
  subject: string | null;
  error: string | null;
  created_at: string;
  sent_at: string | null;
  events: { name: string; status: string } | null;
}

export interface LifecycleOverview {
  settings: LifecycleSettings;
  resend_configured: boolean;
  labels: Record<string, string>;
  samples: RenderedLifecycleEmail[];
  upcoming: UpcomingLifecycleEmail[];
  recent: LifecycleLogRow[];
}

export interface RunResult {
  mode: LifecycleMode;
  candidates: number;
  logged: number;
  sent: number;
  failed: number;
}

export interface TestResult {
  to: string;
  results: Array<{ key: string; ok: boolean; detail?: string }>;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('lifecycle-emails', { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    if (context && typeof context.json === 'function') {
      const detail = await context.json().catch(() => null) as { error?: string } | null;
      if (detail?.error) throw new Error(detail.error);
    }
    throw new Error(error.message);
  }
  return data as T;
}

export const lifecycleEmails = {
  overview: () => call<LifecycleOverview>({ action: 'overview' }),
  saveSettings: (patch: Partial<Pick<LifecycleSettings, 'mode' | 'postal_address' | 'feedback_url'>>) =>
    call<{ settings: LifecycleSettings }>({ action: 'settings', ...patch }),
  runNow: () => call<RunResult>({ action: 'run' }),
  sendTests: (keys?: string[]) => call<TestResult>({ action: 'test', keys }),
};

export function useLifecycleEmails() {
  const [data, setData] = useState<LifecycleOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(await lifecycleEmails.overview());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load lifecycle emails');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { data, error, loading, reload };
}
