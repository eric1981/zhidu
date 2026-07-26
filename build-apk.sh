#!/bin/bash
# 纸读 APK 构建脚本
# 在 macOS Terminal 里运行: sudo bash /Users/eric/zhidu/build-apk.sh

export JAVA_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
export ANDROID_HOME="/opt/homebrew/share/android-commandlinetools"
export PATH="$JAVA_HOME/bin:$PATH"

echo "=========================================="
echo "  纸读 APK 构建"
echo "=========================================="
echo ""

echo "[1/5] 检查环境..."
java -version 2>&1 | head -1
echo ""

echo "[2/5] 清理上次构建缓存..."
rm -rf /Users/eric/zhidu/frontend/android/.gradle
rm -rf /Users/eric/zhidu/frontend/android/build
rm -rf /Users/eric/zhidu/frontend/android/app/build
rm -rf /Users/eric/zhidu/frontend/.next
rm -rf /Users/eric/zhidu/frontend/out
echo "[ok] 缓存已清理 (含 .next 和 out)"
echo ""

echo "[3/5] 同步 Capacitor (复制最新前端到 android)..."
cd /Users/eric/zhidu/frontend
npm run build 2>&1 | tail -10
npx cap sync android 2>&1
echo ""

echo "[4/5] 修复 @capacitor/http 兼容性问题..."
bash /Users/eric/zhidu/frontend/scripts/patch-capacitor-http.sh
echo ""

echo "[5/5] 构建 APK..."
cd /Users/eric/zhidu/frontend/android
./gradlew assembleDebug 2>&1
echo ""

APK="/Users/eric/zhidu/frontend/android/app/build/outputs/apk/debug/app-debug.apk"
if [ -f "$APK" ]; then
  echo "=========================================="
  echo "  构建成功!"
  echo "  APK 路径: $APK"
  echo "  大小: $(du -h "$APK" | cut -f1)"
  echo "=========================================="
  echo ""
  echo "安装到手机 (USB 调试):"
  echo "  /opt/homebrew/share/android-commandlinetools/platform-tools/adb install $APK"
  echo ""
  echo "或 Finder 中显示:"
  echo "  open -R $APK"
else
  echo "=========================================="
  echo "  构建失败, 请检查上面的错误信息"
  echo "=========================================="
fi
