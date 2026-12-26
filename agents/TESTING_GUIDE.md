# TESTING_GUIDE.md

Manual-test recipes for Hereday features that can't be covered by
automated tests — Stripe flows, offline sync, on-device behavior, etc.
Append to this file as new flows ship; each section should be runnable
without reading the commit history.

---

## Billing / Pro status

Pricing is locked at $49 per event, one-time. "Pro" is an event
attribute (`events.paid_at IS NOT NULL`), **not** a user attribute.
See [20260411120000_event_billing_columns.sql](supabase/migrations/20260411120000_event_billing_columns.sql)
for the schema.

### Manually flip a single event to Pro

Use this for comps, internal events, or reproducing a Pro-only bug
without running a real Stripe checkout.

```sql
UPDATE public.events
   SET paid_at = now(),
       plan    = 'pro'
 WHERE id = '<event-uuid>';
```

Expected effects (refresh the editor + the public page):
- Editor: paywall limits lift (unlimited routes/POIs), Branding panel
  unlocks, Pro-only controls appear.
- Public page: "Made with Hereday" footer disappears.
- `public_events.owner_is_paid` returns `true` for the row.

### Manually revoke Pro (for testing free-tier behavior)

```sql
UPDATE public.events
   SET paid_at = NULL,
       stripe_session_id = NULL,
       plan    = 'free'
 WHERE id = '<event-uuid>';
```

### What the Stripe webhook will do (once the account is live)

The `checkout.session.completed` handler should run a single UPDATE
per successful payment. This is the whole contract between Stripe and
the billing schema:

```sql
UPDATE public.events
   SET paid_at           = now(),
       stripe_session_id = $1,  -- cs_xxx from the event
       plan              = 'pro'
 WHERE id = $2;
```

Reconcile a webhook by hand:

```sql
SELECT id, name, paid_at, stripe_session_id, plan
  FROM public.events
 WHERE stripe_session_id = 'cs_test_xxx';
```

### Pre-Stripe smoke test (what we can verify today)

1. Create a free event. Confirm the editor enforces 3 routes / 30 POIs
   limits and the public page shows "Made with Hereday".
2. Flip it Pro with the SQL above. Hard-refresh both the editor and
   the public page. Limits lift; footer disappears.
3. Revoke it. Hard-refresh. Limits return; footer returns.
4. Check a second user's event is unaffected — Pro is per-event, not
   per-user.

---

## Mobile POI Scout

Ships in [Phase 1](feature_roadmap.md). Scout links let anyone with
the URL drop POIs into a review queue on a specific event, without
logging in.

### Happy path (desktop → phone → desktop)

1. **Desktop**: open an event in the editor, click the Compass icon
   in the top bar → "Generate scout link". Copy the URL (or scan the
   QR).
2. **Phone**: open the URL. No login prompt. See the event name,
   existing routes (if any), and existing POIs dimmed at 50% opacity.
3. **Phone**: pan/zoom so the center crosshair sits where the POI
   should go. Tap "Drop pin here". Fill the category, type, title,
   and optional description. Tap Save.
4. **Phone**: a green checkmark marker drops at the pin location.
   A toast confirms. Repeat to scout more POIs.
5. **Desktop**: reload the editor. The amber "N scouted POIs waiting
   for review" banner appears at the top. Click "Review".
6. **Desktop**: the floating review panel opens on the right. Each
   scouted POI also renders on the map with a dashed amber ring +
   pulsing shadow. Click a row → map flies to that POI. Click Accept
   → the pin switches to the regular white-ring style and the row
   disappears. Click Reject → the pin disappears entirely.
7. **Desktop**: autosave commits both the accept and the reject via
   the normal editor save path (no new endpoint).

### Offline queue (hardest thing to get right)

1. Put the phone in airplane mode.
2. Drop a pin. Save. Toast reads "Saved locally — will retry when
   online".
3. Turn WiFi back on. Within a few seconds the queue auto-flushes
   (triggered by the `online` event listener in ScoutPage).
4. Reload the desktop review panel — the POI should be there.

### Rate limit

