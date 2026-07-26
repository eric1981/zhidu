#!/bin/bash
# 纸读 APK 构建脚本 (用 sudo 绕过权限问题)
# 在 macOS Terminal 里运行: bash /Users/eric/zhidu/build-apk-sudo.sh

export JAVA_HOME="/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home"
export ANDROID_HOME="/opt/homebrew/share/android-commandlinetools"
export PATH="$JAVA_HOME/bin:$PATH"

echo "=========================================="
echo "  纸读 APK 构建 (sudo 模式)"
echo "=========================================="
echo ""
echo "[1/3] 检查环境..."
java -version 2>&1 | head -1
echo ""

echo "[2/3] 同步 Capacitor (复制最新前端到 android)..."
cd /Users/eric/zhidu/frontend
npm run build 2>&1 | tail -15
npx cap sync android 2>&1
echo ""

echo "[3/3] 构建 APK (需要输入密码)..."
cd /Users/eric/zhidu/frontend/android
sudo ./gradlew assembleDebug 2>&1
echo ""

APK="/Users/eric/zhidu/frontend/android/app/build/outputs/apk/debug/app-debug.apk"
if [ -f "$APK" ]; then
  echo "=========================================="
  echo "  构建成功!"
  echo "  APK 路径: $APK"
  echo "  大小: $(du -h "$APK" | cut -f1)"
  echo "=========================================="
  echo ""
  echo "安装到手机:"
  echo "  /opt/homebrew/share/android-commandlinetools/platform-tools/adb install $APK"
  echo ""
  echo "或在 Finder 中显示:"
  echo "  open -R $APK"
else
  echo "=========================================="
  echo "  构建失败, 请检查上面的错误信息"
  echo "=========================================="
fi
