import type { Metadata } from "next";
import { PublicLayout } from "@/components/layout/public-layout";
import { HeroSection } from "@/components/home/hero-section";
import { OrgBriefSection } from "@/components/home/org-brief-section";
import { NewsPreviewSection } from "@/components/home/news-preview-section";
import { ActivityPreviewSection } from "@/components/home/activity-preview-section";
import { FormPreviewSection } from "@/components/home/form-preview-section";
import { CanvasGrid } from "@/components/ui/canvas-grid";
import { getOpenForms } from "@/lib/firestore/forms";
import type { Form } from "@/types";
import { SITE_DESCRIPTION, SITE_NAME, toAbsoluteUrl } from "@/lib/seo";

const organizationJsonLd = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "Organization",
  name: SITE_NAME,
  alternateName: ["成大社聯會", "NCKU CA", "NCA"],
  url: toAbsoluteUrl("/"),
  logo: toAbsoluteUrl("/icon.png"),
  description: SITE_DESCRIPTION,
  parentOrganization: {
    "@type": "CollegeOrUniversity",
    name: "國立成功大學",
    url: "https://www.ncku.edu.tw",
  },
}).replace(/</g, "\\u003c");

export const revalidate = 31_536_000;

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default async function Home() {
  let hasForms = false;
  let forms: Form[] = [];
  try {
    forms = await getOpenForms();
    hasForms = forms.length > 0;
  } catch (error) {
    console.error("Home: Failed to fetch forms", error);
  }

  return (
    <PublicLayout>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: organizationJsonLd }}
      />
      <HeroSection />
      <CanvasGrid
        topFadeClassName="bg-gradient-to-b from-white to-transparent"
        bottomFadeClassName="bg-gradient-to-t from-neutral-50 to-transparent"
      />
      <OrgBriefSection />
      <CanvasGrid
        topFadeClassName="bg-gradient-to-b from-neutral-50 to-transparent"
        bottomFadeClassName="bg-gradient-to-t from-white to-transparent"
      />
      <NewsPreviewSection />

      {hasForms ? (
        <>
          <CanvasGrid
            topFadeClassName="bg-gradient-to-b from-white to-transparent"
            bottomFadeClassName="bg-gradient-to-t from-neutral-50 to-transparent"
          />
          <FormPreviewSection preFetchedForms={forms} />
          <CanvasGrid
            topFadeClassName="bg-gradient-to-b from-neutral-50 to-transparent"
            bottomFadeClassName="bg-gradient-to-t from-neutral-50 to-transparent"
          />
        </>
      ) : (
        <CanvasGrid
          topFadeClassName="bg-gradient-to-b from-white to-transparent"
          bottomFadeClassName="bg-gradient-to-t from-neutral-50 to-transparent"
        />
      )}

      <ActivityPreviewSection />
      <CanvasGrid
        topFadeClassName="bg-gradient-to-b from-neutral-50 to-transparent"
        bottomFadeClassName="bg-gradient-to-t from-white to-transparent"
      />
    </PublicLayout>
  );
}