The `submit-scouted-poi` edge function rejects a token that has
submitted > 50 POIs in the past hour. To hit it, script a burst and
verify the 51st returns a 429-style error.

### Revoke a scout token

From the desktop Scout Link dialog click Revoke. The same URL on the
phone should now fail to resolve with a clear error screen.

### Scout link against a draft event

The whole point of scouting is walking the course *before* publishing,
so the flow must work on unpublished events. Verify: create a new
event without publishing it, generate a scout link, open on the
phone. The map should still load (uses a service-role read bypassing
the `public_events` view on purpose).

---

## Phone editor

`/editor?id=X` on a phone or tablet opens the touch editor
([TouchEditor](src/components/editor/touch/TouchEditor.tsx)): the same
event and autosave as on a computer, with a crosshair fixed in the middle
of the map. Nothing on the map drags. You move the map, and the button at
the bottom acts on the spot under the crosshair.

Browser emulation covers the logic but not a thumb, the keyboard or the
phone's own map drawing, so run this on a real phone before shipping
changes to it. Use a draft event.

0. **Create:** tap New event. The form fills the screen and the keyboard
   stays down until you tap a field. Pick a date and a time: both boxes
   stay inside the screen and show what you picked. Edit details and
   Duplicate use the same window.
1. **Start:** tap Find it, search for a park, tap Start here.
2. **Draw:** move the map to each turn and tap Add point. The line follows
   the roads. Undo takes the last point off. Near the start the button
   reads Close the loop. Tap Finish. It asks for a name: tap 5K, type
   one, or skip.
3. **Edit course:** tap a point, move the map, tap Put it here. Then put
   the + on the line and tap Add a point.
4. **Markers:** place two water stops in a row, then tap one on the map.
   Rename it, attach a photo from the camera, and use Move on the map.
5. **Switch apps:** add a marker and switch to another app straight away.
   Come back: the marker is there, the drawing is where you left it, and
   a computer shows the marker after a refresh.
6. **Go back:** open a marker, change its name and swipe from the left
   edge: the marker closes and the name is kept. Swipe again: it saves,
   then the dashboard opens. In airplane mode it says the last changes
   aren't saved and lets you stay.
7. **Publish:** from the dashboard, tap Publish on the draft. The editor
   opens on the publish step. Check the link, publish, and tap Share the
   map.
8. **Import:** in a new event, import a GPX file. There is one route, the
   one from the file, with no empty Route 1 beside it.
9. **Ask us:** send a question. It arrives at hello@hereday.io with the
   event and where you were, and Reply goes to the address you signed in
   with.
   In airplane mode the sheet keeps the words and offers email.
10. **Sign up:** a new account with email opens the New event window. No
    email is sent while "Confirm email" is off in Supabase, so nothing
    may promise one.

Ask us needs the `editor-question` edge function deployed. Without it,
every question falls back to a ready-written email in the organizer's own
mail app.

---

## Visitors from an ad

Instagram, Facebook, Messenger and Threads open links in a browser of their
own, where Google refuses to sign anyone in. [inAppBrowser](src/lib/inAppBrowser.ts)
recognizes them. How each app hands a page to the real browser is
undocumented and changes, so check it on a real phone after app updates and
before spending on ads.

1. **Get inside:** send yourself the `/signup` link in an Instagram or
   Facebook message and tap it.
2. **Google:** tap Continue with Google. The app may ask to leave. Safari or
   Chrome opens and goes on to Google's account picker by itself. Back from
   there shows sign up and stays put.
3. **By hand:** if nothing opened, the page shows the way through the app's
   ⋯ menu and a Copy link button. The copied link goes on to Google too.
4. **Email:** create an account without leaving the app. The New event
   window opens.
5. **Sample map:** from the homepage, open the sample. Make your own map
   leads to sign up, or to the dashboard for someone signed in. An
   organizer's own map never shows it.
6. **Ordinary browsers:** in Safari and Chrome, Continue with Google goes
   straight to Google, with nothing about apps on the page.

---

## Live tracking (Pro feature)

Existing. Flows live in the tracking section of
[SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md). Add a dedicated
recipe here next time we touch it.
