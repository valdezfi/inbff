# InBFF creator automation design

## Intent

Give an InBFF brand a repeatable way to find, assess, save, and invite creators for one of its affiliate programs. The brand should be able to start from its existing program, review evidence for each suggested creator, select whom to invite, and let the creator join through InBFF's existing open or approval flow.

## Approaches considered

1. Copy the entire YouBFF campaign backend and dashboard. This preserves feature names but creates a second campaign, user, database, and email system inside InBFF.
2. Call YouBFF as a remote sourcing service. This would centralize discovery but requires cross-product identity, service authentication, and uptime coupling that neither product currently has.
3. **Chosen:** port the discovery, qualification, cache, and durable job ideas into a small InBFF module attached to `AffiliateProgram`. Keep InBFF auth, MySQL/JSON storage, Mailgun, and existing join/application routes.

## Brand workflow

1. On `/dashboard/programs/[id]/sourcing`, the owner enters target markets, languages, niches, platforms, and a concise objective. The program name, category, description, and store domain provide context. Search can run for a draft or active program.
2. A durable background job searches saved creator intelligence first, then available external providers. YouTube uses public channel and recent video data; Instagram and TikTok use available web discovery. Gemini plans queries and scores evidence. Candidates are deduplicated by platform identity and saved globally; program matches are scoped to the brand's program.
3. The result list shows channel/profile URL, public name, platform, follower count, typical recent views when available, relevance score, and the evidence used. It shows an explicit partial outcome when fewer than requested creators pass checks. Audience geography is marked unverified unless an authorized source supplies it.
4. The brand selects a match and requests an invitation. Only then does the system send email to a sourced public business address. InBFF creator accounts have no verified link to an external social profile, so names alone must never be used to join them. The address never appears in brand-facing responses. A missing or suppressed contact produces a visible unavailable state.
5. The invitation links to `/join/[programId]`, which already handles open programs and approval-required programs. A draft or paused program cannot send invitations. Every send is recorded and idempotent; opt-out is honored.

## Data and runtime

- Add additive MySQL tables for global creator profiles, public evidence/metrics, program search jobs and matches, private contact points, invitations, and suppressions. Provide a separate migration for existing MySQL databases; do not rerun the initial schema file. Provide the same fields in the JSON fallback for local development, but require MySQL in production because a serverless filesystem is not durable.
- Use Inngest to run searches and invitation sends with retries and per-program concurrency. Routes create jobs and return immediately; the UI polls status. Provider calls have a bounded budget and failures become visible warnings.
- Configure Gemini, YouTube, Tavily, Hunter, Inngest, and Mailgun through server-side environment variables. Search readiness reports which providers are available. No fixture data appears in production results.
- Keep platform URLs public, contact addresses private, and SQL queries scoped to the authenticated program owner. Recheck ownership, active program status, suppression, and email configuration immediately before sending. No invitation is sent automatically merely because a creator was discovered.

## Success and limits

- A brand can run a search, see real evidence-backed matches, reuse saved profiles on later searches, and invite a selected contact through the existing affiliate join flow.
- The system does not claim a creator's audience-country percentages or availability from public profile data. Those require creator cooperation or an authorized audience-data provider.
- The app does not guarantee the requested result count; it returns a partial shortlist rather than padding weak matches.
- Production deployment requires the additive migration and provider keys. Missing email configuration must fail closed rather than log an invitation as sent.
