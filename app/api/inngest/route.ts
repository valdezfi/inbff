import { serve } from "inngest/next";
import { creatorInngest, creatorFunctions } from "@/lib/sourcing/inngest";

export const { GET, POST, PUT } = serve({ client: creatorInngest, functions: creatorFunctions });
