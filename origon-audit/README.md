# The Rented Intelligence Audit — Origon x Navvai

Lead magnet web app combining three tools in one:
1. Rent vs Own Audit (enterprise lane): sovereignty verdict, cost of renting curve with crossover, exposure table, 90 day plan
2. Voice Automation Opportunity (fires inside the enterprise lane when they run contact centres)
3. Partner Fit Assessment (partner lane): four pillar partner score, you bring vs Origon brings, co sell plan

AUDIT-LITE architecture. Deterministic client side report is the backbone; AI narrative enhances it and can never blank the report.

## Deploy (Render)
1. Push this folder to a GitHub repo (e.g. NAVVAI-BOYS/origon-audit)
2. New Web Service on Render, connect the repo
3. Build: `pip install -r requirements.txt` · Start: `gunicorn app:app`
4. Env vars:
   - `ANTHROPIC_API_KEY` (optional but recommended: AI narrative + smart reroutes)
   - `ADMIN_KEY` (protects the leads and events APIs)
   - `RESEND_API_KEY` (real report emails; falls back to mailto without it)
   - `FROM_EMAIL` / `CONTACT_EMAIL` (default info@navvai.com)
   - `CALENDLY_URL` (booking link on all CTAs)

## Modes and admin
- Consultant mode (no email gate, for live calls): `/?mode=consultant`
- Leads: `/api/leads?key=ADMIN_KEY` · CSV: `/api/leads.csv?key=ADMIN_KEY`
- Funnel events: `/api/events?key=ADMIN_KEY` (also mirrored to Render logs)
- Health: `/health`

## Doctrine coverage (all 13 points)
Four pillar readiness with reasons per score; verdict computed from the weakest pillar with the rule printed; one initiative ranked first with weighted sub scores and band labels; painkiller vs vitamin badge; money only from the prospect's own figures (rent line, voice saving, hours × rate) with est. labels; blind spot section; Frankenstein check; exposure (shadow AI) table with risk levels; 12 month goal quoted verbatim and filtering the plan; process not pain point via the working session CTA; start small stack wins (two week pilot card); receipts trace table (every answer → what it changed); pain to service map onto Origon's four layers plus savings graphs, with a full client side fallback for every AI section.
