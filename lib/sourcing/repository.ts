import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { sourcingStorage } from '../db';
import type { DB } from '../types';
import type {
  SourcingBrief, SourcingCandidate, SourcingContactRecord, SourcingEvidence,
  SourcingInvite, SourcingInviteContext, SourcingInviteStatus, SourcingJob,
  SourcingJobStatus, SourcingMatchPublic, SourcingMatchRecord, SourcingPlatform,
  SourcingProfile,
} from './types';

export interface SourcingStorage {
  mysql: boolean;
  query(sql: string, params?: unknown[]): Promise<Array<Record<string, unknown>>>;
  execute(sql: string, params?: unknown[]): Promise<{ affectedRows: number }>;
  readJson(): DB;
  jsonTransaction<T>(fn: (data: DB) => T): Promise<T>;
}

const now = () => new Date().toISOString();
const json = <T>(value: unknown, fallback: T): T => {
  if (value == null) return fallback;
  try { return typeof value === 'string' ? JSON.parse(value) as T : value as T; }
  catch { return fallback; }
};
const sqlDate = (value: unknown) => value instanceof Date
  ? value.toISOString()
  : typeof value === 'string' ? new Date(value.replace(' ', 'T') + (value.includes('Z') ? '' : 'Z')).toISOString() : now();
const normalizedEmail = (email: string) => email.trim().toLowerCase();
const emailHash = (email: string) => createHash('sha256').update(normalizedEmail(email)).digest('hex');
const redactEmail = (value: string) => value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted]');
const publicEvidence = (items: SourcingEvidence[]) => items.map((item) => ({
  ...item, sourceUrl: redactEmail(item.sourceUrl),
  title: item.title ? redactEmail(item.title) : undefined,
  excerpt: item.excerpt ? redactEmail(item.excerpt) : undefined,
}));

function canonicalUrl(candidate: SourcingCandidate): string {
  const url = new URL(candidate.profileUrl);
  if (url.protocol !== 'https:') throw new Error('Creator profile URL must use HTTPS');
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const allowed: Record<SourcingPlatform, string> = {
    youtube: 'youtube.com', instagram: 'instagram.com', tiktok: 'tiktok.com',
  };
  if (host !== allowed[candidate.platform]) throw new Error('Creator profile URL does not match platform');
  const path = url.pathname.replace(/\/+$/, '');
  return `https://${host}${candidate.platform === 'youtube' ? path : path.toLowerCase()}`;
}

function identityOf(candidate: SourcingCandidate): string {
  const value = candidate.platformProfileId?.trim() || canonicalUrl(candidate);
  return createHash('sha256').update(`${candidate.platform}:${candidate.platform === 'youtube' ? value : value.toLowerCase()}`).digest('hex');
}

