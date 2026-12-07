import { describe, expect, it, vi } from 'vitest';
import { GeminiProvider, HunterProvider, TavilyProvider, YouTubeProvider } from './providers';
import type { SourcingBrief, SourcingCandidate } from './types';

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});

const brief: SourcingBrief = {
  objective: 'Find finance educators for an affiliate program', countries: ['Mexico'],
  languages: ['Spanish'], niches: ['finance'], platforms: ['youtube'], requestedCount: 10,
  requireCountryMatch: false, requireLanguageMatch: true, programName: 'Finance partner',
  programDescription: 'Educational investing products', programCategory: 'Finance',
  shopDomain: 'brand.example', commissionRate: 10,
};

describe('InBFF sourcing providers', () => {
  it('measures recent long-form YouTube reach and uses an explicitly public business email', async () => {
    const fetcher = vi.fn(async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/search')) return response({ items: [{ id: { videoId: 'search-video' }, snippet: { channelId: 'UC123', title: 'Cómo invertir' } }] });
      if (url.pathname.endsWith('/channels')) return response({ items: [{
        id: 'UC123', snippet: { title: 'Finanzas Claras', description: 'Business inquiries: partner@finanzasclaras.com', country: 'MX' },
        contentDetails: { relatedPlaylists: { uploads: 'UU123' } }, statistics: { subscriberCount: '50000' },
      }] });
      if (url.pathname.endsWith('/playlistItems')) return response({ items: ['a', 'b', 'c'].map(videoId => ({ contentDetails: { videoId } })) });
      return response({ items: [10000, 20000, 30000].map((views, index) => ({
        id: ['a', 'b', 'c'][index], statistics: { viewCount: String(views) },
        contentDetails: { duration: 'PT10M' }, snippet: { title: 'Cómo invertir en México', defaultAudioLanguage: 'es' },
      })) });
    });
    const provider = new YouTubeProvider('key', fetcher);
    const [creator] = await provider.discover({ query: 'finanzas', platform: 'youtube', country: 'Mexico', language: 'Spanish', limit: 5 });

    expect(creator).toMatchObject({ platformProfileId: 'UC123', displayName: 'Finanzas Claras', followers: 50000, typicalViews: 20000, languages: ['es'], publicBusinessEmail: 'partner@finanzasclaras.com' });
    expect(creator.evidence.some(item => item.sourceUrl === 'https://youtube.com/watch?v=a')).toBe(true);
    expect(JSON.stringify(creator.evidence)).not.toContain('partner@finanzasclaras.com');
    const searchUrl = new URL(String(fetcher.mock.calls[0][0]));
    expect(searchUrl.searchParams.get('regionCode')).toBe('MX');
    expect(searchUrl.searchParams.get('relevanceLanguage')).toBe('es');
  });

  it('accepts only real social profiles from Tavily', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ results: [
      { title: 'Creator', url: 'https://www.instagram.com/creator/', content: 'Finance creator' },
      { title: 'Reel', url: 'https://www.instagram.com/reel/abc/' },
      { title: 'Spoof', url: 'https://instagram.com.evil.example/creator' },
    ] }));
    const creators = await new TavilyProvider('key', fetcher).discover({ query: 'finance creator', platform: 'instagram', limit: 10 });
    expect(creators.map(c => c.profileUrl)).toEqual(['https://www.instagram.com/creator/']);
  });

  it('plans queries and qualifies only from supplied evidence', async () => {
    const client = { completeJson: vi.fn()
      .mockResolvedValueOnce({ queries: [{ query: 'finanzas personales', platform: 'youtube', country: 'Mexico', language: 'Spanish' }] })
      .mockResolvedValueOnce({ contentRelevance: 85, audienceLanguageRelevance: 90, countryFit: 50, platformCreatorTypeFit: 90, confidence: 'high', explanation: 'Relevant finance videos; audience geography unverified', evidenceUrls: ['https://youtube.com/watch?v=a'] }) };
    const gemini = new GeminiProvider('key', client);
    expect(await gemini.planQueries(brief)).toHaveLength(1);
    const candidate: SourcingCandidate = { platform: 'youtube', profileUrl: 'https://youtube.com/channel/UC123', evidence: [{ provider: 'youtube', sourceUrl: 'https://youtube.com/watch?v=a', observedAt: '2026-12-07T00:00:00Z' }] };
    expect(await gemini.qualify({ brief, candidate })).toMatchObject({ contentRelevance: 85, countryFit: 50 });
    expect(client.completeJson.mock.calls[1][0].prompt).toContain('audience geography');
  });

  it('does not invent a Hunter contact without a business site and source', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ data: { emails: [{ value: 'hello@creator.example', sources: [{ uri: 'https://creator.example/contact' }] }] } }));
    const hunter = new HunterProvider('key', fetcher);
    const candidate: SourcingCandidate = { platform: 'youtube', profileUrl: 'https://youtube.com/channel/UC123', evidence: [] };
    expect(await hunter.findPublicBusinessContact(candidate)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await hunter.findPublicBusinessContact({ ...candidate, businessWebsiteUrl: 'https://m.youtube.com/@creator' })).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await hunter.findPublicBusinessContact({ ...candidate, businessWebsiteUrl: 'https://creator.example/about' })).toEqual({
      email: 'hello@creator.example', sourceUrl: 'https://creator.example/contact',
    });
  });

  it('classifies a quota response for a partial search', async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ error: 'quota' }, 429));
    await expect(new YouTubeProvider('key', fetcher).discover({ query: 'finance', platform: 'youtube', limit: 5 }))
      .rejects.toMatchObject({ category: 'quota' });
  });
});
