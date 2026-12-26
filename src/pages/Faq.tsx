import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { FREE_LIMITS, PRO_PRICE } from '@/lib/plans';
import { useSeoMeta } from '@/hooks/useSeoMeta';
import { JsonLd } from '@/components/JsonLd';

const LAST_UPDATED = 'December 26, 2026';

/* ------------------------------------------------------------------ */
/*  FAQ data                                                           */
/* ------------------------------------------------------------------ */

interface FaqItem {
  q: string;
  a: React.ReactNode;
  aText: string;
}

const generalFaqs: FaqItem[] = [
  {
    q: 'What is Hereday?',
    aText:
      'Hereday is an event-mapping tool for race organizers. You draw your course, drop markers (aid stations, parking, medical, etc.), and publish a shareable public page that participants and spectators can view on any device. No app install required.',
    a: (
      <p>
        Hereday is an event-mapping tool for race organizers. You draw your course, drop points
        of interest (aid stations, parking, medical, etc.), and publish a shareable public page
        that participants and spectators can view on any device. No app install required.
      </p>
    ),
  },
  {
    q: 'Do I need to download anything?',
    aText:
      "No. Hereday is entirely web-based — the editor, the public page, and the volunteer tools all work in a browser, on a phone or a computer. Participants and spectators don't need to install anything either.",
    a: (
      <p>
        No. Hereday is entirely web-based — the editor, the public page, and the volunteer tools all
        work in a browser, on a phone or a computer. Participants and spectators don't need to
        install anything either.
      </p>
    ),
  },
  {
    q: 'Can I edit an event after publishing?',
    aText:
      'Yes. Changes go live instantly — no need to unpublish, edit, and republish. Your share link stays the same regardless of how many edits you make.',
    a: (
      <p>
        Yes. Changes go live instantly — no need to unpublish, edit, and republish. Your share
        link stays the same regardless of how many edits you make.
      </p>
    ),
  },
  {
    q: 'Can multiple people manage the same event?',
    aText:
      'Not yet. Right now each event has a single organizer. Team/multi-admin support is on the roadmap and will come once we see organizations running multiple events per season.',
    a: (
      <p>
        Not yet. Right now each event has a single organizer. Team/multi-admin support is on the
        roadmap and will come once we see organizations running multiple events per season.
      </p>
    ),
  },
];

