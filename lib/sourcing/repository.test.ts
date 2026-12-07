import { describe, expect, it } from 'vitest';
import type { DB } from '../types';
import { SourcingRepository, type SourcingStorage } from './repository';
import type { SourcingBrief, SourcingCandidate } from './types';

const brief: SourcingBrief = {
  objective: 'Find finance creators', countries: ['US'], languages: ['English'],
  niches: ['finance'], platforms: ['youtube'], requestedCount: 10,
  requireCountryMatch: false, requireLanguageMatch: true,
  programName: 'Finance affiliates', programDescription: null,
  programCategory: 'Finance', shopDomain: 'shop.example.com', commissionRate: 10,
};

function fixture() {
  const data = {
    users: [{ id: 'brand-1', name: 'Example Brand' }],
    stores: [{ id: 'store-1', shopDomain: 'example.myshopify.com' }],
    programs: [{ id: 'program-1', userId: 'brand-1', storeId: 'store-1', status: 'active', name: 'Example Program', commissionRate: 10, programType: 'open' }],
    sourcingJobs: [], sourcingProfiles: [], sourcingMatches: [],
    sourcingContacts: [], sourcingInvites: [], sourcingSuppressions: [],
  } as unknown as DB;
  const storage: SourcingStorage = {
    mysql: false,
    readJson: () => data,
    jsonTransaction: async (fn) => fn(data),
    query: async () => { throw new Error('unexpected SQL query'); },
    execute: async () => { throw new Error('unexpected SQL write'); },
  };
  return { data, repository: new SourcingRepository(storage) };
}

const candidate: SourcingCandidate = {
  platform: 'youtube', platformProfileId: 'UC123',
  profileUrl: 'https://www.youtube.com/channel/UC123',
  displayName: 'Finance Creator', followers: 50_000, typicalViews: 25_000,
  evidence: [{ provider: 'youtube', sourceUrl: 'https://youtube.com/watch?v=one', observedAt: '2026-12-07T00:00:00Z', title: 'Finance explained' }],
  publicBusinessEmail: 'Business@creator.example',
  contactSourceUrl: 'https://creator.example/contact',
};

describe('InBFF sourcing repository', () => {
  it('scopes jobs to the owning brand', async () => {
    const { repository } = fixture();
    await repository.createJob({ id: 'job-1', programId: 'program-1', userId: 'brand-1', brief });
    expect((await repository.getOwnedJob('job-1', 'program-1', 'brand-1'))?.id).toBe('job-1');
    expect(await repository.getOwnedJob('job-1', 'program-1', 'other-brand')).toBeNull();
    expect(await repository.listJobs('program-1', 'other-brand')).toEqual([]);
  });

  it('reuses creator identity and keeps private contact out of public matches', async () => {
    const { repository, data } = fixture();
    await repository.createJob({ id: 'job-1', programId: 'program-1', userId: 'brand-1', brief });
    const first = await repository.upsertProfile(candidate);
    const second = await repository.upsertProfile({ ...candidate, profileUrl: 'https://youtube.com/@financecreator', typicalViews: 30_000 });
    expect(second.id).toBe(first.id);
    expect(data.sourcingProfiles).toHaveLength(1);
    const match = await repository.saveMatch({ id: 'match-1', jobId: 'job-1', programId: 'program-1', profileId: first.id, score: 88,
      explanation: 'Contact Business@creator.example for finance',
      evidence: [{ ...candidate.evidence[0], excerpt: 'Email Business@creator.example' }] });
    expect(match.contactAvailable).toBe(true);
    expect(match.typicalViews).toBe(30_000);
    expect(match.explanation).not.toContain('Business@creator.example');
    expect(JSON.stringify(match.evidence)).not.toContain('Business@creator.example');
    expect(JSON.stringify(await repository.listMatches('program-1', 'brand-1'))).not.toContain('Business@creator.example');
    expect(await repository.listMatches('program-1', 'other-brand')).toEqual([]);
  });

  it('reserves one invitation per program/profile and respects suppression', async () => {
    const { repository } = fixture();
    await repository.createJob({ id: 'job-1', programId: 'program-1', userId: 'brand-1', brief });
    const profile = await repository.upsertProfile(candidate);
    await repository.saveMatch({ id: 'match-1', jobId: 'job-1', programId: 'program-1', profileId: profile.id, score: 88, explanation: 'Good match', evidence: candidate.evidence });
    expect(await repository.reserveInvite({ id: 'invite-foreign', matchId: 'match-1', programId: 'program-1', userId: 'other-brand' })).toBeNull();
    const first = await repository.reserveInvite({ id: 'invite-1', matchId: 'match-1', programId: 'program-1', userId: 'brand-1' });
    expect(first?.status).toBe('queued');
    const second = await repository.reserveInvite({ id: 'invite-2', matchId: 'match-1', programId: 'program-1', userId: 'brand-1' });
    expect(second?.id).toBe('invite-1');
    expect(await repository.getPrivateContactForInvite('invite-1')).toBeNull();
    expect((await repository.claimInvite('invite-1'))?.status).toBe('sending');
    expect((await repository.getPrivateContactForInvite('invite-1'))?.email).toBe('business@creator.example');
    await repository.suppressContact('BUSINESS@creator.example');
    expect(await repository.getPrivateContactForInvite('invite-1')).toBeNull();
  });

  it('claims once, allows explicit retry after failure, and suppresses by opaque token', async () => {
    const { repository } = fixture();
    await repository.createJob({ id: 'job-1', programId: 'program-1', userId: 'brand-1', brief });
    const profile = await repository.upsertProfile(candidate);
    await repository.saveMatch({ id: 'match-1', jobId: 'job-1', programId: 'program-1', profileId: profile.id, score: 88, explanation: 'Good match', evidence: candidate.evidence });
    const invite = await repository.reserveInvite({ id: 'invite-1', matchId: 'match-1', programId: 'program-1', userId: 'brand-1' });
    expect(invite?.optOutToken).toMatch(/^[a-f0-9]{48}$/);
    expect((await repository.claimInvite('invite-1'))?.status).toBe('sending');
    expect(await repository.claimInvite('invite-1')).toBeNull();
    await repository.finishInvite('invite-1', 'failed', 'Mail provider unavailable');
    expect((await repository.reserveInvite({ id: 'invite-2', matchId: 'match-1', programId: 'program-1', userId: 'brand-1' }))?.status).toBe('queued');
    expect(await repository.suppressContactByToken(invite!.optOutToken)).toBe(true);
    expect(await repository.reserveInvite({ id: 'invite-3', matchId: 'match-1', programId: 'program-1', userId: 'brand-1' })).toBeNull();
  });

  it('requires an active program before reserving an invitation', async () => {
    const { repository, data } = fixture();
    await repository.createJob({ id: 'job-1', programId: 'program-1', userId: 'brand-1', brief });
    const profile = await repository.upsertProfile(candidate);
    await repository.saveMatch({ id: 'match-1', jobId: 'job-1', programId: 'program-1', profileId: profile.id, score: 88, explanation: 'Good match', evidence: candidate.evidence });
    data.programs[0].status = 'paused';
    expect(await repository.reserveInvite({ id: 'invite-1', matchId: 'match-1', programId: 'program-1', userId: 'brand-1' })).toBeNull();
  });
});
