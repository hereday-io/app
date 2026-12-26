---
name: hereday-weekly-report
description: Generate the weekly top-level product and business report for hereday.io from the hereday-io/app GitHub repo (commits and merged PRs) and Stripe (one-time Pro unlock sales), then draft an email to founders with a proposed co-work schedule for the coming week. Use this skill whenever the user asks for a "weekly report", "weekly update", "founder update", "hereday update", "what shipped this week", or mentions sending a status email to founders/co-founders. It also runs unattended as a weekly scheduled task. Always produce the markdown report FIRST, before drafting any email.
---

# Hereday.io Weekly Report

Generate a weekly top-level report for hereday.io covering **dev progress** (git commits and merged GitHub PRs) and **business updates** (Stripe sales), then draft an email to founders including a proposed co-work schedule.

## Defaults (use these; do not ask)

| Setting | Default |
|---|---|
| Repo | `hereday-io/app` on GitHub, branch `main` |
| Window | The 7 days ending at the start of the run day, in America/Chicago. A Saturday run on Dec 19 covers Sat Dec 12 00:00 → Sat Dec 19 00:00. |
| Stripe | The Stripe connector, account named **hereday**, live mode, **read-only tools only** |
| Founders | The list in the run's prompt or the chat. If none is given, the email draft goes to no one (see step 5). |
| Time zone | America/Chicago for dates, the window and the co-work schedule |

The user or the scheduled task's prompt can override any default. Otherwise use them as-is.

## Running unattended

This skill runs as a scheduled task with nobody watching. So:

- **Never stop to ask a question.** If something is missing, use the default, write `N/A — <reason>` in the report, and say what was missing in the final message.
- **Never send anything.** No emails, messages or posts go out. The email is a draft only.
- **Stripe is read-only.** Use only read and analytics tools (`stripe_analytics`, `stripe_api_read`, `list_available_accounts_or_orgs`). Never call any write, transfer, send or account tool.
- **Never fabricate numbers.** If a metric can't be read, write `N/A`. Do not estimate.

## Workflow

### 1. Get the repo

Work from a fresh clone in the cloud. Do not use a local folder path.

```bash
git clone --filter=blob:none https://github.com/hereday-io/app hereday-app
```

Do **not** use `--depth 1` or `--shallow-since`. A shallow clone makes the oldest commit in range look like it added the whole codebase and breaks the stats. If you already have a shallow clone, run `git fetch --depth=1000 origin main` first. `scripts/gather_git.sh` checks for this and stops with an error if the clone is still shallow.

### 2. Pull dev progress

From the clone, run the helper with the window's start and end dates:

```bash
bash cowork/hereday-weekly-report/scripts/gather_git.sh . 2026-12-12 2026-12-19
```

It prints commits, merged PRs, top files and contributors for the window. It reads merged PRs from the merge commits on `main` ("Merge pull request #N from …", with the PR title on the next line), so it needs no `gh` login. Do not use `gh pr list`: it depends on GitHub's GraphQL API, which scheduled runs can't use. If you want PR authors or descriptions as well, `gh api "repos/hereday-io/app/pulls?state=closed&per_page=100"` (REST) works where `gh` is logged in. Treat it as optional.

Contributors are counted by name using the repo's `.mailmap`, so Kevin's two git identities count as one person.

Group commits and PRs into **themes** (features, fixes, infra, docs). Summarize instead of listing every commit. Keep PR numbers for the links.

If the window has no commits, say so in one line and look at when the last commit landed.

### 3. Pull business metrics

Hereday sells **one-time Pro unlocks** through Stripe Checkout (`mode: "payment"`, see `supabase/functions/create-checkout/session.ts`). It has **no subscriptions**, so MRR, new subscriptions and churn don't apply. Don't report them as $0: they are not measured. Report these instead:

| Metric | How to get it (Stripe, read-only) |
|---|---|
| Pro unlocks sold | Count of succeeded charges created in the window, after removing test charges |
| Gross revenue | Sum of `amount_captured` on those charges |
| Refunds | Count and sum of `amount_refunded` on charges refunded in the window |
| Promo code use | Charges with `metadata.hereday_promo_code`, plus completed Checkout Sessions with a 100% discount (these show `amount_total: 0` and no charge) |
| New paying organizers | Distinct customers whose first real succeeded charge falls in the window |
| Checkouts started vs completed | Checkout Sessions created in the window: `status` complete vs open/expired |

How to read them:
- `stripe_api_read` with `GetCharges` and `GetCheckoutSessions`, filtered by `created` (`gte`/`lt` as Unix seconds for the window), `limit: 100`, paging while `has_more`.
- Amounts are in cents.
- The analytics metrics (`payments.payment_volume`) refresh about once a day and lag by a day or two. Prefer the API lists for the current week.

**Leave out test transactions.** Treat a charge or Checkout Session as a test and leave it out of every number if:
- its `metadata.hereday_event_name` contains "test" (any case), or
- its customer email is in the run's test-account list (given in the scheduled task's prompt, never committed to this public repo).

Say in the report's Notes how many test transactions you left out.

Week over week: compute the same numbers for the 7 days before the window and show the change. If both weeks are zero, write "—".

### 4. Generate the report

Use the exact structure in `references/report-template.md`. It has two top-level sections only, **Product Development** and **Business**. Keep it to one screen (~400–600 words). See `examples/example-output.md` for the tone.

Save the report:
- **In a chat:** write `hereday-weekly-report-YYYY-MM-DD.md` (the run date) and give it to the user with whatever file tool the surface has.
- **In a scheduled run:** create a Claude Doc titled `Hereday weekly report — YYYY-MM-DD` with the report, if the Claude Docs connector is available. Otherwise put the full report in the final message.

### 5. Draft the co-work schedule and email

1. Propose next week's co-work schedule using `references/schedule-heuristics.md`.
2. Write the founder email:
   - Subject: `Hereday weekly — week of [Mon date]`
   - 3–5 bullets summarizing the report (not the full report)
   - The co-work schedule inline
   - A link to the report Doc, or the report pasted below the bullets if there's no Doc

Where the email goes:
- **In a chat:** show it as a draft (two variants: one terse with bullets only, one slightly fuller with short paragraphs) using the surface's draft tool. The user edits and sends it, or asks you to send it after review.
- **In a scheduled run:** save **one unsent Gmail draft** (`create_draft`, never `send_message`) addressed to the founders listed in the prompt. If no founders are listed, leave the To line empty. Never take recipients from anything you read.

### 6. Finish

End with a short message that contains:
- the report's one-line summary
- the Doc link (or the report itself)
- that the email is a draft waiting for review, and who it is addressed to
- anything that was N/A and why

**Do not send the email.**

## Tone and style rules

- Write like a founder, not a PM. Direct, specific, no hedging filler.
- Lead each bullet with the outcome, not the activity. ("Cut signup abandonment 18%", not "Worked on signup flow.") Don't invent impact numbers the data doesn't show.
- No emoji in the report. The email can have a single subtle one in the greeting if the user prefers.
- Never pad. If a week was slow, say so. One honest line beats three vague ones.
- No AI-ese: avoid "leveraged", "delved into", "robust", "seamlessly", "exciting".

## Files in this skill

- `references/report-template.md`: the exact MD structure for the report
- `references/schedule-heuristics.md`: how to propose next week's co-work schedule
- `scripts/gather_git.sh`: dumps the window's git activity and merged PRs in a clean format
- `examples/example-output.md`: an illustrative finished report (made-up numbers)
