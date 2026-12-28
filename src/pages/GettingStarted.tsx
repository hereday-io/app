import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSeoMeta } from '@/hooks/useSeoMeta';
import { FREE_LIMITS, PRO_PRICE } from '@/lib/plans';

const LAST_UPDATED = 'December 26, 2026';

const GettingStarted = () => {
  useSeoMeta({
    title: 'How to Create an Event Map in 5 Minutes | Hereday Getting Started',
    description:
      'Step-by-step guide to creating your first event map with Hereday. From signup to a live shareable race-day page in under five minutes. No credit card needed.',
    canonicalPath: '/getting-started',
  });

  return (
    <div className="min-h-screen bg-background">
      {/* Article schema is injected into <head> server-side by
          api/page/[name].ts (source: api/_shared/pageSchemas.ts) so it
          exists in the served HTML rather than only after hydration.
          Rendering it here too would duplicate the block. */}

      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-border bg-card/80 backdrop-blur-md">
        <div className="container mx-auto flex items-center justify-between py-3 px-4">
          <Link to="/" className="flex items-center gap-3">
            <img src="/hereday-logo.png" alt="Hereday" className="h-16 w-auto -my-3" />
          </Link>
          <Link
            to="/"
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Link>
        </div>
      </header>

      {/* Content */}
      <main className="container mx-auto px-4 py-12 max-w-2xl">
        <h1 className="text-3xl font-display font-bold text-foreground mb-2">
          How to Create an Event Map in 5 Minutes
        </h1>
        <p className="text-base text-muted-foreground mb-10">
          Go from signup to a live event page in under five minutes, on your phone or your
          computer. No credit card needed.
        </p>

        <div className="space-y-10">
          <Step number={1} title="Create your account">
            <p>
              <Link to="/signup" className="text-primary hover:underline font-medium">Sign up</Link>{' '}
              with Google or your email and a password. You can start building your map right away.
            </p>
          </Step>

          <Step number={2} title="Create your first event">
            <p>
              Give your event a name, add the date and city if you have them, and you're in the
              route editor. That's it — no templates, no wizards, no ten-field form. For your next
              event, press <strong>New event</strong> on your dashboard.
            </p>
          </Step>

          <Step number={3} title="Draw your route">
            <p>
              Find where your race starts, then place a point at each turn. Hereday follows the
              real roads between them automatically.
            </p>
            <ul className="list-disc pl-5 space-y-1.5 mt-2">
              <li>
                <strong>On a phone or tablet</strong>: move the map until the <strong>+</strong> in
                the middle is on the spot, then tap <strong>Add point</strong>. Tap{' '}
                <strong>Finish</strong> when the course is done.
              </li>
              <li>
                <strong>On a computer</strong>: click the map to place each point. Double-click or
                hit <strong>Finish route</strong> (appears after 3 points) to close it out.
              </li>
            </ul>
            <p className="mt-2">
              Already have the course as a GPX file? Import it instead. Running a multi-course
              event (5K / 10K / half)? Add a route for each distance, and each one gets its own
              color and legend entry.
            </p>
          </Step>

          <Step number={4} title="Drop markers">
            <p>
              Pick a category — <strong>aid station</strong>, <strong>water</strong>,{' '}
              <strong>medical</strong>, <strong>restroom</strong>, <strong>parking</strong>,{' '}
              <strong>registration</strong> and more — and place it on the map the same way you
              placed your points. Then open it to give it a name and an optional description.
              Start and finish markers are added for you when you finish the course. Markers
              cluster when zoomed out so your map stays clean.
            </p>
            <Callout>
              <strong>Free tier:</strong> up to {FREE_LIMITS.routes} routes and {FREE_LIMITS.markers} markers per event. That covers a
              typical small race — marathon weekends and larger events hit Pro as a genuine
              "outgrew it" moment, not a demo wall.
            </Callout>
          </Step>

          <Step number={5} title="Publish">
            <p>
              Hit <strong>Publish</strong> in the editor or from your dashboard. Your event
              gets a permanent shareable URL at <code className="text-xs bg-muted px-1.5 py-0.5 rounded">hereday.io/event/your-event-name</code>.
              You can unpublish and republish as many times as you want — edits go live
              instantly, no need to re-share the link.
            </p>
          </Step>

          <Step number={6} title="See what your runners see">
            <p>
              Choose <strong>Preview public page</strong> once you've published to open the page
              participants and spectators get. It has two modes:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 mt-2">
              <li><strong>Runner view</strong> — the full course with elevation profile and mile markers</li>
              <li><strong>Spectator view</strong> — bird's-eye overview with all routes and markers</li>
            </ul>
          </Step>

          <Step number={7} title="Share with participants">
            <p>Hit <strong>Share</strong> in the editor for:</p>
            <ul className="list-disc pl-5 space-y-1.5 mt-2">
              <li><strong>Your link</strong> — paste into email, social media, or your race registration page</li>
              <li><strong>QR code</strong> — download a print-ready QR that links to your event page (great for race-day signage and printed race bibs)</li>
            </ul>
            <p className="mt-2">
              On your dashboard, the <strong>⋮ menu</strong> on your event card also has the{' '}
              <strong>race-day checklist</strong> — a printable PDF with your course, markers, QR
              code, and organizer contact info to hand volunteers on race morning.
            </p>
          </Step>
        </div>

        {/* What's next */}
        <div className="mt-14 pt-8 border-t border-border">
          <h2 className="text-xl font-display font-semibold text-foreground mb-4">What's next?</h2>
          <div className="space-y-4 text-foreground/90">
            <NextItem title="Unlock Pro" tag={`${PRO_PRICE} / event`}>
              Run race day from the Event Ops Center with live volunteer status, unlock unlimited
              routes and markers, remove the "Made with Hereday" footer, and add your own logo and
              sponsors.{' '}
              <Link to="/pro" className="text-primary hover:underline">See everything Pro adds</Link>
            </NextItem>
            <NextItem title="Collect email subscribers">
              Visitors can subscribe to your event updates directly from your public page. You'll
              see subscriber counts on your dashboard — and with Pro, you'll be able to email
              them directly.
            </NextItem>
          </div>
        </div>

        {/* CTA */}
        <div className="mt-12 text-center">
          <Button asChild size="lg">
            <Link to="/signup">
              Start for free <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
          <p className="text-sm text-muted-foreground mt-3">
            Questions?{' '}
            <a href="mailto:hello@hereday.io" className="text-primary hover:underline">
              hello@hereday.io
            </a>
          </p>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border bg-card py-8 mt-12">
        <div className="container mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <img src="/hereday-logo.png" alt="Hereday" className="h-16 w-auto -my-3 opacity-70" />
          <p className="text-xs text-muted-foreground">&copy; {new Date().getFullYear()} Hereday LLC. All rights reserved.</p>
          <div className="flex gap-4 text-xs text-muted-foreground">
            <Link to="/pro" className="hover:text-foreground transition-colors">Pro</Link>
            <Link to="/terms" className="hover:text-foreground transition-colors">Terms</Link>
            <Link to="/privacy" className="hover:text-foreground transition-colors">Privacy</Link>
            <Link to="/refund" className="hover:text-foreground transition-colors">Refunds</Link>
            <Link to="/login" className="hover:text-foreground transition-colors">Sign in</Link>
          </div>
        </div>
      </footer>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  Shared components                                                  */
/* ------------------------------------------------------------------ */

const Step = ({ number, title, children }: { number: number; title: string; children: React.ReactNode }) => (
  <section className="relative pl-12">
    <div className="absolute left-0 top-0.5 flex items-center justify-center w-8 h-8 rounded-full bg-primary/10 text-primary font-display font-bold text-sm">
      {number}
    </div>
    <h2 className="text-lg font-display font-semibold text-foreground mb-2">{title}</h2>
    <div className="text-foreground/90 text-sm leading-relaxed space-y-2">{children}</div>
  </section>
);

const Callout = ({ children }: { children: React.ReactNode }) => (
  <div className="mt-3 rounded-md border border-amber-300/50 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-600/30 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
    {children}
  </div>
);

const NextItem = ({ title, tag, children }: { title: string; tag?: string; children: React.ReactNode }) => (
  <div>
    <h3 className="text-sm font-semibold text-foreground inline">
      {title}
    </h3>
    {tag && (
      <span className="ml-2 text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400 bg-amber-500/10 px-1.5 py-0.5 rounded-full">
        {tag}
      </span>
    )}
    <p className="text-sm text-foreground/80 mt-1">{children}</p>
  </div>
);

export default GettingStarted;
