export type SourcingPlatform = 'youtube' | 'instagram' | 'tiktok';
export type SourcingJobStatus = 'queued' | 'running' | 'completed' | 'partial' | 'failed' | 'cancelled';
export type SourcingInviteStatus = 'queued' | 'sending' | 'sent' | 'failed';

export interface SourcingBrief {
  objective: string;
  countries: string[];
  languages: string[];
  niches: string[];
  platforms: SourcingPlatform[];
  requestedCount: number;
  requireCountryMatch: boolean;
  requireLanguageMatch: boolean;
  programName: string;
  programDescription: string | null;
  programCategory: string;
  shopDomain: string;
  commissionRate: number;
}

export interface SourcingEvidence {
  provider: string;
  sourceUrl: string;
  observedAt: string;
  title?: string;
  excerpt?: string;
}

export interface SourcingCandidate {
  platform: SourcingPlatform;
  platformProfileId?: string;
  profileUrl: string;
  displayName?: string;
  handle?: string;
  country?: string;
  languages?: string[];
  followers?: number;
  typicalViews?: number;
  evidence: SourcingEvidence[];
  /** This value is private and must never appear in brand-facing projections. */
  publicBusinessEmail?: string;
  contactSourceUrl?: string;
  businessWebsiteUrl?: string;
}

export interface SourcingQualification {
  contentRelevance: number;
  audienceLanguageRelevance: number;
  countryFit: number;
  platformCreatorTypeFit: number;
  confidence: 'low' | 'medium' | 'high';
  explanation: string;
  evidenceUrls: string[];
}

export interface SourcingJob {
  id: string;
  programId: string;
  userId: string;
  idempotencyKey: string | null;
  brief: SourcingBrief;
  status: SourcingJobStatus;
  stage: string;
  qualifiedCount: number;
  warnings: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SourcingProfile {
  id: string;
  identityKey: string;
  platform: SourcingPlatform;
  platformProfileId: string | null;
  profileUrl: string;
  displayName: string;
  handle: string | null;
  country: string | null;
  languages: string[];
  followers: number | null;
  typicalViews: number | null;
  evidence: SourcingEvidence[];
  observedAt: string;
}

/** Only this projection may cross a brand-facing API boundary. */
export interface SourcingMatchPublic {
  id: string;
  jobId: string;
  programId: string;
  platform: SourcingPlatform;
  profileUrl: string;
  displayName: string;
  country: string | null;
  languages: string[];
  followers: number | null;
  typicalViews: number | null;
  score: number;
  explanation: string;
  evidence: SourcingEvidence[];
  contactAvailable: boolean;
  inviteStatus: SourcingInviteStatus | null;
}

export interface SourcingMatchRecord {
  id: string;
  jobId: string;
  programId: string;
  profileId: string;
  score: number;
  explanation: string;
  evidence: SourcingEvidence[];
  createdAt: string;
}

export interface SourcingInvite {
  id: string;
  programId: string;
  matchId: string;
  profileId: string;
  /** Private token included only in worker and repository results. */
  optOutToken: string;
  status: SourcingInviteStatus;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
  error: string | null;
}

export interface SourcingPrivateContact {
  email: string;
  sourceUrl: string;
}

export interface SourcingInviteContext extends SourcingPrivateContact {
  inviteId: string;
  programId: string;
  matchId: string;
  profileId: string;
  userId: string;
  optOutToken: string;
  programName: string;
  brandName: string;
  shopDomain: string;
  commissionRate: number;
  programType: 'open' | 'approval';
}

export interface SourcingContactRecord extends SourcingPrivateContact {
  profileId: string;
  observedAt: string;
}

export interface SourcingSuppression {
  emailHash: string;
  createdAt: string;
}
