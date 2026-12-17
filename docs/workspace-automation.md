# Windows 工作区：自动登录与账户初始配置

当前 `feat/token-ledger` 分支在 Windows 工作区新增内置的固定剧本。用户在唯一的批量入口「批量导入账号」里粘贴账号后，CapySwitch 按邮箱建立或复用工作区浏览器环境（一个账号一个环境），再逐个在该专属隔离 WebView2 环境里完成登录。已在 CapySwitch 中保存的账号登录后到此结束，仅保留环境登录；新账号才继续检查账户设置，并通过已有的官方 OAuth 流程导入 Codex 账号。

## 需求与验收

- 输入为每行一个 `email----password----totp_secret`；空行忽略，最多 50 个，重复邮箱、字段缺失或 TOTP 密钥不是 Base32 时在开始前报错，错误只包含行号和字段名。
- 每个账号对应一个独立、持久的工作区浏览器环境，名称为邮箱并显示在左侧环境列表。已有同名环境会直接复用并取消归档，不会重复创建；每个环境 ID 必须唯一，后端核对环境邮箱与账号顺序不一致时拒绝启动。
- 「批量导入账号」同时承担批量创建环境和自动登录，旧的仅创建空环境的独立入口已合并，不再有重复的「自动登录并配置」按钮。账号处理完只关闭对应 WebView，保留环境内的 Cookie 和登录状态，之后可在左侧重新打开。
- 环境编辑区提供「删除环境及网页数据」，需要连续点击两次确认。删除前环境必须先「全部休眠」；删除会同时移除列表记录和 `BrowserWorkspaces/<id>` 网页数据。归档仍只是隐藏环境并保留网页数据。
- 登录流程：打开 `chatgpt.com` → 点击登录 → 填邮箱 → 选择密码登录（若页面要求）→ 填密码 → 填写 RFC 6238 的 6 位 TOTP → 用同源 `/api/auth/session` 核对登录邮箱。
- 侧栏进度显示当前账号的 2FA 验证码和刷新倒计时（按当次 TOTP 密钥计算），方便在浏览器环境内核对。页面加载期间跳过脚本评估，脚本回调最多等待 2 秒，避免提交 TOTP 和授权回调跳转时的长时间停顿。授权账户选择页点击账号卡片后有 8 秒冷却，期间不会反复点击同一卡片，但仍会继续寻找 Continue/授权按钮。
- 任务进行中，侧栏直接列出已完成失败账号的邮箱和原因，不必等到结束后的结果卡片才能知道哪个账号失败。
- 启动时读取 CapySwitch 已保存账号的邮箱集合。命中已保存邮箱的账号在登录并核对邮箱后进入 `LoginOnly`：关闭 WebView 但保留环境 Cookie，结果标记 `loginOnly`，不执行设置接口、不启动 OAuth，也不切换当前 CapySwitch 登录；未命中邮箱的新账号继续原配置和官方授权导入流程。
- 登录后读取：
  - `GET /backend-api/settings/is_adult`：只读取年龄类别、是否已验证和是否可以发起验证。
  - `PATCH /backend-api/settings/account_user_setting?feature=enable_device_code_auth&value=true`：开启 Codex、Excel、PowerPoint 和 Word 的设备代码登录。
  - `GET /backend-api/me`：只读取 `phone_number` 是否存在。未检测到绑定或字段缺失时，可跳过、重新检查或手动进入官方授权页。15 秒无操作默认跳过，按未导入计入失败。重新检查只刷新当前账号的会话与手机号状态。手动授权期间不填写验证码或点击页面，结果卡片显示授权前的检查结果。
  - `GET /backend-api/accounts/change_email/eligibility`：只检测邮箱更换资格和验证方式，不发起换绑。
- 配置检查不阻塞官方授权导入；若设备代码、年龄或邮箱资格接口失败，结果卡片逐项显示失败原因。若登录会话无法核对为输入邮箱，则停止该账号且不导入。
- 新账号的配置检查成功后自动调用工作区已有的「添加到 CapySwitch」逻辑：打开官方 OAuth、确认页面、接收本机回调，账号加密后加入 CapySwitch。单个账号失败时记录结果后继续下一个账号。
- 用户可停止整个队列。停止或关闭窗口时取消进行中的授权、丢弃剩余队列、关闭对应 WebView 并清除未完成的凭据；已创建的账号环境与网页数据保留。

## 年龄验证与桌面偏好

