import { redirect } from "next/navigation";
import Sidebar from "@/components/Sidebar";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return (
    <div className="h-full flex flex-col md:flex-row">
      <Sidebar user={user} />
      <main className="flex-1 min-w-0 min-h-0 overflow-hidden">{children}</main>
    </div>
  );
}
