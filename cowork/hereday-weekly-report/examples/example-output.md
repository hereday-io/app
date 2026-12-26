<!-- Illustrative example only: every name and number below is made up. Use it for tone and shape, never as data. -->

# Hereday.io — Weekly Report
**Week of Apr 14–20, 2026**

## Summary
Shipped a faster signup path and fixed the timezone bug that was hitting ~8% of scheduled sends. Six Pro unlocks sold, two of them from last week's outreach. No critical blockers heading into next week.

---

## Product Development

### Shipped
- Cut signup abandonment ~18% by collapsing onboarding steps 2 and 3 into a single screen (#142)
- Fixed timezone drift on scheduled sends that was affecting ~8% of users (a3f9c12, f02e1a9)
- Moved staging deploys to Fly.io — build times down from 7 min to 2:10 (#145)
- Added CSV export for customer reports (long-standing request from 3 accounts) (#147)

### In flight
- Auth refactor (#148) — ~70% done, blocked on a decision about session length defaults
- Pricing page redesign — copy draft complete, layout in progress

### Blockers / risks
- Session length decision needs a founder call — Matt flagged on Thursday but hasn't been resolved

---

## Business

### Metrics at a glance
| Metric | This week | Change vs last week |
|---|---|---|
| Pro unlocks sold | 6 | +2 |
| Gross revenue (7d) | $294 | +$98 |
| Refunds | 1, $49 | +1 |
| New paying organizers | 5 | +2 |
| Checkouts completed / started | 6 / 9 | — |
| Promo codes used | 2 | — |

### Notes
- Two of the six unlocks came from the EXAMPLE20 code sent in last week's outreach
- The refund was an organizer who bought Pro for the wrong event; they rebought on the right one the same day
- Three checkouts were left open at the payment step — worth checking whether the price is a surprise on that page
- Left out 2 test transactions

---

*Generated 2026-04-18. Questions → [founder@hereday.io].*