function combinedEvidence(oldEvidence: SourcingEvidence[], newEvidence: SourcingEvidence[]): SourcingEvidence[] {
  const byUrl = new Map<string, SourcingEvidence>();
  for (const item of [...newEvidence, ...oldEvidence]) {
    if (/^https:\/\//i.test(item.sourceUrl) && !byUrl.has(item.sourceUrl)) byUrl.set(item.sourceUrl, item);
  }
  return [...byUrl.values()].slice(0, 10);
}

function profileFromCandidate(candidate: SourcingCandidate, prior?: SourcingProfile): SourcingProfile {
  return {
    id: prior?.id ?? randomUUID(), identityKey: identityOf(candidate),
    platform: candidate.platform, platformProfileId: candidate.platformProfileId?.trim() || prior?.platformProfileId || null,
    profileUrl: canonicalUrl(candidate), displayName: candidate.displayName?.trim() || prior?.displayName || 'Creator',
    handle: candidate.handle?.trim() || prior?.handle || null,
    country: candidate.country?.trim() || prior?.country || null,
    languages: candidate.languages?.length ? candidate.languages : prior?.languages ?? [],
    followers: candidate.followers ?? prior?.followers ?? null,
    typicalViews: candidate.typicalViews ?? prior?.typicalViews ?? null,
    evidence: combinedEvidence(prior?.evidence ?? [], candidate.evidence), observedAt: now(),
  };
}

function contactFromCandidate(profileId: string, candidate: SourcingCandidate): SourcingContactRecord | null {
  if (!candidate.publicBusinessEmail || !candidate.contactSourceUrl) return null;
  const email = normalizedEmail(candidate.publicBusinessEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  try {
    if (new URL(candidate.contactSourceUrl).protocol !== 'https:') return null;
  } catch { return null; }
  return { profileId, email, sourceUrl: candidate.contactSourceUrl, observedAt: now() };
}

function jobFromRow(row: Record<string, unknown>): SourcingJob {
  return {
    id: String(row.id), programId: String(row.programId), userId: String(row.userId),
    idempotencyKey: row.idempotencyKey ? String(row.idempotencyKey) : null,
    brief: json<SourcingBrief>(row.brief, {} as SourcingBrief),
    status: row.status as SourcingJobStatus, stage: String(row.stage),
    qualifiedCount: Number(row.qualifiedCount), warnings: json<string[]>(row.warnings, []),
    createdAt: sqlDate(row.createdAt), updatedAt: sqlDate(row.updatedAt),
  };
}

function profileFromRow(row: Record<string, unknown>): SourcingProfile {
  return {
    id: String(row.id), identityKey: String(row.identityKey), platform: row.platform as SourcingPlatform,
    platformProfileId: row.platformProfileId ? String(row.platformProfileId) : null,
    profileUrl: String(row.profileUrl), displayName: String(row.displayName),
    handle: row.handle ? String(row.handle) : null, country: row.country ? String(row.country) : null,
    languages: json<string[]>(row.languages, []), followers: row.followers == null ? null : Number(row.followers),
    typicalViews: row.typicalViews == null ? null : Number(row.typicalViews),
    evidence: json<SourcingEvidence[]>(row.evidence, []), observedAt: sqlDate(row.observedAt),
  };
}

const JOB_SELECT = `j.id, j.program_id AS programId, j.user_id AS userId, j.idempotency_key AS idempotencyKey,
  j.brief_json AS brief, j.status, j.stage, j.qualified_count AS qualifiedCount, j.warnings_json AS warnings,
  j.created_at AS createdAt, j.updated_at AS updatedAt`;
const PROFILE_SELECT = `id, identity_key AS identityKey, platform, platform_profile_id AS platformProfileId,
  profile_url AS profileUrl, display_name AS displayName, handle, country,
  languages_json AS languages, followers, typical_views AS typicalViews,
  evidence_json AS evidence, observed_at AS observedAt`;

export class SourcingRepository {
  constructor(private readonly store: SourcingStorage = sourcingStorage) {}

  async createJob(input: { id: string; programId: string; userId: string; brief: SourcingBrief; idempotencyKey?: string }): Promise<SourcingJob | null> {
    const key = input.idempotencyKey?.trim() || null;
    if (!this.store.mysql) return this.store.jsonTransaction((data) => {
      const program = data.programs.find((item) => item.id === input.programId && item.userId === input.userId && item.status !== 'deleted');
      if (!program) return null;
      const prior = key ? data.sourcingJobs.find((item) => item.programId === input.programId && item.idempotencyKey === key) : undefined;
      if (prior) return prior;
      const createdAt = now();
      const job: SourcingJob = { id: input.id, programId: input.programId, userId: input.userId, idempotencyKey: key,
        brief: input.brief, status: 'queued', stage: 'queued', qualifiedCount: 0, warnings: [], createdAt, updatedAt: createdAt };
      data.sourcingJobs.push(job);
      return job;
    });
    await this.store.execute(
      `INSERT INTO sourcing_jobs (id,program_id,user_id,idempotency_key,brief_json,status,stage,qualified_count,warnings_json)
       SELECT ?,p.id,p.user_id,?,?,'queued','queued',0,'[]' FROM affiliate_programs p
       WHERE p.id=? AND p.user_id=? AND p.status<>'deleted'
       ON DUPLICATE KEY UPDATE id=id`,
      [input.id, key, JSON.stringify(input.brief), input.programId, input.userId],
    );
    const rows = await this.store.query(
      `SELECT ${JOB_SELECT} FROM sourcing_jobs j WHERE j.program_id=? AND j.user_id=? AND ${key ? 'j.idempotency_key=?' : 'j.id=?'} LIMIT 1`,
      [input.programId, input.userId, key ?? input.id],
    );
    return rows[0] ? jobFromRow(rows[0]) : null;
  }

  async getJob(jobId: string): Promise<SourcingJob | null> {
    if (!this.store.mysql) return this.store.readJson().sourcingJobs.find((job) => job.id === jobId) ?? null;
    const rows = await this.store.query(`SELECT ${JOB_SELECT} FROM sourcing_jobs j WHERE j.id=? LIMIT 1`, [jobId]);
    return rows[0] ? jobFromRow(rows[0]) : null;
  }

  async getOwnedJob(jobId: string, programId: string, userId: string): Promise<SourcingJob | null> {
    if (!this.store.mysql) {
      const data = this.store.readJson();
      return data.programs.some((program) => program.id === programId && program.userId === userId)
        ? data.sourcingJobs.find((job) => job.id === jobId && job.programId === programId && job.userId === userId) ?? null : null;
    }
    const rows = await this.store.query(
      `SELECT ${JOB_SELECT} FROM sourcing_jobs j JOIN affiliate_programs p ON p.id=j.program_id
       WHERE j.id=? AND j.program_id=? AND j.user_id=? AND p.user_id=? LIMIT 1`,
      [jobId, programId, userId, userId],
    );
    return rows[0] ? jobFromRow(rows[0]) : null;
  }

  async listJobs(programId: string, userId: string): Promise<SourcingJob[]> {
    if (!this.store.mysql) {
      const data = this.store.readJson();
      if (!data.programs.some((program) => program.id === programId && program.userId === userId)) return [];
      return data.sourcingJobs.filter((job) => job.programId === programId && job.userId === userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    const rows = await this.store.query(
      `SELECT ${JOB_SELECT} FROM sourcing_jobs j JOIN affiliate_programs p ON p.id=j.program_id
       WHERE j.program_id=? AND j.user_id=? AND p.user_id=? ORDER BY j.created_at DESC LIMIT 30`,
      [programId, userId, userId],
    );
    return rows.map(jobFromRow);
  }

  async updateJob(jobId: string, patch: { status?: SourcingJobStatus; stage?: string; qualifiedCount?: number; warnings?: string[] }): Promise<void> {
    if (!this.store.mysql) {
      await this.store.jsonTransaction((data) => {
        const job = data.sourcingJobs.find((item) => item.id === jobId);
        if (job) Object.assign(job, patch, { updatedAt: now() });
      });
      return;
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    if (patch.status !== undefined) { sets.push('status=?'); params.push(patch.status); }
    if (patch.stage !== undefined) { sets.push('stage=?'); params.push(patch.stage); }
    if (patch.qualifiedCount !== undefined) { sets.push('qualified_count=?'); params.push(patch.qualifiedCount); }
    if (patch.warnings !== undefined) { sets.push('warnings_json=?'); params.push(JSON.stringify(patch.warnings)); }
    if (!sets.length) return;
    await this.store.execute(`UPDATE sourcing_jobs SET ${sets.join(',')},updated_at=CURRENT_TIMESTAMP(3) WHERE id=?`, [...params, jobId]);
  }

  async getCachedCandidates(brief: SourcingBrief, limit: number): Promise<SourcingCandidate[]> {
    if (limit <= 0 || !brief.platforms.length) return [];
    const profiles = this.store.mysql
      ? (await this.store.query(
        `SELECT ${PROFILE_SELECT} FROM sourcing_profiles WHERE platform IN (${brief.platforms.map(() => '?').join(',')})
         AND observed_at >= DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL 30 DAY)
         ORDER BY typical_views DESC, observed_at DESC LIMIT 300`, brief.platforms,
      )).map(profileFromRow)
      : this.store.readJson().sourcingProfiles.filter((profile) => brief.platforms.includes(profile.platform) &&
        Date.now() - Date.parse(profile.observedAt) <= 30 * 86400_000);
    const niches = brief.niches.map((value) => value.trim().toLowerCase()).filter(Boolean);
    return profiles.filter((profile) => {
      if (brief.requireCountryMatch && !brief.countries.some((country) => country.toLowerCase() === profile.country?.toLowerCase())) return false;
      if (brief.requireLanguageMatch && profile.languages.length && !profile.languages.some((language) => brief.languages.some((wanted) => wanted.toLowerCase() === language.toLowerCase()))) return false;
      const corpus = [profile.displayName, ...profile.evidence.flatMap((item) => [item.title, item.excerpt])].filter(Boolean).join(' ').toLowerCase();
      return niches.length === 0 || niches.some((niche) => corpus.includes(niche));
    }).sort((a, b) => (b.typicalViews ?? -1) - (a.typicalViews ?? -1)).slice(0, limit).map((profile) => ({
      platform: profile.platform, platformProfileId: profile.platformProfileId ?? undefined,
      profileUrl: profile.profileUrl, displayName: profile.displayName, handle: profile.handle ?? undefined,
      country: profile.country ?? undefined, languages: profile.languages,
      followers: profile.followers ?? undefined, typicalViews: profile.typicalViews ?? undefined,
      evidence: profile.evidence,
    }));
  }

  async upsertProfile(candidate: SourcingCandidate): Promise<SourcingProfile> {
    const key = identityOf(candidate);
    if (!this.store.mysql) return this.store.jsonTransaction((data) => {
      const prior = data.sourcingProfiles.find((profile) => profile.identityKey === key);
      const next = profileFromCandidate(candidate, prior);
      if (prior) Object.assign(prior, next); else data.sourcingProfiles.push(next);
      const contact = contactFromCandidate(next.id, candidate);
      if (contact) {
        const existing = data.sourcingContacts.find((item) => item.profileId === next.id);
        if (existing) Object.assign(existing, contact); else data.sourcingContacts.push(contact);
      }
      return next;
    });
    const existingRows = await this.store.query(`SELECT ${PROFILE_SELECT} FROM sourcing_profiles WHERE identity_key=? LIMIT 1`, [key]);
    const next = profileFromCandidate(candidate, existingRows[0] ? profileFromRow(existingRows[0]) : undefined);
    await this.store.execute(
      `INSERT INTO sourcing_profiles (id,identity_key,platform,platform_profile_id,profile_url,display_name,handle,country,
       languages_json,followers,typical_views,evidence_json,observed_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE platform_profile_id=VALUES(platform_profile_id),profile_url=VALUES(profile_url),
       display_name=VALUES(display_name),handle=VALUES(handle),country=VALUES(country),
       languages_json=VALUES(languages_json),followers=VALUES(followers),typical_views=VALUES(typical_views),
       evidence_json=VALUES(evidence_json),observed_at=CURRENT_TIMESTAMP(3)`,
      [next.id, next.identityKey, next.platform, next.platformProfileId, next.profileUrl, next.displayName,
        next.handle, next.country, JSON.stringify(next.languages), next.followers, next.typicalViews, JSON.stringify(next.evidence)],
    );
    const rows = await this.store.query(`SELECT ${PROFILE_SELECT} FROM sourcing_profiles WHERE identity_key=? LIMIT 1`, [key]);
    const profile = profileFromRow(rows[0]);
    const contact = contactFromCandidate(profile.id, candidate);
    if (contact) await this.store.execute(
      `INSERT INTO sourcing_contacts (profile_id,email,source_url,observed_at) VALUES (?,?,?,CURRENT_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE email=VALUES(email),source_url=VALUES(source_url),observed_at=CURRENT_TIMESTAMP(3)`,
      [profile.id, contact.email, contact.sourceUrl],
    );
    return profile;
  }

  private publicMatch(match: SourcingMatchRecord, profile: SourcingProfile, data: DB): SourcingMatchPublic {
    const contact = data.sourcingContacts.find((item) => item.profileId === profile.id);
    const invite = data.sourcingInvites.find((item) => item.programId === match.programId && item.profileId === profile.id);
    return {
      id: match.id, jobId: match.jobId, programId: match.programId,
      platform: profile.platform, profileUrl: profile.profileUrl, displayName: redactEmail(profile.displayName),
      country: profile.country, languages: profile.languages, followers: profile.followers,
      typicalViews: profile.typicalViews, score: match.score, explanation: redactEmail(match.explanation),
      evidence: publicEvidence(match.evidence), contactAvailable: Boolean(contact && !data.sourcingSuppressions.some((s) => s.emailHash === emailHash(contact.email))),
      inviteStatus: invite?.status ?? null,
    };
  }

  private matchFromRow(row: Record<string, unknown>): SourcingMatchPublic {
    return {
      id: String(row.id), jobId: String(row.jobId), programId: String(row.programId),
      platform: row.platform as SourcingPlatform, profileUrl: String(row.profileUrl),
      displayName: redactEmail(String(row.displayName)), country: row.country ? String(row.country) : null,
      languages: json<string[]>(row.languages, []), followers: row.followers == null ? null : Number(row.followers),
      typicalViews: row.typicalViews == null ? null : Number(row.typicalViews),
      score: Number(row.score), explanation: redactEmail(String(row.explanation)),
      evidence: publicEvidence(json<SourcingEvidence[]>(row.evidence, [])), contactAvailable: Boolean(Number(row.contactAvailable)),
      inviteStatus: row.inviteStatus ? row.inviteStatus as SourcingInviteStatus : null,
    };
  }

  private readonly MATCH_SELECT = `m.id,m.job_id AS jobId,m.program_id AS programId,p.platform,p.profile_url AS profileUrl,
    p.display_name AS displayName,p.country,p.languages_json AS languages,p.followers,p.typical_views AS typicalViews,
    m.score,m.explanation,m.evidence_json AS evidence,
    EXISTS(SELECT 1 FROM sourcing_contacts c WHERE c.profile_id=p.id AND NOT EXISTS
      (SELECT 1 FROM sourcing_contact_suppressions s WHERE s.email_hash=SHA2(LOWER(c.email),256))) AS contactAvailable,
    i.status AS inviteStatus`;

  async saveMatch(input: { id: string; jobId: string; programId: string; profileId: string; score: number; explanation: string; evidence: SourcingEvidence[] }): Promise<SourcingMatchPublic> {
    if (!this.store.mysql) return this.store.jsonTransaction((data) => {
      if (!data.sourcingJobs.some((job) => job.id === input.jobId && job.programId === input.programId)) throw new Error('Job not found');
      const profile = data.sourcingProfiles.find((item) => item.id === input.profileId);
      if (!profile) throw new Error('Creator profile not found');
      let match = data.sourcingMatches.find((item) => item.programId === input.programId && item.profileId === input.profileId);
      if (!match) {
        match = { ...input, createdAt: now() };
        data.sourcingMatches.push(match);
      } else Object.assign(match, { jobId: input.jobId, score: input.score, explanation: input.explanation, evidence: input.evidence });
      return this.publicMatch(match, profile, data);
    });
    await this.store.execute(
      `INSERT INTO sourcing_matches (id,program_id,job_id,profile_id,score,explanation,evidence_json)
       SELECT ?,j.program_id,j.id,?,?,?,? FROM sourcing_jobs j WHERE j.id=? AND j.program_id=?
       ON DUPLICATE KEY UPDATE job_id=VALUES(job_id),score=VALUES(score),explanation=VALUES(explanation),evidence_json=VALUES(evidence_json)`,
      [input.id, input.profileId, input.score, input.explanation, JSON.stringify(input.evidence), input.jobId, input.programId],
    );
    const rows = await this.store.query(
      `SELECT ${this.MATCH_SELECT} FROM sourcing_matches m JOIN sourcing_profiles p ON p.id=m.profile_id
       LEFT JOIN sourcing_invites i ON i.program_id=m.program_id AND i.profile_id=m.profile_id
       WHERE m.program_id=? AND m.profile_id=? LIMIT 1`, [input.programId, input.profileId],
    );
    if (!rows[0]) throw new Error('Unable to save creator match');
    return this.matchFromRow(rows[0]);
  }

  async listMatches(programId: string, userId: string): Promise<SourcingMatchPublic[]> {
    if (!this.store.mysql) {
      const data = this.store.readJson();
      if (!data.programs.some((program) => program.id === programId && program.userId === userId)) return [];
      return data.sourcingMatches.filter((match) => match.programId === programId).flatMap((match) => {
        const profile = data.sourcingProfiles.find((item) => item.id === match.profileId);
        return profile ? [this.publicMatch(match, profile, data)] : [];
      }).sort((a, b) => b.score - a.score);
    }
    const rows = await this.store.query(
      `SELECT ${this.MATCH_SELECT} FROM sourcing_matches m JOIN sourcing_profiles p ON p.id=m.profile_id
       JOIN affiliate_programs ap ON ap.id=m.program_id AND ap.user_id=?
       LEFT JOIN sourcing_invites i ON i.program_id=m.program_id AND i.profile_id=m.profile_id
       WHERE m.program_id=? ORDER BY m.score DESC LIMIT 100`, [userId, programId],
    );
    return rows.map((row) => this.matchFromRow(row));
  }

  private inviteFromRow(row: Record<string, unknown>): SourcingInvite {
    return {
      id: String(row.id), programId: String(row.programId), matchId: String(row.matchId),
      profileId: String(row.profileId), optOutToken: String(row.optOutToken),
      status: row.status as SourcingInviteStatus, createdAt: sqlDate(row.createdAt),
      updatedAt: sqlDate(row.updatedAt), sentAt: row.sentAt ? sqlDate(row.sentAt) : null,
      error: row.error ? String(row.error) : null,
    };
  }

  private readonly INVITE_SELECT = `i.id,i.program_id AS programId,i.match_id AS matchId,
    i.profile_id AS profileId,i.opt_out_token AS optOutToken,i.status,
    i.created_at AS createdAt,i.updated_at AS updatedAt,i.sent_at AS sentAt,i.error`;

  async reserveInvite(input: { id: string; matchId: string; programId: string; userId: string }): Promise<SourcingInvite | null> {
    if (!this.store.mysql) return this.store.jsonTransaction((data) => {
      const program = data.programs.find((item) => item.id === input.programId && item.userId === input.userId && item.status === 'active');
      const match = data.sourcingMatches.find((item) => item.id === input.matchId && item.programId === input.programId);
      if (!program || !match) return null;
      const contact = data.sourcingContacts.find((item) => item.profileId === match.profileId);
      if (!contact || data.sourcingSuppressions.some((item) => item.emailHash === emailHash(contact.email))) return null;
      const existing = data.sourcingInvites.find((item) => item.programId === input.programId && item.profileId === match.profileId);
      if (existing) {
        if (existing.status === 'failed') Object.assign(existing, { status: 'queued', error: null, updatedAt: now() });
        return existing;
      }
      const timestamp = now();
      const invite: SourcingInvite = { id: input.id, programId: input.programId, matchId: input.matchId,
        profileId: match.profileId, optOutToken: randomBytes(24).toString('hex'), status: 'queued',
        createdAt: timestamp, updatedAt: timestamp, sentAt: null, error: null };
      data.sourcingInvites.push(invite);
      return invite;
    });
    await this.store.execute(
      `INSERT INTO sourcing_invites (id,program_id,match_id,profile_id,opt_out_token,status)
       SELECT ?,m.program_id,m.id,m.profile_id,?,'queued' FROM sourcing_matches m
       JOIN affiliate_programs p ON p.id=m.program_id AND p.user_id=? AND p.status='active'
       JOIN sourcing_contacts c ON c.profile_id=m.profile_id
       LEFT JOIN sourcing_contact_suppressions s ON s.email_hash=SHA2(LOWER(c.email),256)
       WHERE m.id=? AND m.program_id=? AND s.email_hash IS NULL
       ON DUPLICATE KEY UPDATE error=IF(status='failed',NULL,error),
       updated_at=IF(status='failed',CURRENT_TIMESTAMP(3),updated_at),
       status=IF(status='failed','queued',status)`,
      [input.id, randomBytes(24).toString('hex'), input.userId, input.matchId, input.programId],
    );
    const rows = await this.store.query(
      `SELECT ${this.INVITE_SELECT} FROM sourcing_invites i JOIN sourcing_matches m ON m.id=i.match_id
       JOIN affiliate_programs p ON p.id=i.program_id AND p.user_id=? AND p.status='active'
       JOIN sourcing_contacts c ON c.profile_id=i.profile_id
       LEFT JOIN sourcing_contact_suppressions s ON s.email_hash=SHA2(LOWER(c.email),256)
       WHERE m.id=? AND i.program_id=? AND s.email_hash IS NULL LIMIT 1`,
      [input.userId, input.matchId, input.programId],
    );
    return rows[0] ? this.inviteFromRow(rows[0]) : null;
  }

  async claimInvite(inviteId: string): Promise<SourcingInvite | null> {
    if (!this.store.mysql) return this.store.jsonTransaction((data) => {
      const invite = data.sourcingInvites.find((item) => item.id === inviteId && item.status === 'queued');
      if (!invite) return null;
      invite.status = 'sending'; invite.updatedAt = now();
      return invite;
    });
    const changed = await this.store.execute(
      `UPDATE sourcing_invites SET status='sending',updated_at=CURRENT_TIMESTAMP(3) WHERE id=? AND status='queued'`, [inviteId],
    );
    if (!changed.affectedRows) return null;
    const rows = await this.store.query(`SELECT ${this.INVITE_SELECT} FROM sourcing_invites i WHERE i.id=? LIMIT 1`, [inviteId]);
    return rows[0] ? this.inviteFromRow(rows[0]) : null;
  }

  async getPrivateContactForInvite(inviteId: string): Promise<SourcingInviteContext | null> {
    if (!this.store.mysql) {
      const data = this.store.readJson();
      const invite = data.sourcingInvites.find((item) => item.id === inviteId && item.status === 'sending');
      if (!invite) return null;
      const program = data.programs.find((item) => item.id === invite.programId && item.status === 'active');
      const contact = data.sourcingContacts.find((item) => item.profileId === invite.profileId);
      if (!program || !contact || data.sourcingSuppressions.some((item) => item.emailHash === emailHash(contact.email))) return null;
      const user = data.users.find((item) => item.id === program.userId);
      const store = data.stores.find((item) => item.id === program.storeId);
      return { inviteId, programId: program.id, matchId: invite.matchId, profileId: invite.profileId,
        userId: program.userId, optOutToken: invite.optOutToken, email: contact.email, sourceUrl: contact.sourceUrl,
        programName: program.name, brandName: user?.name || program.name, shopDomain: store?.shopDomain || '',
        commissionRate: program.commissionRate, programType: program.programType };
    }
    const rows = await this.store.query(
      `SELECT i.id AS inviteId,i.program_id AS programId,i.match_id AS matchId,i.profile_id AS profileId,
       i.opt_out_token AS optOutToken,c.email,c.source_url AS sourceUrl,p.user_id AS userId,
       p.name AS programName,u.name AS brandName,s.shop_domain AS shopDomain,
       p.commission_rate AS commissionRate,p.program_type AS programType
       FROM sourcing_invites i JOIN affiliate_programs p ON p.id=i.program_id AND p.status='active'
       JOIN users u ON u.id=p.user_id JOIN shopify_stores s ON s.id=p.store_id
       JOIN sourcing_contacts c ON c.profile_id=i.profile_id
       LEFT JOIN sourcing_contact_suppressions x ON x.email_hash=SHA2(LOWER(c.email),256)
       WHERE i.id=? AND i.status='sending' AND x.email_hash IS NULL LIMIT 1`, [inviteId],
    );
    if (!rows[0]) return null;
    const row = rows[0];
    return { inviteId: String(row.inviteId), programId: String(row.programId), matchId: String(row.matchId),
      profileId: String(row.profileId), optOutToken: String(row.optOutToken), email: String(row.email),
      sourceUrl: String(row.sourceUrl), userId: String(row.userId), programName: String(row.programName),
      brandName: String(row.brandName), shopDomain: String(row.shopDomain),
      commissionRate: Number(row.commissionRate), programType: row.programType as 'open' | 'approval' };
  }

  async finishInvite(inviteId: string, status: 'sent' | 'failed', error?: string): Promise<void> {
    if (!this.store.mysql) {
      await this.store.jsonTransaction((data) => {
        const invite = data.sourcingInvites.find((item) => item.id === inviteId && item.status === 'sending');
        if (invite) Object.assign(invite, { status, updatedAt: now(), sentAt: status === 'sent' ? now() : null, error: error ?? null });
      });
      return;
    }
    await this.store.execute(
      `UPDATE sourcing_invites SET status=?,error=?,sent_at=IF(?='sent',CURRENT_TIMESTAMP(3),NULL),
       updated_at=CURRENT_TIMESTAMP(3) WHERE id=? AND status='sending'`,
      [status, error ?? null, status, inviteId],
    );
  }

  async suppressContact(email: string): Promise<void> {
    const hash = emailHash(email);
    if (!this.store.mysql) {
      await this.store.jsonTransaction((data) => {
        if (!data.sourcingSuppressions.some((item) => item.emailHash === hash)) data.sourcingSuppressions.push({ emailHash: hash, createdAt: now() });
      });
      return;
    }
    await this.store.execute(`INSERT IGNORE INTO sourcing_contact_suppressions (email_hash) VALUES (?)`, [hash]);
  }

  async suppressContactByToken(token: string): Promise<boolean> {
    if (!/^[a-f0-9]{48}$/.test(token)) return false;
    if (!this.store.mysql) return this.store.jsonTransaction((data) => {
      const invite = data.sourcingInvites.find((item) => item.optOutToken === token);
      const contact = invite && data.sourcingContacts.find((item) => item.profileId === invite.profileId);
      if (!contact) return false;
      const hash = emailHash(contact.email);
      if (!data.sourcingSuppressions.some((item) => item.emailHash === hash)) data.sourcingSuppressions.push({ emailHash: hash, createdAt: now() });
      return true;
    });
    const rows = await this.store.query(
      `SELECT c.email FROM sourcing_invites i JOIN sourcing_contacts c ON c.profile_id=i.profile_id
       WHERE i.opt_out_token=? LIMIT 1`, [token],
    );
    if (!rows[0]) return false;
    await this.suppressContact(String(rows[0].email));
    return true;
  }
}
