#!/bin/bash
# 修复 @capacitor/http@0.0.2 不兼容 AGP 8.x 的问题:
#   1. build.gradle 缺 namespace
#   2. AndroidManifest.xml 有 package 属性 (AGP 8 不再支持)
# 每次 npx cap sync 后运行一次, 由 build-apk.sh 自动调用

GRADLE_FILE="/Users/eric/zhidu/frontend/node_modules/@capacitor/http/android/build.gradle"
MANIFEST_FILE="/Users/eric/zhidu/frontend/node_modules/@capacitor/http/android/src/main/AndroidManifest.xml"

if [ ! -f "$GRADLE_FILE" ]; then
  echo "[skip] @capacitor/http 未安装, 跳过"
  exit 0
fi

# 1. 修复 build.gradle (加 namespace)
if ! grep -q "namespace 'com.capacitorjs.http'" "$GRADLE_FILE"; then
  python3 << 'PYEOF'
path = '/Users/eric/zhidu/frontend/node_modules/@capacitor/http/android/build.gradle'
with open(path, 'r') as f:
    content = f.read()

old = '''android {
    compileSdkVersion project.hasProperty('compileSdkVersion') ? rootProject.ext.compileSdkVersion : 29
    defaultConfig {
        minSdkVersion project.hasProperty('minSdkVersion') ? rootProject.ext.minSdkVersion : 21
        targetSdkVersion project.hasProperty('targetSdkVersion') ? rootProject.ext.targetSdkVersion : 29'''

new = '''android {
    namespace 'com.capacitorjs.http'
    compileSdkVersion project.hasProperty('compileSdkVersion') ? rootProject.ext.compileSdkVersion : 34
    defaultConfig {
        minSdkVersion project.hasProperty('minSdkVersion') ? rootProject.ext.minSdkVersion : 21
        targetSdkVersion project.hasProperty('targetSdkVersion') ? rootProject.ext.targetSdkVersion : 34'''

if old in content:
    content = content.replace(old, new)
    with open(path, 'w') as f:
        f.write(content)
    print('[ok] @capacitor/http build.gradle 已加 namespace')
else:
    print('[skip] @capacitor/http build.gradle 已有 namespace 或版本已变')
PYEOF
else
  echo "[ok] @capacitor/http build.gradle 已有 namespace, 跳过"
fi

# 2. 修复 AndroidManifest.xml (移除 package 属性)
if [ -f "$MANIFEST_FILE" ] && grep -q 'package=' "$MANIFEST_FILE"; then
  python3 << 'PYEOF'
path = '/Users/eric/zhidu/frontend/node_modules/@capacitor/http/android/src/main/AndroidManifest.xml'
content = '''
  <manifest xmlns:android="http://schemas.android.com/apk/res/android">
  </manifest>
'''
with open(path, 'w') as f:
    f.write(content)
print('[ok] @capacitor/http AndroidManifest.xml 已移除 package 属性')
PYEOF
else
  echo "[ok] @capacitor/http AndroidManifest.xml 已无 package 属性, 跳过"
fi
