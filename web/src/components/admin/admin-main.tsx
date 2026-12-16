"use client";

import { usePathname } from "next/navigation";

/** 表單編輯頁的工具列要貼齊內容區左右邊緣，這些頁面不套用置中的最大寬度容器 */
const FULL_BLEED_PATHS = [/^\/admin\/forms\/new\/?$/, /^\/admin\/forms\/[^/]+\/edit\/?$/];

export function AdminMain({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const fullBleed = FULL_BLEED_PATHS.some((re) => re.test(pathname));

  return (
    <main className="ml-60 min-w-0 flex-1 relative">
      {fullBleed ? children : <div className="mx-auto max-w-[1200px] px-8 py-8">{children}</div>}
    </main>
  );
}
