# 纸读 (zhidu)

把硬核 arxiv 论文讲给普通人听 — 一个跑在 Android 手机上的独立 App, 用 LLM 把论文重写成抖音式大白话, 给你灵感和商业洞察。

手机直接抓 arxiv、直接调 DeepSeek, 不依赖电脑后端。

## 核心特性

- **手机独立运行** — Capacitor 打包成 APK, 安装后自带 SQLite 数据库, 无需服务器
- **23 类目随机抓取** — 覆盖 CS / 统计 / 数学 / 物理 / 生物 / 经济 / 金融, 每次随机选 3-5 个类目拉最新论文
- **10 段解读格式** — 钩子 / 论文在讲啥 / 作者背景 / 关键概念 / 灵感 / 商业洞察 / 商业化现状 / 常见误读 / 金句 / 原文摘要
- **读者画像绑定** — 填写身份和关注点, LLM 全文从读者角度解读, 灵感和商业洞察贴合你的资源约束
- **3 tab 信息流** — 推荐 (未读) / 在读 / 已读, 默认进推荐 tab
- **搜索 + 收藏** — 全文模糊搜索 (标题/摘要/解读), 一键收藏
- **阅读进度** — 只增不减 (按最大进度固定), 短论文自动标记已读完
- **下拉刷新 + 定时任务** — 下拉触发"拉新+解读", App 在前台时按设定间隔自动跑
- **手势支持** — 物理返回键 + 左边缘右滑返回详情页

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Next.js 16 (App Router, 静态导出) + TypeScript + Tailwind CSS v4 + Framer Motion |
| 打包 | Capacitor 8 (Android) |
| 本地存储 | @capacitor-community/sqlite (论文库) + @capacitor/preferences (配置) |
| 网络 | @capacitor/core 的 CapacitorHttp (原生 OkHttp, 绕过 CORS) |
| PDF 解析 | pdfjs-dist v3 (legacy build, 兼容旧 WebView) |
| LLM | DeepSeek-v4-flash |
| 构建脚本 | Bash + Gradle 8.13 + Aliyun Maven 镜像 |

## 目录结构

```
zhidu/
├── frontend/                    # Next.js 前端 (主代码)
│   ├── app/                     # 页面
│   │   ├── page.tsx             # 信息流首页 (3 tab + 搜索 + 收藏 + 下拉刷新)
│   │   ├── paper/page.tsx       # 论文详情页 (10 段解读 + 阅读进度 + 边缘滑动返回)
│   │   ├── settings/page.tsx    # 设置页 (API key + 读者画像 + 类目 + 定时任务)
│   │   ├── layout.tsx           # 根布局 (挂载手势/调度器/生命周期监听)
│   │   └── globals.css          # 全局样式 (系统字体, 避免国内无法拉 Google Fonts)
│   ├── components/
│   │   ├── InterpretationView.tsx  # 10 段解读渲染
│   │   ├── PaperCard.tsx           # 信息流卡片
│   │   ├── LoadMore.tsx            # 分页加载
│   │   ├── BackButtonHandler.tsx   # Android 物理返回键
│   │   ├── EdgeSwipeHandler.tsx    # 左边缘右滑返回
│   │   ├── AppLifecycleWatcher.tsx # 前后台切换监听
│   │   └── SchedulerBootstrap.tsx  # 启动时注册定时调度 (WorkManager)
│   ├── lib/
│   │   ├── backend/
│   │   │   ├── arxiv.ts         # arxiv API + PDF 下载/解析 (含 429 退避 + 节流)
│   │   │   ├── llm.ts           # DeepSeek API 调用 (关闭思考, max_tokens: 8192)
│   │   │   ├── prompts.ts       # 系统提示词 (10 段格式 + 读者画像绑定)
│   │   │   ├── db.ts            # SQLite CRUD (papers/favorites/reading_progress)
│   │   │   ├── ingest.ts        # 批处理: cmdFetch / cmdInterpret / cmdAuto
│   │   │   ├── config.ts        # Preferences 配置管理
│   │   │   ├── backgroundTask.ts # 定时调度 (WorkManager 后台拉 meta)
│   │   │   └── appLifecycle.ts  # 前后台状态 + 前台 pending 消化
│   │   ├── api.ts               # 页面层 API 封装
│   │   ├── parse.ts             # 解读文本 → 结构化对象
│   │   ├── types.ts             # 类型定义
│   │   └── polyfills.ts         # Promise.withResolvers polyfill
│   ├── android/                 # Capacitor 生成的 Android 工程
│   ├── scripts/
│   │   └── patch-capacitor-http.sh  # @capacitor/http AGP 8.x 兼容补丁
│   ├── capacitor.config.ts      # Capacitor 配置 (CapacitorHttp: { enabled: true })
│   ├── next.config.ts           # Next.js 配置 (output: export, allowedDevOrigins)
│   └── package.json
├── backend/                     # 旧版 FastAPI 后端 (已废弃, 保留作参考)
├── build-apk.sh                 # APK 构建脚本 (清理缓存 → cap sync → gradle build)
├── build-apk-sudo.sh            # sudo 版本 (解决 macOS 沙盒权限问题)
└── .gitignore
```

