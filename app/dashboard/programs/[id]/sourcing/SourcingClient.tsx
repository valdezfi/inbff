"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink, Mail, Radar, RefreshCw, Sparkles } from "lucide-react";

type Platform = "youtube" | "instagram" | "tiktok";
type Evidence = { sourceUrl: string; title?: string; excerpt?: string };
type Match = {
  id: string;
  platform: Platform;
  profileUrl: string;
  displayName: string;
  followers?: number | null;
  typicalViews?: number | null;
  score: number;
  explanation: string;
  evidence: Evidence[];
  contactAvailable: boolean;
  inviteStatus?: "queued" | "sending" | "sent" | "failed" | null;
};
type Job = {
  id: string;
  status: "queued" | "running" | "completed" | "partial" | "failed";
  requestedCount: number;
  qualifiedCount: number;
  warnings: string[];
  createdAt: string;
};
type View = { jobs: Job[]; matches: Match[]; readiness?: { ready: boolean; missing: string[] } };

const inputClass = "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100";
const cardClass = "rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm";

function list(value: string): string[] {
  return [...new Set(value.split(",").map((part) => part.trim()).filter(Boolean))];
}

function compact(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(Number(value))) return "Unavailable";
  return Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(Number(value));
}

async function jsonResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(body.error || "The request could not be completed.");
  return body;
}

