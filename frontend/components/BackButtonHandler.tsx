"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { App } from "@capacitor/app";

/**
 * 监听 Android 物理返回键.
 * - 详情页 /paper 按返回键 → 回首页
 * - 首页 / 按返回键 → 退出 app (默认行为)
 */
export default function BackButtonHandler() {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    let listener: { remove: () => Promise<void> } | null = null;

    (async () => {
      listener = await App.addListener("backButton", ({ canGoBack }) => {
        if (pathname === "/paper") {
          // 详情页: 回首页
          router.replace("/");
        } else if (canGoBack) {
          // 其他有历史的页面: 浏览器回退
          window.history.back();
        } else {
          // 首页且无历史: 退出 app
          App.exitApp();
        }
      });
    })();

    return () => {
      listener?.remove().catch(() => {});
    };
  }, [pathname, router]);

  return null;
}
