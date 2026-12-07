import { STAFF, type StaffId } from "@/lib/staff";

export default function StaffAvatar({ staf, size = "md" }: { staf: StaffId; size?: "sm" | "md" | "lg" }) {
  const s = STAFF[staf];
  const cls = size === "sm" ? "w-7 h-7 text-[11px]" : size === "lg" ? "w-14 h-14 text-lg" : "w-10 h-10 text-sm";
  return (
    <div className={`${cls} ${s.warna} shrink-0 rounded-full text-white font-bold flex items-center justify-center`}>
      {s.kod}
    </div>
  );
}