export default function SourcingClient({ program }: { program: { id: string; name: string; category: string; status: string } }) {
  const [objective, setObjective] = useState(`Find independent creators who regularly explain ${program.category.toLowerCase()} products and would be a credible fit for this affiliate program.`);
  const [countries, setCountries] = useState("");
  const [languages, setLanguages] = useState("English");
  const [niches, setNiches] = useState(program.category);
  const [requestedCount, setRequestedCount] = useState(10);
  const [platforms, setPlatforms] = useState<Platform[]>(["youtube"]);
  const [view, setView] = useState<View>({ jobs: [], matches: [] });
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [inviting, setInviting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const endpoint = `/api/programs/${encodeURIComponent(program.id)}/sourcing`;

  const load = useCallback(async () => {
    try {
      const data = await jsonResponse<View>(await fetch(endpoint, { cache: "no-store" }));
      setView(data);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load creator search.");
    } finally {
      setLoading(false);
    }
  }, [endpoint]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  useEffect(() => {
    if (!view.jobs.some((job) => job.status === "queued" || job.status === "running") && !view.matches.some((match) => match.inviteStatus === "queued" || match.inviteStatus === "sending")) return;
    const timer = window.setInterval(() => { void load(); }, 5000);
    return () => window.clearInterval(timer);
  }, [load, view.jobs, view.matches]);

  function togglePlatform(platform: Platform) {
    setPlatforms((current) => current.includes(platform) ? current.filter((item) => item !== platform) : [...current, platform]);
  }

  async function startSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setNotice(""); setStarting(true);
    try {
      await jsonResponse(await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ objective: objective.trim(), countries: list(countries), languages: list(languages), niches: list(niches), platforms, requestedCount, requireCountryMatch: false, requireLanguageMatch: true }),
      }));
      setNotice("Search started. Results will appear here as the job completes.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to start search.");
    } finally { setStarting(false); }
  }

  async function invite(matchId: string) {
    setInviting(matchId); setError(""); setNotice("");
    try {
      await jsonResponse(await fetch(`${endpoint}/matches/${encodeURIComponent(matchId)}/invite`, {
        method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() },
      }));
      setNotice("Invitation queued. Its delivery status will update here.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to invite this creator.");
    } finally { setInviting(null); }
  }

  const latest = view.jobs[0];
  return <div className="space-y-6 pb-10">
    <div>
      <Link href={`/dashboard/programs/${program.id}`} className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800"><ArrowLeft className="h-3.5 w-3.5" /> Back to program</Link>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-widest text-indigo-600">Creator automation</p><h1 className="mt-1 text-2xl font-bold text-slate-900">Find creators for {program.name}</h1><p className="mt-1 text-sm text-slate-500">Discover, review, and invite creators to your affiliate program.</p></div>
        <span className="rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700">{program.category}</span>
      </div>
    </div>

    <form onSubmit={startSearch} className={cardClass + " space-y-4"}>
      <div className="flex items-center gap-2"><Radar className="h-5 w-5 text-indigo-600" /><h2 className="font-semibold text-slate-900">Search brief</h2></div>
      <label className="block text-xs font-semibold text-slate-600">Objective<textarea className={inputClass + " mt-1 min-h-24"} value={objective} onChange={(event) => setObjective(event.target.value)} minLength={10} maxLength={2000} required /></label>
      <div className="grid gap-4 md:grid-cols-3">
        <label className="block text-xs font-semibold text-slate-600">Target audience countries<input className={inputClass + " mt-1"} value={countries} onChange={(event) => setCountries(event.target.value)} placeholder="United States, Canada" required /></label>
        <label className="block text-xs font-semibold text-slate-600">Languages<input className={inputClass + " mt-1"} value={languages} onChange={(event) => setLanguages(event.target.value)} placeholder="English" required /></label>
        <label className="block text-xs font-semibold text-slate-600">Niches<input className={inputClass + " mt-1"} value={niches} onChange={(event) => setNiches(event.target.value)} placeholder="Fitness, wellness" required /></label>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="mb-2 text-xs font-semibold text-slate-600">Platforms</p><div className="flex flex-wrap gap-3">{(["youtube", "instagram", "tiktok"] as const).map((platform) => <label key={platform} className="flex items-center gap-1.5 text-sm capitalize text-slate-700"><input type="checkbox" checked={platforms.includes(platform)} onChange={() => togglePlatform(platform)} />{platform}</label>)}</div></div>
        <label className="text-xs font-semibold text-slate-600">Creators requested<input type="number" min={1} max={25} className={inputClass + " mt-1 w-28"} value={requestedCount} onChange={(event) => setRequestedCount(Number(event.target.value))} /></label>
        <button type="submit" disabled={starting || platforms.length === 0 || view.jobs.some((job) => job.status === "queued" || job.status === "running")} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"><Sparkles className="h-4 w-4" />{starting ? "Starting…" : "Find creators"}</button>
      </div>
      <p className="text-xs text-slate-500">Countries describe the audience you want to reach. Creator location can differ. Invitations are sent only after you select a creator.</p>
    </form>

    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-700">{notice}</p>}

    {latest && <section className={cardClass} aria-live="polite"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold text-slate-900">Latest search</h2><p className="text-xs text-slate-500">{latest.qualifiedCount} of {latest.requestedCount} qualified creators</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold capitalize text-slate-700">{latest.status}</span></div>{latest.warnings.map((warning) => <p key={warning} className="mt-3 text-xs text-amber-700">{warning}</p>)}</section>}

    <section className="space-y-3"><div className="flex items-center justify-between"><div><h2 className="text-lg font-bold text-slate-900">Creator shortlist</h2><p className="text-xs text-slate-500">Public channel evidence and recent performance</p></div><button type="button" onClick={() => void load()} className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700"><RefreshCw className="h-3.5 w-3.5" /> Refresh</button></div>
      {loading ? <p className={cardClass + " text-sm text-slate-500"}>Loading creators…</p> : view.matches.length === 0 ? <p className={cardClass + " text-sm text-slate-500"}>No qualified creators yet. Start a search to build a shortlist.</p> : view.matches.map((match) => <article key={match.id} className={cardClass}>
        <div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0"><div className="flex items-center gap-2"><span className="rounded-lg bg-indigo-50 px-2 py-1 text-[11px] font-semibold capitalize text-indigo-700">{match.platform}</span><span className="text-xs font-semibold text-emerald-700">{Math.round(match.score)}% fit</span></div><h3 className="mt-2 font-bold text-slate-900">{match.displayName}</h3><a href={match.profileUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex max-w-full items-center gap-1 truncate text-xs text-indigo-700 hover:underline">Open profile <ExternalLink className="h-3 w-3 shrink-0" /></a></div><div className="flex gap-4 text-right text-xs"><div><p className="text-slate-400">Followers</p><p className="font-bold text-slate-800">{compact(match.followers)}</p></div><div><p className="text-slate-400">Typical views</p><p className="font-bold text-slate-800">{compact(match.typicalViews)}</p></div></div></div>
        <p className="mt-3 text-sm text-slate-600">{match.explanation}</p><p className="mt-2 text-xs text-slate-400">Audience geography requires creator-provided analytics to verify.</p>
        {match.evidence.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{match.evidence.slice(0, 3).map((item, index) => <a key={`${item.sourceUrl}-${index}`} href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:border-indigo-300 hover:text-indigo-700">{item.title || `Evidence ${index + 1}`} ↗</a>)}</div>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4"><span className="text-xs text-slate-500">{match.inviteStatus === "sent" ? "Invitation sent" : match.inviteStatus === "queued" || match.inviteStatus === "sending" ? "Invitation pending" : match.inviteStatus === "failed" ? "Invitation failed" : match.contactAvailable ? "Business contact available" : "Business contact unavailable"}</span><button type="button" disabled={program.status !== "active" || !match.contactAvailable || Boolean(match.inviteStatus && match.inviteStatus !== "failed") || inviting === match.id} onClick={() => void invite(match.id)} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"><Mail className="h-3.5 w-3.5" />{inviting === match.id ? "Sending…" : "Invite creator"}</button></div>
      </article>)}
    </section>
  </div>;
}
