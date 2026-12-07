import type { SourcingCandidate, SourcingPlatform } from './types';
import { YouTubeProvider } from './youtube';
import { GeminiProvider } from './qualify';

export { YouTubeProvider } from './youtube';
export { GeminiProvider, GeminiJsonCompletionClient } from './qualify';

export type ProviderErrorCategory = 'transient' | 'authentication' | 'validation' | 'quota' | 'policy' | 'unknown';

export class ProviderError extends Error {
  constructor(readonly category: ProviderErrorCategory, message: string, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface DiscoveryRequest {
  query: string;
  platform: SourcingPlatform;
  limit: number;
  country?: string;
  language?: string;
}

export interface DiscoveryProvider {
  readonly name: string;
  supports(platform: SourcingPlatform): boolean;
  discover(request: DiscoveryRequest): Promise<SourcingCandidate[]>;
}

export function classifyHttpError(status: number, provider: string): ProviderError {
  if (status === 401 || status === 403) return new ProviderError('authentication', `${provider} returned HTTP ${status}`);
  if (status === 429) return new ProviderError('quota', `${provider} returned HTTP ${status}`);
  if (status >= 500) return new ProviderError('transient', `${provider} returned HTTP ${status}`);
  return new ProviderError('validation', `${provider} returned HTTP ${status}`);
}

function publicEvidenceText(value: string | undefined): string | undefined {
  return value?.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[business email withheld]');
}

export async function readProviderJson<T>(response: Response, provider: string): Promise<T> {
  if (!response.ok) throw classifyHttpError(response.status, provider);
  try { return await response.json() as T; }
  catch { throw new ProviderError('validation', `${provider} returned malformed JSON`); }
}

function canonicalProfile(raw: string, platform: SourcingPlatform): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    if (platform === 'instagram') {
      if (host !== 'instagram.com' || parts.length !== 1 || !/^[A-Za-z0-9._]{1,30}$/.test(parts[0])) return null;
      if (['reel', 'reels', 'p', 'stories', 'explore', 'accounts'].includes(parts[0].toLowerCase())) return null;
      return `https://www.instagram.com/${parts[0].toLowerCase()}/`;
    }
    if (platform === 'tiktok') {
      if (host !== 'tiktok.com' || parts.length !== 1 || !/^@[A-Za-z0-9._]{2,25}$/.test(parts[0])) return null;
      return `https://www.tiktok.com/${parts[0].toLowerCase()}`;
    }
    if (host !== 'youtube.com' || parts.length < 1) return null;
    if (parts.length === 1 && /^@[A-Za-z0-9._-]{3,100}$/.test(parts[0])) return `https://www.youtube.com/${parts[0]}`;
    if (parts.length === 2 && parts[0] === 'channel' && /^UC[A-Za-z0-9_-]+$/.test(parts[1])) return `https://www.youtube.com/channel/${parts[1]}`;
    return null;
  } catch { return null; }
}

export class TavilyProvider implements DiscoveryProvider {
  readonly name = 'tavily';
  constructor(private readonly apiKey: string, private readonly fetcher: typeof fetch = fetch, private readonly timeoutMs = 15_000) {}
  supports(): boolean { return true; }

  async discover(request: DiscoveryRequest): Promise<SourcingCandidate[]> {
    const site = request.platform === 'youtube' ? 'youtube.com' : `${request.platform}.com`;
    const response = await this.fetcher('https://api.tavily.com/search', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: this.apiKey, query: `${request.query} site:${site}`, max_results: Math.min(20, Math.max(1, request.limit)), search_depth: 'advanced' }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const data = await readProviderJson<{ results?: Array<{ title?: string; url?: string; content?: string }> }>(response, this.name);
    const unique = new Map<string, SourcingCandidate>();
    for (const item of data.results ?? []) {
      const profileUrl = item.url && canonicalProfile(item.url, request.platform);
      if (!profileUrl || unique.has(profileUrl)) continue;
      unique.set(profileUrl, {
        platform: request.platform, profileUrl, displayName: publicEvidenceText(item.title?.trim().slice(0, 200)),
        evidence: [{ provider: this.name, sourceUrl: item.url!, title: publicEvidenceText(item.title), excerpt: publicEvidenceText(item.content?.slice(0, 1200)), observedAt: new Date().toISOString() }],
      });
    }
    return [...unique.values()];
  }
}

export interface PublicBusinessContact { email: string; sourceUrl: string }

const sharedHosts = new Set(['youtube.com', 'instagram.com', 'tiktok.com', 'linktr.ee', 'bit.ly', 'x.com', 'twitter.com', 'facebook.com']);
function safeBusinessDomain(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    const domain = url.hostname.toLowerCase().replace(/^www\./, '');
    if (!domain.includes('.') || [...sharedHosts].some(shared => domain === shared || domain.endsWith(`.${shared}`)) || domain.endsWith('.local') || domain === 'localhost') return null;
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(domain) || domain.includes(':')) return null;
    return domain;
  } catch { return null; }
}

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export class HunterProvider {
  readonly name = 'hunter';
  constructor(private readonly apiKey: string, private readonly fetcher: typeof fetch = fetch, private readonly timeoutMs = 15_000) {}

  async findPublicBusinessContact(candidate: SourcingCandidate): Promise<PublicBusinessContact | null> {
    if (candidate.publicBusinessEmail && candidate.contactSourceUrl && emailPattern.test(candidate.publicBusinessEmail)) {
      return { email: candidate.publicBusinessEmail.trim().toLowerCase(), sourceUrl: candidate.contactSourceUrl };
    }
    const domain = safeBusinessDomain(candidate.businessWebsiteUrl);
    if (!domain) return null;
    const url = new URL('https://api.hunter.io/v2/domain-search');
    url.search = new URLSearchParams({ api_key: this.apiKey, domain, limit: '5' }).toString();
    const response = await this.fetcher(url, { signal: AbortSignal.timeout(this.timeoutMs) });
    const data = await readProviderJson<{ data?: { emails?: Array<{ value?: string; sources?: Array<{ uri?: string }> }> } }>(response, this.name);
    for (const item of data.data?.emails ?? []) {
      const sourceUrl = item.sources?.find(source => source.uri)?.uri;
      if (item.value && emailPattern.test(item.value) && sourceUrl?.startsWith('https://')) {
        return { email: item.value.trim().toLowerCase(), sourceUrl };
      }
    }
    return null;
  }
}

export interface SourcingProviderRegistry {
  discovery: DiscoveryProvider[];
  gemini?: GeminiProvider;
  hunter?: HunterProvider;
}

export function createSourcingProviders(env: Record<string, string | undefined> = process.env): SourcingProviderRegistry {
  const youtube = env.YOUTUBE_API_KEY?.trim();
  const tavily = env.TAVILY_API_KEY?.trim();
  const gemini = env.GEMINI_API_KEY?.trim();
  const hunter = env.HUNTER_API_KEY?.trim();
  return {
    discovery: [
      ...(youtube ? [new YouTubeProvider(youtube)] : []),
      ...(tavily ? [new TavilyProvider(tavily)] : []),
    ],
    gemini: gemini ? new GeminiProvider(gemini) : undefined,
    hunter: hunter ? new HunterProvider(hunter) : undefined,
  };
}
