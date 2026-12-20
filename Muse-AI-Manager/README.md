# Muse AI Manager 1.5.0

Windows 10 / 11（64 位）桌面多账号管理器。左侧管理账号，右侧直接使用 https://muse.ai/，内置智能周额度/冷却选号、单次权限自动审批与视频创作台兼容网关。

## 直接使用

双击发布目录或 GitHub Releases 中的 `Muse-AI-Manager-1.5.0-Windows.exe`，桌面管理器无需安装 Node.js。外部 MCP 桥接需要 Node.js 20+。桌面快捷方式也可直接打开。

1. 点击「添加账号」，填写一个便于辨认的名称。
2. 在右侧 Muse 网页中完成正常登录。密码、验证码和二次验证均在网站页面中输入。
3. 添加另一个账号并登录，之后点击左侧名称切换。
4. 登录数据自动保存；也可以点击「保存登录态」。正常关闭后，下次打开继续使用。

支持「批量导入账号」，每行填写 `邮箱----收验证码链接`。保留邮箱的 `+` 别名，重复导入同一邮箱会更新链接并保留原账号 ID、登录资料及手动标记。选择账号后点击「收验证码」可打开对应收件页面。链接采用 Windows 加密保存，编辑时留空会保留已有链接。导入账号列表不代表已经完成 Muse 登录；仍需首次在右侧网页登录。

账号名称和备注可编辑，支持搜索、删除和常用指令复制。账号是否已登录由用户在编辑页面手动标记，不会把网页加载成功误判为认证成功。

## 外部 AI 与任务队列

1.5.0 支持自动执行并收集结果、原生视频/图片提取、按剩余周额度与失败冷却智能选号切号、Muse 工具权限确认卡单次自动审批（高危词拦截）以及 `muse2api` 兼容接口（`/compat/muse2api/*`）。DeepSeek Harness 配套插件 1.3.0 提供 26 个原生工具，外部 AI 可按账号职责与剩余额度自动派单、生成视频/图片并直接返回结果。主窗口最小化时，后台任务网页仍保持可用布局。通用 MCP 客户端可在设置复制接入配置。

「任务与分工」中可修改每个账号的职责、标签、工作要求和待办上限。界面安排任务或批量分配时选择「自动完成并收集结果」。已开启自动发送时，界面默认使用此模式；旧草稿与仅发送模式保留。REST 自动交付任务应明确指定 execute。

调度与等待分开，不会让网页慢加载堵住本地状态接口。不同账号可同时等待回答，同账号完成后自动执行后续任务。批次 requestId 防重复；已发送任务重启后继续收集，不重复发送。未按标记回复时可通过 Muse 明确结束状态取得结果；拒绝、超时和加载错误会返回原因，不伪报成功。

账号已有手动草稿时不会覆盖。执行期间请不要在同账号插入其他聊天；跨账号依赖任务须由 AI 把上一步结果传入下一步提示词。默认每项等待 10 分钟，单次 MCP 等待最多 35 秒，AI 未取得结果时应继续等待。

本地 API 默认 http://127.0.0.1:17462/v1，需要 Bearer 令牌。详见《AI接入.md》和配套插件说明。

## 登录态如何保存

每个账号固定使用自己的 Chromium 数据目录，Cookie、LocalStorage 和 IndexedDB 均独立。普通持久 Cookie 由浏览器写入磁盘；会话 Cookie 额外保存在 Windows 加密的本地备份中，启动时恢复。Google、Meta 等正常网页弹窗继承当前账号的会话。

Cookie 变化、账号切换、点击保存和正常退出都会触发保存。软件只能保留本地登录数据：Muse 服务端令牌过期、主动退出登录、撤销授权或要求二次验证时，仍需重新登录。强制结束进程或断电可能丢失最近尚未写入的数据。网站只保存在 sessionStorage 中的临时标签页数据不承诺跨重启恢复。

## 本地数据

固定目录：`%APPDATA%\Muse-AI-Manager`。移动或更新 EXE 不会更换账号目录，重命名账号也不会改变其浏览器目录。

1.0.1 起，检测到软件版本变化时，会在打开任何账号网页前，完整备份当前账号配置、浏览器资料、加密 Cookie 和验证码链接到 `%APPDATA%\Muse-AI-Manager-Backups`。原资料继续在原目录使用；备份失败会停止启动并保留原资料。相同版本正常重启不会重复创建备份。旧版没有版本记录的数据也会先备份。

