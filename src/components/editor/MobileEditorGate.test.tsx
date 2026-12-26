import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import MobileEditorGate from './MobileEditorGate';

const { rpc, logEvent } = vi.hoisted(() => ({ rpc: vi.fn(), logEvent: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc } }));
vi.mock('@/lib/analytics', () => ({ logEvent }));

const renderForm = () =>
  render(
    <MobileEditorGate
      onBack={() => {}}
      editorUrl="https://hereday.io/editor?id=evt-1"
      userEmail="director@example.org"
      needsCourse={{ eventId: 'evt-1', eventName: 'Spring Fling 5K' }}
    />,
  );
const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const send = () => fireEvent.click(screen.getByRole('button', { name: /send my course/i }));

beforeEach(() => {
  localStorage.clear();
  rpc.mockReset().mockResolvedValue({ data: { ok: true }, error: null });
  logEvent.mockReset();
});

describe('MobileEditorGate', () => {
  it('sends the course and says when the map will come', async () => {
    renderForm();
    type(/link to your course/i, 'My route https://strava.app.link/abc');
    type(/anything we should know/i, ' Two water stops ');
    send();

    expect(await screen.findByText("We've got your course")).toBeInTheDocument();
    expect(screen.getByText('director@example.org')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('request_course_build', {
      p_event_id: 'evt-1',
      p_link: 'https://strava.app.link/abc',
      p_notes: 'Two water stops',
    });
    expect(logEvent).toHaveBeenCalledWith('course_request_sent', 'evt-1', { link_host: 'strava.app.link', has_notes: true });
  });

  it('still says so when the page is opened again', async () => {
    const first = renderForm();
    type(/link to your course/i, 'strava.com/routes/1');
    send();
    await screen.findByText("We've got your course");
    first.unmount();

    renderForm();
    expect(screen.getByText("We've got your course")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /send something else/i }));
    expect(screen.getByLabelText(/link to your course/i)).toHaveValue('');
  });

  it('accepts a description with no link, but not an empty form or a bad link', async () => {
    renderForm();
    send();
    expect(screen.getByRole('alert')).toHaveTextContent('Add a link, or describe the course below.');
    type(/link to your course/i, 'tbd');
    send();
    expect(screen.getByRole('alert')).toHaveTextContent("doesn't look like a web address");
    expect(rpc).not.toHaveBeenCalled();

    type(/link to your course/i, '');
    type(/anything we should know/i, 'Out and back from the park');
    send();
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("We've got your course")).toBeInTheDocument();
  });

  it.each([
    ['the server refuses', () => rpc.mockResolvedValue({ data: null, error: { message: 'nope', code: 'PGRST202' } })],
    ['the phone is offline', () => rpc.mockRejectedValue(new TypeError('Failed to fetch'))],
  ])('offers the same details as an email when %s', async (_, arrange) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    arrange();
    renderForm();
    type(/link to your course/i, 'strava.com/routes/1');
    send();

    const link = await screen.findByRole('link', { name: /email it to hello@hereday\.io/i });
    expect(decodeURIComponent(link.getAttribute('href') ?? '')).toContain('Course: strava.com/routes/1');
    expect(screen.queryByText("We've got your course")).toBeNull();
    expect(screen.getByLabelText(/link to your course/i)).toHaveValue('strava.com/routes/1');
  });

  it('sends an organizer who already drew a course to a computer', () => {
    render(<MobileEditorGate onBack={() => {}} editorUrl="https://hereday.io/editor?id=evt-1" />);
    expect(screen.getByText('Open this on a computer')).toBeInTheDocument();
    expect(screen.queryByLabelText(/link to your course/i)).toBeNull();
  });
});