**年龄验证不会自动提交。** OpenAI 官方说明 [Age prediction in ChatGPT](https://help.openai.com/en/articles/12652064-age-prediction-in-chatgpt) 将验证交给 Persona，视地区要求实时自拍和/或政府签发证件，并校验自拍与证件头像是否一致。不存在可以合规自动完成的固定脚本；CapySwitch 只读取年龄类别和 `canVerify` 标志。若可验证，结果会提示需要本人前往 `https://chatgpt.com/verify_age` 完成，不影响先导入账号。

**可推理级别与 Persistent 模式是 Codex 桌面端的本机全局偏好，不是每个账号各自保存的字段。** 在安装版桌面端，它们由 `CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`）的 `[desktop] enabled-reasoning-efforts` 数组控制；`persistent` 选项也是 Persistent 模式开关的值（见 [Choosing a model in ChatGPT](https://help.openai.com/en/articles/20001354-choosing-a-model-in-chatgpt) 与 [Long-running work](https://learn.chatgpt.com/docs/long-running-work?surface=app)）。CapySwitch 在启动队列时把当前版本的七个已知级别补齐为 `low, medium, high, xhigh, persistent, max, ultra`：

- 已有数组包含全部值时保持文件逐字不变，因此当前配置已经开启全部级别时不会重复写盘。
- 缺少 `[desktop]` 或该键时创建它并补齐；保留数组里已有的其他值和文件中的其他配置。
- 不覆盖无效 TOML、不是数组的键或包含非字符串项的数组；结果显示未自动设置，登录仍可继续。
- 写入复用现有原子写机制；不需要为每个账号重复设置。

## 实现位置

- [workspace_recipe.rs](../src-tauri/src/workspace_recipe.rs)：账号行解析与长度限制、Base32 解码、RFC 6238 HMAC-SHA1 TOTP、桌面偏好检查及原子更新。
- [recipe_agent.js](../src-tauri/src/recipe_agent.js)：嵌入 WebView 执行的固定浏览器剧本。包括页面状态识别、填表、密码入口选择、TOTP 输入、人机验证等待、同源设置 API 和 OAuth 确认按钮。
- [workspace.rs](../src-tauri/src/workspace.rs)：`recipe-start`、`recipe-status`、`recipe-stop`、`delete` 工作区命令；账号环境映射、已保存账号匹配与 `LoginOnly` 分支、队列、超时、WebView 生命周期、官方 OAuth 衔接和状态序列化。
- [workspace.mjs](../src/ui/workspace.mjs)、[workspace.html](../src/ui/workspace.html)、[workspace.css](../src/ui/workspace.css)：统一的批量导入入口、按邮箱创建/复用环境、输入页、侧栏进度、停止按钮、结果卡片和环境删除。

## 安全边界与已知限制

- 批量导入开始执行时，密码和 TOTP 密钥会通过 Windows DPAPI 加密保存到 `%APPDATA%\coding-auth\workspace-credentials.dpapi`，重启后仍保留。批量导入页的「已保存的登录凭据」可展开查看每个账号当前的密码和 TOTP 密钥；换绑邮箱或轮换 2FA 后需要更新对应记录。凭据不写入工作区 `localStorage`、公开仓库或日志；结果状态仍只包含邮箱、阶段和配置结果。每段账号完成后清空队列/当前账号，账号字段和最后拼装的脚本使用 `Zeroizing<String>` 在释放时覆盖。浏览器进程、IPC 和 JS 引擎持有的临时副本会随页面销毁而释放。
- 不接收用户自定义的任意 JavaScript；只嵌入随应用一起编译的固定剧本。远程页面拿不到 Tauri 初始化脚本、IPC、文件系统或账号库。
- 不尝试绕过 CAPTCHA、Cloudflare 或其他风控。识别到整页挑战会暂停页面操作并提示用户在右侧可见页面完成；180 秒仍未通过则停止该账号。嵌在表单中的人机验证控件也由用户在右侧完成，脚本只会在冷却后重试提交，不会绕过验证。
- 不用短信/邮箱验证码冒充 TOTP。若页面显示发送到邮箱的验证码，剧本返回 `email_otp` 并结束该账号，避免把 TOTP 码填进去。
- TOTP 固定为常见的 SHA-1、6 位、30 秒周期；不解析 `otpauth://` URI、自定义位数/周期或 SHA-256/SHA-512 密钥。
- 页面识别使用字段属性、按钮可访问文本和中英文文案，不依赖固定 CSS 类名。OpenAI 改版页面时可能需要更新 [recipe_agent.js](../src-tauri/src/recipe_agent.js) 的识别规则。设置与授权接口在已安装 ChatGPT 桌面版内置的 Web 资源中核对过，但真实账号端到端流程仍需专用测试账号验证。
- 邮箱更换只检查资格；选择新邮箱、接收验证码和完成换绑不在本轮范围内。
- 旧版临时 `BrowserWorkspaces/auto-*` 目录会在开始新的批量任务时清理；新版本的专属环境只在用户确认删除环境或卸载应用后删除，不在账号结束、停止或关闭窗口时自动删除。

## 验证

```powershell
npm run recipe:validate
node scripts/validate-workspace.js
cargo test --locked --manifest-path src-tauri/Cargo.toml workspace
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

- `scripts/validate-recipe.js` 用 Playwright 路由拦截在 `chatgpt.com` / `auth.openai.com` 的隔离模拟页面上验证：入口点击、邮箱、密码回退、TOTP 闸门与「如何找到验证码」帮助层、邮箱验证码不误填、人机验证停止、配置 API 请求头/路径、OAuth 账户选择与 Continue、以及错误邮箱拒绝。
- `scripts/validate-workspace.js` 用模拟 Tauri 桥验证输入校验错误、统一的批量入口、按邮箱一对一创建/复用环境、队列进度、结果卡片（含已保存账号的仅登录环境提示）、成功/失败统计、停止流程、解锁界面、环境删除、已保存凭据查看，以及密码和 TOTP 密钥不进入 `localStorage`。单元测试另行验证 DPAPI 加密凭据文件、合并更新和重复读取。
- 单元测试覆盖账号解析、拒绝错误但不回显秘密、RFC 6238 向量、偏好补齐、保留其他配置和无效文件不写入。
- 未完成真实 ChatGPT 账号的浏览器登录、真实设备代码开关和真实 OAuth 导入端到端验证；这些步骤依赖账号、网络与 OpenAI 当前页面。
- 本次最终检查结果：`npm run lint`、`npm run test:ui` 通过；`cargo test` 95 个单元测试和 1 个集成测试通过、2 个需外部环境的测试忽略（本机临时目录需指向可写目录运行）。`npm run smoke:tauri` 在当前桌面会话中报窗口/托盘操作失败，未计为通过，也不代表自动登录已通过系统 WebView 实测。
