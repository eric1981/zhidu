import type { Metadata, Viewport } from "next";
import "./globals.css";
import BackButtonHandler from "@/components/BackButtonHandler";
import EdgeSwipeHandler from "@/components/EdgeSwipeHandler";
import SchedulerBootstrap from "@/components/SchedulerBootstrap";
import AppLifecycleWatcher from "@/components/AppLifecycleWatcher";
import ThemeProvider from "@/components/ThemeProvider";

export const metadata: Metadata = {
  title: "纸读 - arxiv 的人话翻译",
  description: "把硬核论文讲给普通人听 - 灵感与商业洞察",
};

// viewport-fit=cover: Android 15+ edge-to-edge 下让页面视口延伸到系统栏区域,
// 否则底部手势条区域露出 WebView 默认白色背景 (深色模式下的"底部白色条")
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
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

// 启动期即时应用主题: Preferences 是异步的, 首帧前读不到,
// 用 localStorage 缓存 (由设置页/ThemeProvider 写入) 避免闪白/闪黑
const THEME_SCRIPT = `
try {
  var t = localStorage.getItem('zhidu_theme');
  if (t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
    document.documentElement.classList.add('dark');
  }
} catch (e) {}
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
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-paper text-ink">
        <ThemeProvider>
          <BackButtonHandler />
          <EdgeSwipeHandler />
          <SchedulerBootstrap />
          <AppLifecycleWatcher />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
