import { nanoid } from "nanoid";
import { db } from "@/lib/db";
import { SourcingRepository } from "./repository";
import { createSourcingProviders, type DiscoveryProvider } from "./providers";
import { sendProgramInvite } from "./invite";
import type { SourcingBrief, SourcingCandidate } from "./types";

const MAX_PROVIDER_CALLS = 80;

function languageCode(value: string): string {
  const normalized = value.trim().toLowerCase().split("-")[0];
  return ({ english: "en", spanish: "es", portuguese: "pt", hindi: "hi", french: "fr", german: "de" } as Record<string, string>)[normalized] || normalized;
}

function eligible(candidate: SourcingCandidate, brief: SourcingBrief): boolean {
  if (!brief.platforms.includes(candidate.platform)) return false;
  if (candidate.platform === "youtube" && (candidate.typicalViews == null || candidate.typicalViews < 5_000)) return false;
  if (brief.requireLanguageMatch && candidate.languages?.length && !candidate.languages.some((language) => brief.languages.some((target) => languageCode(language) === languageCode(target)))) return false;
  if (brief.requireCountryMatch && (!candidate.country || !brief.countries.some((country) => country.trim().toLowerCase() === candidate.country?.trim().toLowerCase()))) return false;
  try {
    const url = new URL(candidate.profileUrl);
    return url.protocol === "https:";
  } catch { return false; }
}

function identity(candidate: SourcingCandidate): string {
  return `${candidate.platform}:${candidate.platformProfileId || candidate.profileUrl.toLowerCase().replace(/\/$/, "")}`;
}

function score(input: { content: number; language: number; country: number; creatorType: number; views?: number }): number {
  const quality = input.views == null ? 50 : Math.max(0, Math.min(100, Math.round(25 * (Math.log10(input.views + 1) - 2))));
  return Math.round((input.content * .4 + input.language * .2 + input.country * .1 + input.creatorType * .15 + quality * .15) * 100) / 100;
}

export async function runProgramSearch(jobId: string): Promise<{ status: string; qualifiedCount: number; warnings: string[] }> {
  const repository = new SourcingRepository();
  const job = await repository.getJob(jobId);
  if (!job) throw new Error("Creator search job not found");
  if (["completed", "partial", "failed", "cancelled"].includes(job.status)) return { status: job.status, qualifiedCount: job.qualifiedCount, warnings: job.warnings };
  const program = await db.findProgramById(job.programId);
  if (!program || program.userId !== job.userId || program.status === "deleted") {
    await repository.updateJob(jobId, { status: "failed", warnings: ["The affiliate program is unavailable."] });
    return { status: "failed", qualifiedCount: 0, warnings: ["The affiliate program is unavailable."] };
  }

  const providers = createSourcingProviders();
  if (!providers.gemini || !providers.discovery.length) {
    await repository.updateJob(jobId, { status: "failed", warnings: ["Creator search providers are not configured."] });
    return { status: "failed", qualifiedCount: 0, warnings: ["Creator search providers are not configured."] };
  }
  const brief = job.brief;
  const warnings: string[] = [];
  const candidates = new Map<string, SourcingCandidate>();
  const target = Math.min(45, Math.max(brief.requestedCount * 3, 10));
  let calls = 0;
  const consume = () => {
    if (calls >= MAX_PROVIDER_CALLS) {
      if (!warnings.includes("Provider call budget exhausted")) warnings.push("Provider call budget exhausted");
      return false;
    }
    calls += 1;
    return true;
  };
  const add = (candidate: SourcingCandidate) => {
    if (eligible(candidate, brief)) candidates.set(identity(candidate), candidate);
  };

  await repository.updateJob(jobId, { status: "running", stage: "cache", warnings: [] });
  try {
    for (const candidate of await repository.getCachedCandidates(brief, target)) add(candidate);
    if (candidates.size < target && consume()) {
      await repository.updateJob(jobId, { stage: "discovery" });
      const queries = (await providers.gemini.planQueries(brief)).filter((query) => brief.platforms.includes(query.platform)).slice(0, 12);
      const hasYouTubeApi = providers.discovery.some((provider) => provider.name === "youtube");
      for (const query of queries) {
        if (candidates.size >= target) break;
        const discoveryProviders = providers.discovery.filter((provider: DiscoveryProvider) => provider.supports(query.platform) && !(hasYouTubeApi && query.platform === "youtube" && provider.name !== "youtube"));
        for (const provider of discoveryProviders) {
          if (!consume()) break;
          try {
            const request = { ...query, limit: Math.max(5, Math.min(20, target - candidates.size)), country: query.country || (brief.countries.length === 1 ? brief.countries[0] : undefined), language: query.language || (brief.languages.length === 1 ? brief.languages[0] : undefined) };
            const found = await provider.discover(request);
            const samePlatformQueries = queries.filter((item) => item.platform === query.platform).length;
            const perQueryLimit = Math.ceil(target / Math.min(4, Math.max(1, samePlatformQueries)));
            for (const candidate of found.slice(0, perQueryLimit)) add(candidate);
          } catch { warnings.push(`${provider.name} discovery was unavailable`); }
        }
      }
    }

    await repository.updateJob(jobId, { stage: "qualifying" });
    let qualifiedCount = 0;
    const ranked = [...candidates.values()].sort((left, right) => (right.typicalViews ?? -1) - (left.typicalViews ?? -1));
    for (const candidate of ranked) {
      if (qualifiedCount >= brief.requestedCount || !consume()) break;
      try {
        const qualification = await providers.gemini.qualify({ brief, candidate });
        if (qualification.contentRelevance < 70 || qualification.platformCreatorTypeFit < 50) continue;
        if (brief.requireLanguageMatch && qualification.audienceLanguageRelevance < 50) continue;
        if (!candidate.publicBusinessEmail && providers.hunter && consume()) {
          try {
            const contact = await providers.hunter.findPublicBusinessContact(candidate);
            if (contact) { candidate.publicBusinessEmail = contact.email; candidate.contactSourceUrl = contact.sourceUrl; }
          } catch { warnings.push("Business contact lookup was unavailable"); }
        }
        const profile = await repository.upsertProfile(candidate);
        await repository.saveMatch({
          id: nanoid(), jobId, programId: job.programId, profileId: profile.id,
          score: score({ content: qualification.contentRelevance, language: qualification.audienceLanguageRelevance, country: qualification.countryFit, creatorType: qualification.platformCreatorTypeFit, views: candidate.typicalViews }),
          explanation: qualification.explanation,
          evidence: candidate.evidence,
        });
        qualifiedCount += 1;
        await repository.updateJob(jobId, { qualifiedCount });
      } catch { warnings.push("A creator could not be qualified"); }
    }
    if (qualifiedCount < brief.requestedCount) warnings.push(`Found ${qualifiedCount} of ${brief.requestedCount} requested qualified creators`);
    const status = qualifiedCount === 0 ? "failed" : warnings.length ? "partial" : "completed";
    await repository.updateJob(jobId, { status, stage: "complete", qualifiedCount, warnings });
    return { status, qualifiedCount, warnings };
  } catch {
    warnings.push("Creator search stopped before it could finish");
    await repository.updateJob(jobId, { status: "failed", stage: "complete", warnings });
    return { status: "failed", qualifiedCount: 0, warnings };
  }
}

export { sendProgramInvite };
