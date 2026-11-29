import type { Metadata } from "next";
import { buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "登入",
  description: "使用成大 @gs.ncku.edu.tw 信箱登入成大社聯會平台。",
  path: "/login",
  ogSubtitle: "會員登入",
  noIndex: true,
});

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
