import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import TemplateEditor from './TemplateEditor';
import { LIFECYCLE_VARIANTS, defaultTemplate } from '@/lib/lifecycleTemplates';
import type { LifecycleSettings } from '@/hooks/useLifecycleEmails';

/**
 * The editor checks edits as you type, keeps Save off until they pass,
 * and saves the built-in words as a reset (null). The edge function
 * behind lifecycleEmails is faked.
 */

const api = vi.hoisted(() => ({
  saveTemplate: vi.fn(async () => ({})),
  sendDraftTest: vi.fn(async () => ({ to: 'me@hereday.io', results: [] })),
  templateHistory: vi.fn(async () => ({ versions: [] })),
}));
vi.mock('@/hooks/useLifecycleEmails', () => ({ lifecycleEmails: api }));

const settings: LifecycleSettings = {
  mode: 'dry_run',
  from_address: 'Kevin at Hereday <kevin@hereday.io>',
  reply_to: 'kevin@hereday.io',
  postal_address: '100 Main St, Austin, TX 78701',
  feedback_url: null,
  updated_at: '2026-12-17T12:00:00Z',
};
const variant = LIFECYCLE_VARIANTS.find((v) => v.id === 'publish_nudge')!;

const mount = (saved?: Parameters<typeof TemplateEditor>[0]['saved']) => {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(<TemplateEditor variant={variant} saved={saved} settings={settings} onClose={onClose} onSaved={onSaved} />);
  return { onSaved, onClose };
};
const subject = () => screen.getByLabelText('Subject') as HTMLInputElement;
const saveButton = () => screen.getByRole('button', { name: 'Save' });

describe('TemplateEditor', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens on the built-in words, with Save off until something changes', () => {
    mount();
    expect(subject().value).toBe(defaultTemplate('publish_nudge').subject);
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: /Reset to default/ })).toBeDisabled();
  });

  it('flags an unknown placeholder and blocks saving', () => {
    mount();
    fireEvent.change(subject(), { target: { value: 'Hi {{nope}}' } });
    expect(screen.getByText(/\{\{nope\}\} isn't available in this email/)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    expect(screen.getByText(/Fix the problems below/)).toBeInTheDocument();
  });

  it('saves a valid edit', async () => {
    const { onSaved } = mount();
    fireEvent.change(subject(), { target: { value: '{{race}} is {{days_until}}' } });
    expect(saveButton()).toBeEnabled();
    fireEvent.click(saveButton());
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.saveTemplate).toHaveBeenCalledWith(
      'publish_nudge',
      expect.objectContaining({ subject: '{{race}} is {{days_until}}' }),
    );
  });

  it('saving the built-in words is a reset', async () => {
    mount({ fields: { ...defaultTemplate('publish_nudge'), subject: 'Old edit {{race}}' }, saved_at: '2026-12-17T12:00:00Z' });
    expect(subject().value).toBe('Old edit {{race}}');
    fireEvent.click(screen.getByRole('button', { name: /Reset to default/ }));
    expect(subject().value).toBe(defaultTemplate('publish_nudge').subject);
    fireEvent.click(saveButton());
    await vi.waitFor(() => expect(api.saveTemplate).toHaveBeenCalledWith('publish_nudge', null));
  });

  it('inserts a placeholder where the cursor is', () => {
    mount();
    const input = subject();
    fireEvent.change(input, { target: { value: 'AB' } });
    fireEvent.focus(input);
    input.setSelectionRange(1, 1);
    fireEvent.click(screen.getByRole('button', { name: '{{race}}' }));
    expect(subject().value).toBe('A{{race}}B');
  });
});
