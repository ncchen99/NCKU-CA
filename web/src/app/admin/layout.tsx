import { AdminMain } from "@/components/admin/admin-main";
import { AdminSidebar } from "@/components/admin/sidebar";
import { verifyAdmin } from "@/lib/admin-auth";
import { redirect } from "next/navigation";

export const metadata = {
  title: {
    default: "Admin",
    template: "%s | Admin – 成大社聯會",
  },
  robots: { index: false, follow: false },
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const admin = await verifyAdmin();
  if (!admin) redirect("/");

  return (
    <div className="flex min-h-screen bg-neutral-50">
      <AdminSidebar />
      <AdminMain>{children}</AdminMain>
    </div>
  );
}
