# InBFF Creator Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an InBFF brand discover, qualify, save, and invite external creators for an affiliate program.

**Architecture:** Add a program-scoped sourcing module with global creator intelligence, MySQL persistence and local JSON fallback. Inngest runs discovery and invitation jobs; existing brand auth, program records, Mailgun, and join/application pages remain authoritative.

**Tech Stack:** Next.js 16 App Router, TypeScript, MySQL 8, JSON local fallback, Inngest, Gemini, YouTube Data API, Tavily, Hunter, Mailgun, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-inbff-creator-automation-design.md`

## Global Constraints

- Only the authenticated owner may create or view program sourcing jobs and matches.
- An external profile is not linked to an InBFF user by display name.
- No invitation is sent until the brand selects a match; only a sourced public business address may receive it.
- Require an active program, unsuppressed address, and configured Mailgun at send time.
- Production requires MySQL; JSON storage is local development only.
- Return partial results when quality checks reject candidates; never invent audience-country percentages.
- External provider keys and contact data remain server-side.

## Review Focus

- Duplicate provider results and retries must not create duplicate matches or sends.
- A paused or foreign-owned program must not send an invitation.
- A channel with no usable public business contact must remain visible but not invitable.
- A YouTube channel's declared country must not be presented as its audience geography.
- Provider quota failures must preserve already qualified matches and show a partial state.

---

### Task 1: Storage and migration

**Files:** `lib/sourcing/types.ts`, `lib/sourcing/repository.ts`, `schema/sourcing.sql`, `scripts/migrate-sourcing.mjs`, `lib/types.ts`, `lib/db.ts`, and repository tests.

**Interfaces:** `SourcingRepository.createJob`, `getJob`, `saveCandidates`, `saveMatches`, `listMatches`, `reserveInvite`, `finishInvite`, and `suppressContact`. Both MySQL and local JSON implementations return the same public projections.

- [ ] Write tests for job ownership, global profile deduplication, match deduplication, and private contact omission.
- [ ] Add additive MySQL DDL and a migration runner for existing databases; extend the JSON fallback shape.
- [ ] Implement the repository interfaces and run their focused tests.
- [ ] Commit storage and migration work.

### Task 2: Discovery and qualification

**Files:** `lib/sourcing/providers.ts`, `lib/sourcing/youtube.ts`, `lib/sourcing/qualify.ts`, and provider tests.

**Interfaces:** `discoverCreators(brief, budget)`, `qualifyCreator(brief, candidate)`, and `findPublicBusinessContact(candidate)`.

- [ ] Write tests for YouTube median views, locale/language handling, duplicate channels, weak reach, and provider failures.
- [ ] Port and adapt YouBFF's YouTube, Tavily, Gemini, and Hunter logic to program context; keep per-run call bounds.
- [ ] Run focused tests and commit provider work.

### Task 3: Durable jobs

**Files:** `lib/sourcing/worker.ts`, `lib/sourcing/inngest.ts`, `app/api/inngest/route.ts`, `package.json`, `package-lock.json`, and worker tests.

**Interfaces:** `runProgramSearch(jobId)` and `sendProgramInvite(inviteId)`; both are retry-safe and update persisted status.

- [ ] Write tests for cached-first search, partial results, retries, cancellation/state transitions, and job ownership.
- [ ] Add Inngest events, route, search worker, and bounded concurrency.
- [ ] Run focused tests and commit durable jobs.

### Task 4: Brand routes and invitations

**Files:** `app/api/programs/[id]/sourcing/route.ts`, `app/api/programs/[id]/sourcing/[jobId]/route.ts`, `app/api/programs/[id]/sourcing/matches/[matchId]/invite/route.ts`, `app/api/sourcing/opt-out/route.ts`, `lib/sourcing/invite.ts`, and route tests.

**Interfaces:** Brand routes start a search, poll results, and request an invitation. The invite worker sends through `lib/email.ts` and records the result.

- [ ] Write tests for unauthorized and foreign-owner calls, inactive program, missing contact, suppression, unconfigured Mailgun, and duplicate send.
- [ ] Implement validation, ownership checks, idempotent invitation reservation, opt-out, and Mailgun send.
- [ ] Run focused tests and commit routes and invitations.

### Task 5: Program UI and release guidance

**Files:** `app/dashboard/programs/[id]/sourcing/page.tsx`, `app/dashboard/programs/[id]/sourcing/SourcingClient.tsx`, `app/dashboard/programs/[id]/page.tsx`, `.env.example`, `README.md`, and UI tests.

**Interfaces:** The brand enters a search brief, sees live job status and saved evidence-backed matches, and invites a chosen creator without seeing their email.

- [ ] Write UI tests for brief submission, partial results, hidden contact data, and invitation status.
- [ ] Build the InBFF-styled UI and add a link from the program detail page.
- [ ] Document provider keys, MySQL migration, Inngest registration, and local development.
- [ ] Run `npm test`, `npm run lint`, and `npm run build`; commit final integration.
