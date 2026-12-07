import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import SourcingClient from "./SourcingClient";

export default async function ProgramSourcingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!session) redirect("/login");
  const program = await db.findProgramById(id);
  if (!program || program.userId !== session.userId) notFound();

  return <SourcingClient program={{ id: program.id, name: program.name, category: program.category, status: program.status }} />;
}
