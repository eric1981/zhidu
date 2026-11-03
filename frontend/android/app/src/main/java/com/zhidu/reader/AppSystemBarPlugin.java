package com.zhidu.reader;

import android.graphics.Color;
import android.os.Build;
import android.view.Window;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 极简系统栏主题插件: 把状态栏 + 导航栏设为不透明主题色 (跟随 App 内主题).
 *
 * 背景: App 内深色模式与系统主题解耦, 而 Android/鸿蒙的系统栏默认跟随系统主题,
 * 导致 App 深色 + 系统浅色时, 状态栏/导航栏是浅色的, 在深色页面下形成明显的浅色条.
 * 前端在主题切换时调用 setTheme, 让系统栏颜色与页面背景一致.
 */
@CapacitorPlugin(name = "AppSystemBar")
public class AppSystemBarPlugin extends Plugin {

    // 与前端 globals.css 的 --background 亮/暗值保持一致
    private static final int COLOR_LIGHT = 0xFFFAF7F2;
    private static final int COLOR_DARK = 0xFF14120F;

    @PluginMethod
    public void setTheme(PluginCall call) {
        if (getBridge() == null || getActivity() == null) {
            call.resolve(); // 尚未就绪, 静默忽略
            return;
        }
        Boolean dark = call.getBoolean("dark", false);
        boolean isDark = dark != null && dark;
        int color = isDark ? COLOR_DARK : COLOR_LIGHT;
        try {
            getBridge().executeOnMainThread(() -> {
                Window window = getActivity().getWindow();
                if (window != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    window.setStatusBarColor(color);
                    window.setNavigationBarColor(color);
                }
            });
            call.resolve();
        } catch (Exception e) {
            call.reject("setTheme failed: " + e.getMessage());
        }
    }
}
