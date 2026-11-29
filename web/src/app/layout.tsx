import type { Metadata } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { AuthProvider } from "@/lib/auth-context";
import { ProfileCompletionGate } from "@/components/layout/profile-completion-gate";
import { Toaster } from "@/components/ui/toaster";
import {
  buildPageMetadata,
  getSiteUrl,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_SHORT_NAME,
} from "@/lib/seo";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const homeMetadata = buildPageMetadata({
  title: SITE_NAME,
  description: SITE_DESCRIPTION,
  path: "/",
  ogSubtitle: "NCKU CA 官方平台",
});

const HOME_TITLE = "成功大學社團聯合會 NCA";

export const metadata: Metadata = {
  ...homeMetadata,
  // canonical 由各頁面自行設定；放在 root 會讓沒有設定的頁面全部指向首頁
  alternates: undefined,
  openGraph: { ...homeMetadata.openGraph, title: HOME_TITLE },
  twitter: { ...homeMetadata.twitter, title: HOME_TITLE },
  metadataBase: getSiteUrl(),
  applicationName: SITE_NAME,
  title: {
    default: HOME_TITLE,
    template: `%s | ${SITE_SHORT_NAME}`,
  },
  verification: {
    google: "cd1s498aORyKCK9CyY0iIXUlHAu2eg0GgdHfAi-mNIE",
  },
  formatDetection: {
    telephone: false,
    email: false,
    address: false,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-TW"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col font-sans" suppressHydrationWarning>
        <AuthProvider>
          <ProfileCompletionGate>{children}</ProfileCompletionGate>
        </AuthProvider>
        <Toaster />
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
