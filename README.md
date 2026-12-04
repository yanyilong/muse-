# Muse AI Manager Suite (`v1.5.0`)

Windows 多账号 **Muse AI** 桌面管理器 + **DeepSeek Harness** 原生多模态协同插件 + **Muse 视频创作台（无限画布）** 免导出 Cookie 直连套件。

## 项目结构

```text
.
├── Muse-AI-Manager/    # Electron 桌面多账号管理器 v1.5.0（独立会话、智能额度/冷却选号、单次权限自动审批、兼容 API）
├── dsh-muse-manager/   # DeepSeek Harness 原生插件 v1.3.0（26 个原生工具、对话内视频/生图卡片、实时监控抽屉）
├── museAPI-video/      # Muse 视频创作台 & 无限画布（直连本地管理器，免导出 Cookie、本机免登录直达）
└── scripts/            # Windows 辅助安装与一键启动脚本
```

## 核心特性

### 1. Muse AI 多账号桌面管理器 (`Muse-AI-Manager v1.5.0`)
- **独立 Chromium 会话与加密存储**：每个账号拥有独立 `profiles/<UUID>` 与 Windows DPAPI 加密会话备份，启动/保存自动检测 `muse.ai` 登录态（`hatch_sess`），升级自动完整备份数据目录。
- **按「剩余周额度 + 失败自动冷却」智能选号与无感切号**：自动识别各账号剩余周额度（及额外词元），优先调度高余量健康账号；遇到限流（`RATE_LIMIT`）、页面受限/地区不可用（`ACCOUNT_RESTRICTED`）、登录过期（`AUTH_REQUIRED`）或临时错误（`WEBSITE_ERROR`）时自动冷却并切换至下一个高额度健康账号继续执行，保持同一任务 ID 不断流。
- **Muse 工具权限确认卡「自动单次审批」**：后台执行联网、跑代码、生成媒体时自动点击安全的单次授权按钮（`允许一次 / 本次允许 / 允许 / Allow once / Approve`），**严禁点击「始终允许」**，内置高危词黑名单（删除、注销、退出登录、改密、支付、扣费等）自动拦截并提醒人工介入。
- **Muse 瞬态状态词库 & 异常页自动识别**：完整覆盖 `正在预热 / 仍在发送中 / 努力思考中 / 正在检索` 等中间态提示词，防止误判半成品为最终回复；自动识别受限页与错误页并在「账号分工」面板标红提示，支持一键「解除冷却」。
- **统一本地 API 与 `muse2api` 兼容层（`127.0.0.1:17462`）**：同时提供 `/v1/*` 标准接口、MCP Server 桥接与 `/compat/muse2api/*` 视频/生图兼容网关，无需手动抓包或导出 Cookie。

### 2. DeepSeek Harness 原生插件 (`dsh-muse-manager v1.3.0`)
- **26 个原生工具零延迟注册**：涵盖多账号派单（`ask_muse` / `run_tasks` / `wait_for_results`）、原生文生/图生视频（`generate_video`）、AI 生图（`generate_image`）、周额度查询（`check_quota`）与媒体库管理（`list_media`）。
- **对话气泡内嵌视频播放器与生图卡片**：支持 HTTP `206 Partial Content` 流式播放与自动落盘至当前工作区 `generated-media/`。
- **左下角「Muse 实时状态」+ 侧边栏监控抽屉**：随时查看账号池健康度、周额度进度条、实时任务流，支持快捷发起视频/图片任务与一键唤起视频创作台。

### 3. Muse 视频创作台 & 无限画布 (`museAPI-video` 直连适配版)
- **直连桌面管理器、零明文密钥**：通过 `start-with-manager.ps1` 自动读取管理器端口与本机加密凭据（或 `server/.env` 中的 `MUSE_KEY`），共享全部已登录 Muse 账号池。
- **本机回环免登录直达工作台**：仅绑定 `127.0.0.1:8787`，打开即进入 `/create` 视频生成与 `/canvas` 无限画布节点工作流，画布节点直接享受管理器的剩余周额度选号与失败自动切号能力。

---

## 快速开始

### 方式一：直接下载 Windows 便携版
1. 前往本仓库 **[Releases](../../releases)** 下载最新的 `Muse-AI-Manager-1.5.0-Windows.exe` 并运行。
2. 点击左侧「添加账号」并在右侧 `https://muse.ai/` 网页完成正常登录（登录态自动保存并校准）。
3. 点击左下角「设置 → 外部 AI 接入」，勾选 **「启用本地 API」**、**「允许自动点击网页发送按钮」** 与 **「自动单次审批 Muse 工具权限请求」** 并保存。

### 方式二：源码运行与打包

```powershell
# 1. 运行桌面管理器测试与打包
cd Muse-AI-Manager
npm install
npm test
npm run build

# 2. 打包并安装 DeepSeek Harness 插件
cd ../dsh-muse-manager
npm test
pwsh ../scripts/安装插件.ps1

# 3. 启动视频创作台与无限画布（http://127.0.0.1:8787）
cd ../museAPI-video
cd server && npm install
cd ../web && npm install && npm run build
cd ..
powershell -ExecutionPolicy Bypass -File .\start-with-manager.ps1
```

> **单独使用视频创作台（未安装 DeepSeek Harness 时）**：在 Muse AI 账号管理器「设置」中点击「复制 API 令牌」，将其填入 `museAPI-video/server/.env` 的 `MUSE_KEY=<你的令牌>` 后运行 `start-with-manager.ps1` 即可。

---

## 安全说明与致谢

- **本地隐私与数据安全**：所有账号 Cookie、浏览器存储、收码链接与本地 API 令牌均通过 Windows DPAPI 加密保存在用户本机 `%APPDATA%\Muse-AI-Manager`，本仓库不包含任何账号凭据或个人数据。
- **致谢与参考**：
  - 视频创作台与无限画布前端/后端改造自 [LIUFelix2004/museAPI-video](https://github.com/LIUFelix2004/museAPI-video)
  - 多账号隔离架构思路参考 [chengwei-fly/doubao-manager](https://github.com/chengwei-fly/doubao-manager)
  - 冷却选号、单次权限自动审批与瞬态词库思路借鉴自 [ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager)
- 本项目为本地多账号效率与工作流管理工具，不代表 Muse / Meta 官方产品；请遵守平台服务条款合理使用。