const planFaqs: FaqItem[] = [
  {
    q: "What's included in the free plan?",
    aText: `Everything you need to publish a race map: up to ${FREE_LIMITS.routes} routes per event, up to ${FREE_LIMITS.markers} markers per event, a public event page with runner and spectator views, QR code for race-day signage, email subscriber collection, race-day prep checklist PDF (with Hereday footer), and course elevation profile. Free events display a small "Made with Hereday" footer on the public page.`,
    a: (
      <>
        <p>Everything you need to publish a race map:</p>
        <ul className="list-disc pl-5 space-y-1 mt-2">
          <li>Up to {FREE_LIMITS.routes} routes per event</li>
          <li>Up to {FREE_LIMITS.markers} markers per event</li>
          <li>Public event page with runner and spectator views</li>
          <li>QR code for race-day signage</li>
          <li>Email subscriber collection</li>
          <li>Race-day prep checklist PDF (with Hereday footer)</li>
          <li>Course elevation profile</li>
        </ul>
        <p className="mt-2">
          Free events display a small "Made with Hereday" footer on the public page.
        </p>
      </>
    ),
  },
  {
    q: 'What does Pro unlock?',
    aText:
      `Pro is a one-time ${PRO_PRICE} upgrade per event. It adds unlimited routes (perfect for marathon weekends with 5K/10K/half/full), unlimited markers, custom branding (your logo and banner on the public page), live volunteer status reporting (water station Open/Low/Closed updates), the Event Ops Center for race-day, all branded sponsors visible publicly, no Hereday footer, a clean checklist PDF, and priority support.`,
    a: (
      <>
        <p>Pro is a <strong>one-time {PRO_PRICE} upgrade per event</strong>. It adds:</p>
        <ul className="list-disc pl-5 space-y-1 mt-2">
          <li><strong>Unlimited routes</strong> — perfect for marathon weekends (5K/10K/half/full)</li>
          <li><strong>Unlimited markers</strong></li>
          <li><strong>Custom branding</strong> — your logo and banner on the public page</li>
          <li><strong>Live volunteer status reporting</strong> — water station Open/Low/Closed updates show as colored dots on the public map</li>
          <li><strong>Event Ops Center</strong> — live volunteer activity, scout review, and analytics dashboard for race day</li>
          <li><strong>All branded sponsors visible publicly</strong> — Free events show one sponsor; Pro shows your full sponsor list with logos and CTAs</li>
          <li><strong>No Hereday footer</strong> on the public page</li>
          <li><strong>Clean checklist PDF</strong> without the Hereday footer</li>
          <li>Priority support</li>
        </ul>
        <p className="mt-2">
          <Link to="/pro" className="text-primary hover:underline">See everything Pro adds</Link>
        </p>
      </>
    ),
  },
  {
    q: 'Is Pro a subscription?',
    aText:
      `No. Pro is a one-time payment tied to a single event. No monthly fees, no auto-renew, no dead-month charges. You pay when you have an event to run, and you're done. If you run another event next year, that's a separate ${PRO_PRICE} upgrade.`,
    a: (
      <p>
        No. Pro is a one-time payment tied to a single event. No monthly fees, no auto-renew,
        no dead-month charges. You pay when you have an event to run, and you're done. If you
        run another event next year, that's a separate {PRO_PRICE} upgrade.
      </p>
    ),
  },
  {
    q: 'Can I try Pro features before paying?',
    aText: `The free plan lets you build your entire event — routes, markers, preview, publish, share. You'll only hit the upgrade prompt if you exceed ${FREE_LIMITS.routes} routes or ${FREE_LIMITS.markers} markers, or when you try to add custom branding. Build first, decide later.`,
    a: (
      <p>
        The free plan lets you build your entire event — routes, markers, preview, publish, share.
        You'll only hit the upgrade prompt if you exceed {FREE_LIMITS.routes} routes or{' '}
        {FREE_LIMITS.markers} markers, or when you try to add custom branding. Build first,
        decide later.
      </p>
    ),
  },
  {
    q: 'What if my event is cancelled?',
    aText:
      "If it's rescheduled, just change the date: Pro stays with the event. Not running it again this year? Email hello@hereday.io within 30 days of paying and we'll move your Pro to another event, or refund you if that doesn't work for you. Haven't published yet? Full refund within 7 days of paying.",
    a: (
      <p>
        If it's rescheduled, just change the date: Pro stays with the event. Not running it again
        this year? Email{' '}
        <a href="mailto:hello@hereday.io" className="text-primary hover:underline">
          hello@hereday.io
        </a>{' '}
        within 30 days of paying and we'll move your Pro to another event, or refund you if that
        doesn't work for you. Haven't published yet? Full refund within 7 days of paying.
      </p>
    ),
  },
  {
    q: `I run multiple races a year. Do I pay ${PRO_PRICE} every time?`,
    aText:
      `Yes — Pro is one-time per event. Three races a year is three separate ${PRO_PRICE} upgrades, one for each event that needs Pro. We deliberately picked per-event pricing over a subscription so you never pay during your off-season. Annual / team plans are on the roadmap once we see organizations regularly running multiple events per season.`,
    a: (
      <p>
        Yes — Pro is one-time per event. Three races a year is three separate {PRO_PRICE} upgrades, one
        for each event that needs Pro. We deliberately picked per-event pricing over a subscription so
        you never pay during your off-season. Annual / team plans are on the roadmap once we
        see organizations regularly running multiple events per season.
      </p>
    ),
  },
];

const courseAndMapFaqs: FaqItem[] = [
  {
    q: 'Do routes snap to roads automatically?',
    aText:
      'Yes. As you place points along the course, Hereday uses Mapbox turn-by-turn routing to snap them to real roads. The resulting route follows actual streets and trails that your runners will be on.',
    a: (
      <p>
        Yes. As you place points along the course, Hereday uses Mapbox turn-by-turn routing to
        snap them to real roads. The resulting route follows actual streets and trails that your
        runners will be on.
      </p>
    ),
  },
  {
    q: 'Can participants download the route?',
    aText:
      'Yes. The public event page includes a GPX export option. Participants can download the route and load it into their GPS watch, phone, or running app.',
    a: (
      <p>
        Yes. The public event page includes a GPX export option. Participants can download the
        route and load it into their GPS watch, phone, or running app.
      </p>
    ),
  },
];

const billingFaqs: FaqItem[] = [
  {
    q: 'How do refunds work?',
    aText:
      "Full refund within 7 days of paying if the event hasn't been published. After publishing, Pro has been delivered to your participants, so we don't refund it. If your event is cancelled by weather, venue loss or anything outside your control, change the date and Pro stays with it, or email us within 30 days of paying and we'll move it to another event or refund you. See our Refund Policy for details.",
    a: (
      <p>
        Full refund within 7 days of paying if the event hasn't been published. After publishing,
        Pro has been delivered to your participants, so we don't refund it. If your event is
        cancelled by weather, venue loss or anything outside your control, change the date and
        Pro stays with it, or email us within 30 days of paying and we'll move it to another
        event or refund you. See our{' '}
        <Link to="/refund" className="text-primary hover:underline">Refund Policy</Link>{' '}
        for details.
      </p>
    ),
  },
  {
    q: 'What payment methods do you accept?',
    aText:
      'All major credit and debit cards via Stripe. We never see or store your card number.',
    a: (
      <p>
        All major credit and debit cards via Stripe. We never see or store your card number.
      </p>
    ),
  },
];

