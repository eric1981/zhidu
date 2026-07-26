import type { Metadata } from "next";
import "./globals.css";
import BackButtonHandler from "@/components/BackButtonHandler";
import EdgeSwipeHandler from "@/components/EdgeSwipeHandler";
import SchedulerBootstrap from "@/components/SchedulerBootstrap";
import AppLifecycleWatcher from "@/components/AppLifecycleWatcher";

export const metadata: Metadata = {
  title: "纸读 - arxiv 的人话翻译",
  description: "把硬核论文讲给普通人听 - 灵感与商业洞察",
};

// 内联 polyfill: ES2024 Promise.withResolvers
// pdfjs-dist v6 依赖此 API, 旧 Android WebView 不支持
const POLYFILL_SCRIPT = `
if (typeof Promise.withResolvers !== 'function') {
  Promise.withResolvers = function () {
    let resolve, reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <head>
        <script dangerouslySetInnerHTML={{ __html: POLYFILL_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-paper text-ink">
        <BackButtonHandler />
        <EdgeSwipeHandler />
        <SchedulerBootstrap />
        <AppLifecycleWatcher />
        {children}
      </body>
    </html>
  );
}
