package com.zhidu.reader;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate (Bridge 构建) 之前注册自定义插件,
        // 否则 bridgeBuilder.addPlugin 不会进入已创建的 Bridge
        registerPlugin(AppSystemBarPlugin.class);

        super.onCreate(savedInstanceState);

        // 说明: 不使用全屏沉浸 (decorFitsSystemWindows 保持默认 true).
        // 原因: 在鸿蒙/部分 ROM 上, 全屏后 WebView 内容会与系统控制栏重叠,
        // 且 safe-area inset 注入不可靠. 安全区模式下 WebView 内容自动避开
        // 系统栏 (顶部不重叠), 系统栏颜色由 AppSystemBarPlugin 设为不透明主题色
        // (跟随 App 内主题), 底部不再是浅色白条.
    }
}
