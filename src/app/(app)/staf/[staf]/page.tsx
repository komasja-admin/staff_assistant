import { notFound } from "next/navigation";
import Chat from "@/components/Chat";
import { isStaffId } from "@/lib/staff";

export default async function StafPage(props: {
  params: Promise<{ staf: string }>;
  searchParams: Promise<{ p?: string }>;
}) {
  const { staf } = await props.params;
  const { p } = await props.searchParams;
  if (!isStaffId(staf)) notFound();
  return <Chat key={staf} staf={staf} initialId={p ?? null} />;
}
