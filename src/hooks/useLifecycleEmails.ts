import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { TemplateFields, VariantId } from '@/lib/lifecycleTemplates';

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
  variant: VariantId;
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
  /** Saved edits, by variant. Variants not here use the built-in words. */
  templates: Partial<Record<VariantId, SavedTemplate>>;
  upcoming: UpcomingLifecycleEmail[];
  recent: LifecycleLogRow[];
}

export interface SavedTemplate {
  fields: Partial<TemplateFields>;
  saved_at: string;
}

export interface TemplateVersion {
  id: number;
  /** null: that save went back to the built-in words. */
  fields: Partial<TemplateFields> | null;
  created_at: string;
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
  results: Array<{ variant: VariantId; ok: boolean; detail?: string }>;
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
  /** Every version, or just the ones listed. */
  sendTests: (variants?: VariantId[]) => call<TestResult>({ action: 'test', variants }),
  /** One version with edits that aren't saved yet. */
  sendDraftTest: (variant: VariantId, fields: TemplateFields) =>
    call<TestResult>({ action: 'test', draft: { variant, fields } }),
  /** fields null goes back to the built-in words. */
  saveTemplate: (variant: VariantId, fields: TemplateFields | null) =>
    call<{ variant: VariantId; fields: Partial<TemplateFields> | null; saved_at: string }>(
      { action: 'template_save', variant, fields }),
  templateHistory: (variant: VariantId) =>
    call<{ variant: VariantId; versions: TemplateVersion[] }>({ action: 'template_history', variant }),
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
