import type { Metadata } from "next";
import { APP_NAME, ORG_SHORT } from "@/lib/brand";
import "./globals.css";

export const metadata: Metadata = {
  title: `${APP_NAME} | ${ORG_SHORT}`,
  description: "Staf AI untuk kerja HR, Admin dan IT",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ms">
      <body className="antialiased">{children}</body>
    </html>
  );
}