## 构建 APK

### 环境要求

- macOS (脚本基于 Homebrew 路径)
- JDK 21: `brew install openjdk@21`
- Android SDK: `brew install --cask android-commandlinetools`
- Node.js 18+
- Android Platform 36 + Build-tools 34.0.0

### 步骤

```bash
# 1. 安装前端依赖
cd frontend
npm install

# 2. 添加 Android 平台 (首次)
npx cap add android

# 3. 构建并安装
cd ..
sudo bash build-apk.sh
```

构建脚本会自动:
1. 检查 JDK 21 环境
2. 清理缓存 (含 .next / out / android/build)
3. `npm run build` + `npx cap sync`
4. 修复 @capacitor/http 兼容性 (AGP 8.x)
5. `./gradlew assembleDebug`

产物: `frontend/android/app/build/outputs/apk/debug/app-debug.apk`

### 安装到手机

```bash
# USB 连接手机, 开启 USB 调试
adb install -r frontend/android/app/build/outputs/apk/debug/app-debug.apk

# 或覆盖安装 (保留数据)
adb install -r -d frontend/android/app/build/outputs/apk/debug/app-debug.apk
```

也可以把 APK 传到手机 (AirDrop / 微信文件传输) 手动安装。

## 使用

1. 打开 App, 首次进入会跳转设置页
2. 填写 DeepSeek API Key
3. (可选) 填写读者画像 (如"产品经理" + "AI Agent 落地"), 解读会更贴合你的身份
4. (可选) 调整抓取类目、每次抓取数量、定时任务间隔
5. 回到信息流, 下拉或点"拉新 + 解读"按钮
6. 等 LLM 解读完成 (每篇约 30-60 秒), 在"推荐"tab 查看

## 旧版后端 (已废弃)

`backend/` 是早期 FastAPI + SSR 版本, 现已废弃, 手机端完全用 TypeScript 重写后跑在 Capacitor 里。保留 `backend/` 仅作参考, 不再维护。

如需运行旧版后端 (例如用于批量预解读):

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env  # 填 DEEPSEEK_API_KEY
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

## 配置说明

App 内设置页可配置:

| 配置项 | 默认 | 说明 |
|---|---|---|
| DeepSeek API Key | - | 必填, 存储在 Preferences |
| DeepSeek 模型 | `deepseek-v4-flash` | |
| 读者身份 | 空 | 如"产品经理"、"学生"、"创业者" |
| 读者关注 | 空 | 如"AI Agent 落地"、"SaaS 商业模式" |
| arxiv 类目 | 23 个类目 | 每次随机选 3-5 个 |
| 每次抓取数量 | 10 | |
| 定时任务 | 关 | 开启后按间隔自动拉新+解读 |
| 定时间隔 | 6 小时 | |

## 许可

仅做技术原型, 不对外发布。
