import { Inngest } from "inngest";
import { runProgramSearch, sendProgramInvite } from "./worker";

export const creatorInngest = new Inngest({ id: "inbff-creator-automation" });

export const creatorSearchFunction = creatorInngest.createFunction(
  { id: "search-program-creators", retries: 3, concurrency: { limit: 1, key: "event.data.programId" }, triggers: { event: "inbff/creator-search.requested" } },
  async ({ event, step }) => step.run("search-creators", () => runProgramSearch(event.data.jobId as string)),
);

export const creatorInvitationFunction = creatorInngest.createFunction(
  { id: "invite-program-creator", retries: 3, concurrency: { limit: 2, key: "event.data.programId" }, triggers: { event: "inbff/creator-invite.requested" } },
  async ({ event, step }) => step.run("send-invitation", () => sendProgramInvite(event.data.inviteId as string)),
);

export const creatorFunctions = [creatorSearchFunction, creatorInvitationFunction];