- `accounts.json`：账号名称、备注、网页入口、常用指令。
- `accounts.json.bak`：上一次账号配置备份。
- `profiles/<账号 UUID>/`：该账号的浏览器 Cookie、网站存储及缓存。
- `vault/<账号 UUID>.bin`：Windows 加密 Cookie 备份，不是明文凭据。
- `api-key.bin`：Windows 加密的本地 API 令牌。
- `account-links.bin`：Windows 加密的收验证码链接。
- `data-version.json`：数据版本与最近一次升级备份位置。

任务、网站配置和自动化开关也保存在 `accounts.json`。API 和 MCP 不提供导出 Cookie、密码、令牌或执行任意脚本的操作。

设置中可打开数据目录。备份前正常关闭软件，并复制整个目录。加密会话备份绑定 Windows 用户环境，跨电脑或换 Windows 用户可能需要重新登录；请勿把包含登录态的目录分享给别人。删除账号会清理其 Cookie、网站存储、缓存和会话备份，但不会删除 Muse 网站上的账号。浏览器目录中可能保留空数据库或浏览器配置文件。

以后更新软件时，正常关闭当前版本，再替换 EXE 并打开；保留上述数据目录。源码附有 `AGENTS.md` 的数据兼容约束，后续添加功能必须保留数据根目录、账号 UUID 和浏览器资料，升级前备份，并通过登录态升级测试。不要通过删除账号再新建来“更新”账号。

需要恢复时，先正常关闭软件，保留一份当前数据目录，再把所需完整升级备份的内容复制回 `%APPDATA%\Muse-AI-Manager`。请在原 Windows 用户环境操作，恢复会回到备份时的账号配置及任务状态，任务重试前应检查网站结果。

## 网络与网页登录

需要电脑能访问 Muse 及其登录域名；使用 Windows 系统网络与代理设置。网页加载失败会显示错误和重试入口。第三方登录服务是否允许嵌入式浏览器由该服务决定；若拒绝此环境，可优先使用 Muse 页面提供的其他官方登录方式。本版本不导入普通浏览器 Cookie，也不绕过登录验证。

默认入口使用无追踪参数的 `https://muse.ai/`；可以在设置中更改 HTTPS 入口，再点击首页打开。

## 源码运行与打包

```powershell
npm ci
npm start
npm test
npm run test:integration
npm run test:automation
npm run test:upgrade
npm run test:dispatch
npm run test:results
npm run build
```

使用 Electron 44.7.0 和 electron-builder 26.15.3。打包输出位于 `../release`。`scripts/integration-test.js` 使用独立测试目录和本地验证网站，测试真实 Electron 存储，不接触用户的 Muse 账号。

## 验证范围

通过本地多账号会话隔离、正常退出、重启恢复、Cookie DPAPI 加密、LocalStorage / IndexedDB 保存、`hatch_sess` 登录态自动校准、额度与冷却智能调度、单次权限审批安全拦截、异常受限页识别等全部单元测试与 Electron 端到端测试。用户本地登录数据保存在 `%APPDATA%\Muse-AI-Manager`，绝不包含在 EXE 或源码仓库中。

`scripts/import-upgrade-test.js` 使用本地虚拟账号和收件页面验证：别名保留、重复导入不替换账号 ID、链接无明文及重启可读取、收码窗口隔离、版本变化前完整备份，以及升级后的 Cookie（包括安全 HttpOnly 会话 Cookie）、LocalStorage 和 IndexedDB 恢复。

`scripts/dispatch-test.js` 使用独立测试资料与本地网页，验证不同职责的不同任务、负载约束、原子批量创建、重试不重复、MCP 嵌套参数、最近对话观察、角色要求附加、手动草稿保护、任务顺序和分工跨重启保存。发送测试只在本地网页进行。

## 参考

会话隔离思路参考 [chengwei-fly/doubao-manager](https://github.com/chengwei-fly/doubao-manager)。本项目代码独立实现，未复制参考项目的签到、配额统计等平台业务逻辑。使用了 [Electron 持久会话 API](https://www.electronjs.org/docs/latest/api/session) 和 [WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view)。本工具是本地管理器，不代表 Muse / Meta 官方产品。


自动交付测试 scripts/results-test.js 另验证：真实 Electron 中自动发送与收集、无标记结束状态、网站拒绝、同账号衔接、重复请求和等待时重启。上述自动化测试均使用独立虚拟资料；实际 Muse 的简短任务验证另单独记录。

## GitHub 任务派单

参见 [Manager 内部 GitHub 派单说明](relay/README.md)。

## 调整「我的账号」显示顺序

拖动左侧账号旁的「⠿」到目标账号上方或下方；也可聚焦该把手后用方向键上移或下移。重开程序仍保留顺序。搜索时先清空搜索词再排序。这个顺序只影响左侧显示，不会切换当前账号，也不会改变角色绑定或自动选人次序。
