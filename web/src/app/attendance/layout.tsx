import type { Metadata } from "next";
import { buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "社團點名",
  description: "成大社聯會活動線上點名，社團代表登入後即可完成簽到。",
  path: "/attendance",
  ogSubtitle: "社團點名",
});

export default function AttendanceLayout({ children }: { children: React.ReactNode }) {
  return children;
}
