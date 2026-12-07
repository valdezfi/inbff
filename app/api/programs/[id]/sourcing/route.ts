import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { nanoid } from "nanoid";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { SourcingRepository } from "@/lib/sourcing/repository";
import { creatorInngest } from "@/lib/sourcing/inngest";

const briefSchema = z.object({
  objective: z.string().trim().min(10).max(2000),
  countries: z.array(z.string().trim().min(2).max(80)).min(1).max(12),
  languages: z.array(z.string().trim().min(2).max(35)).min(1).max(6),
  niches: z.array(z.string().trim().min(2).max(80)).min(1).max(12),
  platforms: z.array(z.enum(["youtube", "instagram", "tiktok"])).min(1).max(3),
  requestedCount: z.number().int().min(1).max(25),
  requireCountryMatch: z.boolean().default(false),
  requireLanguageMatch: z.boolean().default(true),
});

type Context = { params: Promise<{ id: string }> };

async function owner(id: string) {
  const session = await getSession();
  if (!session) return null;
  const program = await db.findProgramById(id);
  if (!program || program.userId !== session.userId || program.status === "deleted") return null;
  return { program, userId: session.userId };
}

function readiness(platforms: Array<"youtube" | "instagram" | "tiktok"> = []) {
  const missing: string[] = [];
  if (process.env.NODE_ENV === "production" && !process.env.MYSQL_URL) missing.push("MYSQL_URL");
  if (!process.env.GEMINI_API_KEY) missing.push("GEMINI_API_KEY");
  if (!process.env.INNGEST_EVENT_KEY || !process.env.INNGEST_SIGNING_KEY) missing.push("INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY");
  if (platforms.includes("youtube") && !process.env.YOUTUBE_API_KEY) missing.push("YOUTUBE_API_KEY");
  if (platforms.some((platform) => platform !== "youtube") && !process.env.TAVILY_API_KEY) missing.push("TAVILY_API_KEY");
  return { ready: missing.length === 0, missing };
}

export async function GET(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  const actor = await owner(id);
  if (!actor) return NextResponse.json({ error: "Program not found." }, { status: 404 });
  const repository = new SourcingRepository();
  const [jobs, matches] = await Promise.all([
    repository.listJobs(id, actor.userId),
    repository.listMatches(id, actor.userId),
  ]);
  return NextResponse.json({ jobs, matches, readiness: readiness() });
}

export async function POST(request: NextRequest, { params }: Context) {
  const { id } = await params;
  const actor = await owner(id);
  if (!actor) return NextResponse.json({ error: "Program not found." }, { status: 404 });
  const input = briefSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: input.error.issues[0]?.message || "Invalid search brief." }, { status: 400 });
  const service = readiness(input.data.platforms);
  if (!service.ready) return NextResponse.json({ error: `Creator search needs ${service.missing.join(", ")}.` }, { status: 503 });
  const repository = new SourcingRepository();
  const existing = await repository.listJobs(id, actor.userId);
  const idempotencyKey = request.headers.get("Idempotency-Key")?.slice(0, 128) || undefined;
  const replay = idempotencyKey && existing.find((job) => job.idempotencyKey === idempotencyKey);
  if (replay) return NextResponse.json({ job: replay }, { status: 200 });
  if (existing.some((job) => job.status === "queued" || job.status === "running")) {
    return NextResponse.json({ error: "A creator search is already running for this program." }, { status: 409 });
  }
  const jobId = nanoid();
  const job = await repository.createJob({
    id: jobId,
    programId: id,
    userId: actor.userId,
    idempotencyKey,
    brief: {
      ...input.data,
      programName: actor.program.name,
      programDescription: actor.program.description || "",
      programCategory: actor.program.category,
      shopDomain: (await db.findStoresByUserId(actor.userId)).find((store) => store.id === actor.program.storeId)?.shopDomain || "",
      commissionRate: actor.program.commissionRate,
    },
  });
  if (!job) return NextResponse.json({ error: "Program not found." }, { status: 404 });
  if (job.status !== "queued") return NextResponse.json({ job }, { status: 200 });
  try {
    await creatorInngest.send({ name: "inbff/creator-search.requested", data: { jobId: job.id, programId: id } });
  } catch {
    await repository.updateJob(job.id, { status: "failed", warnings: ["The background search could not start. Retry the search."] });
    return NextResponse.json({ error: "The background search could not start." }, { status: 502 });
  }
  return NextResponse.json({ job }, { status: 202 });
}
