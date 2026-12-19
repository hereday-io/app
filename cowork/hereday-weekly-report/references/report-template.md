# Report Template

Use this exact structure. Fill in the bracketed sections. Delete any placeholder instructions after filling in.

```markdown
# Hereday.io — Weekly Report
**Week of [Month D]–[Month D, YYYY]** (the 7 days ending at the start of the run day, America/Chicago)

## Summary
[2-3 sentences. What's the one-line story of this week? What mattered most?]

---

## Product Development

### Shipped
[3-6 bullets grouped by theme. Lead with user/business outcome. Link PR or commit hash in parens at the end.
Example:
- Reduced onboarding time from 4 min to 90 sec by collapsing step 2 and 3 ([#142](...))
- Fixed timezone drift on scheduled sends affecting ~8% of users ([a3f9c12](...))]

### In flight
[Work that's open or partially done. Note % done if knowable. Flag anything blocked.]

### Blockers / risks
[Name them plainly. If none, write "None this week."]

---

## Business

### Metrics at a glance
Hereday sells one-time Pro unlocks, not subscriptions, so there is no MRR or churn. Test transactions are left out (see SKILL.md step 3).

| Metric | This week | Change vs last week |
|---|---|---|
| Pro unlocks sold | [N] | [+/- N] |
| Gross revenue (7d) | $[X] | [+/- $Y] |
| Refunds | [N, $X] | [+/- N] |
| New paying organizers | [N] | [+/- N] |
| Checkouts completed / started | [N / N] | — |
| Promo codes used | [N] | — |

### Notes
[2-4 bullets on anything the raw numbers don't tell — a big organizer signed, a refund, a promo code that drove sales, how many test transactions were left out. If nothing notable, say "Numbers track with last week's trend."]

---

*Generated [Date] from hereday-io/app and Stripe (read-only). Questions → [user name].*
```

## What NOT to include

- Individual commit messages verbatim (group and summarize instead)
- Lists of files changed
- Anything speculative about next week (that belongs in the email's schedule section, not the report)
- Apologies, hedges, or AI-style preamble ("I've put together...")
- Estimates of metrics that weren't provided — write `N/A` instead