const privacyFaqs: FaqItem[] = [
  {
    q: 'Who can see my event?',
    aText:
      'Only published events have a public page. Draft events are visible only to you in your dashboard. You can unpublish at any time to take the page offline.',
    a: (
      <p>
        Only published events have a public page. Draft events are visible only to you in your
        dashboard. You can unpublish at any time to take the page offline.
      </p>
    ),
  },
  {
    q: 'Do you sell my data?',
    aText:
      "No. We don't sell data, run ads, or train AI models on your content. See our Privacy Policy for the full breakdown.",
    a: (
      <p>
        No. We don't sell data, run ads, or train AI models on your content. See our{' '}
        <Link to="/privacy" className="text-primary hover:underline">Privacy Policy</Link>{' '}
        for the full breakdown.
      </p>
    ),
  },
];

const sections = [
  { title: 'General', items: generalFaqs },
  { title: 'Free vs Pro', items: planFaqs },
  { title: 'Courses & Maps', items: courseAndMapFaqs },
  { title: 'Billing', items: billingFaqs },
  { title: 'Privacy & Data', items: privacyFaqs },
];

/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

const Faq = () => {
  useSeoMeta({
    title: 'Hereday FAQ — Event Map Maker Help & Pricing Questions',
    description:
      'Answers to common questions about Hereday — the event map maker for race directors. Pricing, Pro features, route editing, refunds, and more.',
    canonicalPath: '/faq',
  });

  const allFaqs = sections.flatMap((s) => s.items);
  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: allFaqs.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.aText },
    })),
  };

  return (
    <div className="min-h-screen bg-background">
      <JsonLd data={faqSchema} />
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
          Frequently Asked Questions
        </h1>
        <p className="text-sm text-muted-foreground mb-10">Last updated: {LAST_UPDATED}</p>

        <div className="space-y-10">
          {sections.map((section) => (
            <div key={section.title}>
              <h2 className="text-lg font-display font-semibold text-foreground mb-4 pb-2 border-b border-border">
                {section.title}
              </h2>
              <div className="space-y-1">
                {section.items.map((item, i) => (
                  <Accordion key={i} q={item.q} a={item.a} />
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Still have questions? */}
        <div className="mt-14 pt-8 border-t border-border text-center">
          <p className="text-foreground/80 text-sm">
            Still have a question?{' '}
            <a href="mailto:hello@hereday.io" className="text-primary font-medium hover:underline">
              hello@hereday.io
            </a>
          </p>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-border bg-card py-8 mt-12">
        <div className="container mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <img src="/hereday-logo.png" alt="Hereday" className="h-16 w-auto -my-3 opacity-70" />
          <p className="text-xs text-muted-foreground">
            &copy; {new Date().getFullYear()} Hereday LLC. All rights reserved.
          </p>
          <div className="flex gap-4 text-xs text-muted-foreground">
            <Link to="/getting-started" className="hover:text-foreground transition-colors">Getting Started</Link>
            <Link to="/pro" className="hover:text-foreground transition-colors">Pro</Link>
            <Link to="/terms" className="hover:text-foreground transition-colors">Terms</Link>
            <Link to="/privacy" className="hover:text-foreground transition-colors">Privacy</Link>
            <Link to="/refund" className="hover:text-foreground transition-colors">Refunds</Link>
          </div>
        </div>
      </footer>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/*  Accordion                                                          */
/* ------------------------------------------------------------------ */

// Native <details>/<summary> so the answer body is in the rendered
// DOM regardless of open state — required for search engines and
// accessibility tools to read the content without executing JS.
const Accordion = ({ q, a }: { q: string; a: React.ReactNode }) => (
  <details className="border-b border-border/60 last:border-0 group">
    <summary className="list-none w-full flex items-center justify-between gap-4 py-4 text-left cursor-pointer">
      <span className="text-sm font-medium text-foreground group-hover:text-primary transition-colors">
        {q}
      </span>
      <span className="shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-45">
        +
      </span>
    </summary>
    <div className="pb-4 text-sm text-foreground/80 leading-relaxed pl-0.5">
      {a}
    </div>
  </details>
);

export default Faq;
