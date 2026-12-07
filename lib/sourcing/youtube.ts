import type { SourcingCandidate, SourcingEvidence, SourcingPlatform } from './types';
import { ProviderError, readProviderJson, type DiscoveryProvider, type DiscoveryRequest } from './providers';

const countryCodes: Record<string, string> = {
  'united states': 'US', usa: 'US', us: 'US', mexico: 'MX', méxico: 'MX',
  colombia: 'CO', argentina: 'AR', chile: 'CL', peru: 'PE', perú: 'PE',
  brazil: 'BR', brasil: 'BR', canada: 'CA', 'united kingdom': 'GB',
};
const languageCodes: Record<string, string> = {
  english: 'en', spanish: 'es', español: 'es', portuguese: 'pt', português: 'pt',
  hindi: 'hi', french: 'fr', german: 'de', arabic: 'ar', indonesian: 'id',
};

function localeCode(value: string | undefined, codes: Record<string, string>): string | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  return codes[normalized] ?? (/^[a-z]{2}$/.test(normalized) ? normalized : undefined);
}

function seconds(value: string | undefined): number {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value ?? '');
  return match ? Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0) : 0;
}

function publicBusinessEmail(description: string | undefined): string | undefined {
  if (!description) return undefined;
  const match = /(?:business\s*(?:inquir(?:y|ies)|contact|email)?|collab(?:oration)?s?|sponsor(?:ship)?s?|partnerships?|contact)\s*[:\-–]?\s*(?:email\s*[:\-–]?\s*)?([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i.exec(description);
  return match?.[1].toLowerCase();
}

function publicEvidenceText(value: string): string {
  return value.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[business email withheld]');
}

function businessWebsite(description: string | undefined): string | undefined {
  if (!description) return undefined;
  const match = /(?:official\s+website|business\s+website|website)\s*[:\-–]\s*(https:\/\/[^\s)<>]+)/i.exec(description);
  if (!match) return undefined;
  try {
    const url = new URL(match[1]);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (['youtube.com', 'instagram.com', 'tiktok.com', 'linktr.ee', 'bit.ly', 'x.com', 'twitter.com', 'facebook.com'].some(shared => host === shared || host.endsWith(`.${shared}`))) return undefined;
    return url.toString();
  } catch { return undefined; }
}

interface RecentVideo {
  id: string;
  contentDetails?: { duration?: string };
  statistics?: { viewCount?: string };
  snippet?: { title?: string; description?: string; publishedAt?: string; defaultAudioLanguage?: string };
}

export class YouTubeProvider implements DiscoveryProvider {
  readonly name = 'youtube';
  constructor(private readonly apiKey: string, private readonly fetcher: typeof fetch = fetch, private readonly timeoutMs = 15_000) {}
  supports(platform: SourcingPlatform): boolean { return platform === 'youtube'; }

  private async recentMetrics(playlistId: string | undefined): Promise<{ typicalViews?: number; languages?: string[]; evidence: SourcingEvidence[] }> {
    if (!playlistId) return { evidence: [] };
    try {
      const playlistUrl = new URL('https://www.googleapis.com/youtube/v3/playlistItems');
      playlistUrl.search = new URLSearchParams({ key: this.apiKey, part: 'contentDetails', playlistId, maxResults: '25' }).toString();
      const playlist = await readProviderJson<{ items?: Array<{ contentDetails?: { videoId?: string } }> }>(
        await this.fetcher(playlistUrl, { signal: AbortSignal.timeout(this.timeoutMs) }), this.name,
      );
      const ids = (playlist.items ?? []).map(item => item.contentDetails?.videoId).filter((id): id is string => Boolean(id));
      if (!ids.length) return { evidence: [] };
      const videosUrl = new URL('https://www.googleapis.com/youtube/v3/videos');
      videosUrl.search = new URLSearchParams({ key: this.apiKey, part: 'statistics,contentDetails,snippet', id: ids.join(',') }).toString();
      const videos = await readProviderJson<{ items?: RecentVideo[] }>(
        await this.fetcher(videosUrl, { signal: AbortSignal.timeout(this.timeoutMs) }), this.name,
      );
      const byId = new Map((videos.items ?? []).map(video => [video.id, video]));
      const comparable = ids.flatMap(id => {
        const video = byId.get(id);
        const duration = seconds(video?.contentDetails?.duration);
        const views = Number(video?.statistics?.viewCount);
        return duration >= 240 && duration <= 1200 && Number.isFinite(views) && views >= 0 && video
          ? [{ id, video, views }] : [];
      }).slice(0, 10);
      const evidence = comparable.filter(item => item.video.snippet?.title).slice(0, 3).map(({ id, video }) => ({
        provider: this.name, sourceUrl: `https://youtube.com/watch?v=${id}`,
        title: video.snippet?.title ? publicEvidenceText(video.snippet.title) : undefined,
        excerpt: publicEvidenceText([video.snippet?.publishedAt ? `Published ${video.snippet.publishedAt.slice(0, 10)}` : null,
          video.snippet?.defaultAudioLanguage ? `Spoken language: ${video.snippet.defaultAudioLanguage}` : null,
          video.snippet?.description].filter(Boolean).join('. ').slice(0, 500)),
        observedAt: new Date().toISOString(),
      }));
      const spoken = comparable.map(item => item.video.snippet?.defaultAudioLanguage?.toLowerCase().split('-')[0])
        .filter((value): value is string => Boolean(value));
      const counts = new Map<string, number>();
      for (const code of spoken) counts.set(code, (counts.get(code) ?? 0) + 1);
      const dominant = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      const languages = spoken.length >= 3 && dominant && dominant[1] / spoken.length >= 0.6 ? [dominant[0]] : undefined;
      const views = comparable.map(item => item.views).sort((a, b) => a - b);
      if (views.length < 3) return { evidence, languages };
      const mid = Math.floor(views.length / 2);
      const typicalViews = Math.round(views.length % 2 ? views[mid] : (views[mid - 1] + views[mid]) / 2);
      return { typicalViews, languages, evidence };
    } catch (error) {
      if (error instanceof ProviderError && ['quota', 'authentication'].includes(error.category)) throw error;
      return { evidence: [] };
    }
  }

  async discover(request: DiscoveryRequest): Promise<SourcingCandidate[]> {
    if (request.platform !== 'youtube') return [];
    const country = localeCode(request.country, countryCodes);
    const language = localeCode(request.language, languageCodes);
    const searchUrl = new URL('https://www.googleapis.com/youtube/v3/search');
    searchUrl.search = new URLSearchParams({
      key: this.apiKey, part: 'snippet', type: 'video', videoDuration: 'medium', order: 'viewCount',
      publishedAfter: new Date(Date.now() - 180 * 86400_000).toISOString(), q: request.query,
      ...(country ? { regionCode: country.toUpperCase() } : {}),
      ...(language ? { relevanceLanguage: language } : {}),
      maxResults: String(Math.min(50, Math.max(request.limit * 3, 15))),
    }).toString();
    const search = await readProviderJson<{
      items?: Array<{ id?: { videoId?: string }; snippet?: { channelId?: string; channelTitle?: string; title?: string; description?: string } }>;
    }>(await this.fetcher(searchUrl, { signal: AbortSignal.timeout(this.timeoutMs) }), this.name);
    const firstVideo = new Map<string, NonNullable<typeof search.items>[number]>();
    for (const item of search.items ?? []) {
      const id = item.snippet?.channelId;
      if (id && item.id?.videoId && !firstVideo.has(id)) firstVideo.set(id, item);
    }
    // Bound the extra playlist/video calls, but check beyond the first few search hits.
    const ids = [...firstVideo.keys()].slice(0, Math.min(20, Math.max(request.limit * 2, 15)));
    if (!ids.length) return [];
    const channelsUrl = new URL('https://www.googleapis.com/youtube/v3/channels');
    channelsUrl.search = new URLSearchParams({ key: this.apiKey, part: 'statistics,snippet,contentDetails', id: ids.join(',') }).toString();
    const channels = await readProviderJson<{ items?: Array<{
      id: string; snippet?: { title?: string; description?: string; country?: string };
      contentDetails?: { relatedPlaylists?: { uploads?: string } }; statistics?: { subscriberCount?: string };
    }> }>(await this.fetcher(channelsUrl, { signal: AbortSignal.timeout(this.timeoutMs) }), this.name);
    const results: SourcingCandidate[] = [];
    for (let start = 0; start < (channels.items ?? []).length; start += 5) {
      const batch = (channels.items ?? []).slice(start, start + 5);
      const mapped = await Promise.all(batch.map(async channel => {
        const video = firstVideo.get(channel.id);
        const recent = await this.recentMetrics(channel.contentDetails?.relatedPlaylists?.uploads);
        const description = channel.snippet?.description;
        const email = publicBusinessEmail(description);
        const profileUrl = `https://youtube.com/channel/${channel.id}`;
        return {
          platform: 'youtube' as const, platformProfileId: channel.id, profileUrl,
          displayName: publicEvidenceText(channel.snippet?.title ?? video?.snippet?.channelTitle ?? ''),
          country: channel.snippet?.country, languages: recent.languages,
          followers: channel.statistics?.subscriberCount ? Number(channel.statistics.subscriberCount) : undefined,
          typicalViews: recent.typicalViews,
          publicBusinessEmail: email, contactSourceUrl: email ? profileUrl : undefined,
          businessWebsiteUrl: businessWebsite(description),
          evidence: [{ provider: this.name, sourceUrl: `https://youtube.com/watch?v=${video?.id?.videoId}`,
            title: video?.snippet?.title ? publicEvidenceText(video.snippet.title) : undefined,
            excerpt: publicEvidenceText([description, video?.snippet?.description].filter(Boolean).join(' ').slice(0, 1200)),
            observedAt: new Date().toISOString() }, ...recent.evidence],
        } satisfies SourcingCandidate;
      }));
      results.push(...mapped);
    }
    return results.sort((a, b) => (b.typicalViews ?? -1) - (a.typicalViews ?? -1)).slice(0, Math.max(1, request.limit));
  }
}
