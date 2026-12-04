# Muse 账号协作与视频创作 · DeepSeek Harness 插件 (`v1.3.0`)

原生适配 **DeepSeek Harness 0.2.2+** 与 **Muse AI 账号管理器 1.5.0+**，提供 **26 个原生工具 (`ctx.tools`)**、对话内嵌视频播放器与图片卡片、侧边栏实时监控抽屉、周额度进度条及视频创作台联动。

## 核心功能

- **26 个原生工具零延迟注册**：除了多账号问答与并发任务调度（`ask_muse` / `run_tasks` / `wait_for_results`），新增 `generate_video`（文生/图生视频）、`generate_image`（AI 生图/参考图改图）、`check_quota`（周额度查询）与 `list_media`（已生成媒体列表）。
- **工作区自动落盘 + 同源流式媒体卡片**：生成完成的视频与图片自动存入当前会话工作区 `generated-media/`，挂载同源 `/api/dsh-muse-manager/media`（支持 HTTP `206 Range` 拖动进度条），在聊天气泡内直接渲染 `<video controls>` 播放器与高清图片卡片。
- **侧边栏「Muse 实时状态」监控抽屉**：实时展示账号池在线状态、各账号周额度剩余百分比、冷却/受限状态、在途任务进度，支持快捷提交视频/图片任务与一键打开 Muse 视频创作台。
- **自动冷启动保护**：通过 `launch-manager.ps1` 自动剥离 `ELECTRON_RUN_AS_NODE` 并在后台唤起桌面管理器，升级完整保留本机加密连接凭据（`~/.dsh/dsh-muse-manager/connection.dpapi`）。

## 安装与升级

可直接运行仓库根目录 `scripts/安装插件.ps1`，或手动打包安装：

```powershell
cd dsh-muse-manager
npm test
npm pack
```
