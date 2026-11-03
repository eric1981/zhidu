/**
 * 主题工具: 应用深色模式 class 到 <html>, 并用 localStorage 做启动期即时生效缓存
 * (Preferences 是异步的, 首帧前读不到, 用 localStorage 缓存避免闪白).
 */
export type ThemeMode = "system" | "light" | "dark";

export const THEME_STORAGE_KEY = "zhidu_theme";

export function systemPrefersDark(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** 计算最终是否深色 */
export function resolveDark(mode: ThemeMode): boolean {
  return mode === "dark" || (mode === "system" && systemPrefersDark());
}

/**
 * 同步原生系统栏到当前主题 (Android/鸿蒙):
 * 1. SystemBars (core 内置): 状态栏 + 手势条图标颜色
 * 2. AppSystemBar (自定义插件): 状态栏 + 导航栏背景色 = 不透明主题色,
 *    避免 App 深色 + 系统浅色时系统栏是浅色的 (浅色条)
 */
async function syncNativeSystemBars(dark: boolean): Promise<void> {
  try {
    const { Capacitor, registerPlugin } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return;

    const { SystemBars, SystemBarsStyle } = await import("@capacitor/core");
    await SystemBars.setStyle({
      style: dark ? SystemBarsStyle.Light : SystemBarsStyle.Dark,
    });

    try {
      const AppSystemBar = registerPlugin<{
        setTheme(o: { dark: boolean }): Promise<void>;
      }>("AppSystemBar");
      await AppSystemBar.setTheme({ dark });
    } catch {
      // 插件未注册 (如 Web 开发环境) 时忽略
    }
  } catch {
    // 老版本 core 无 SystemBars 时忽略
  }
}

/** 应用主题: 设置 <html> 的 dark class + 写 localStorage 缓存 + 同步系统栏 */
export function applyTheme(mode: ThemeMode): void {
  if (typeof document === "undefined") return;
  const dark = resolveDark(mode);
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // WebView 可能禁用 localStorage, 忽略
  }
  void syncNativeSystemBars(dark);
}

/** 从 localStorage 读取缓存的模式 (启动期用, 无则返回 null) */
export function readCachedTheme(): ThemeMode | null {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    if (v === "dark" || v === "light" || v === "system") return v;
  } catch {
    // ignore
  }
  return null;
}
