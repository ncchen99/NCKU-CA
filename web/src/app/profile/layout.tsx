import type { Metadata } from "next";
import { buildPageMetadata } from "@/lib/seo";

export const metadata: Metadata = buildPageMetadata({
  title: "個人資料",
  description: "管理你在成大社聯會平台的個人資料、表單與點名紀錄。",
  path: "/profile",
  ogSubtitle: "個人資料",
  noIndex: true,
});

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  return children;
}
