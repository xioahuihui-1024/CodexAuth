# 手机接力（Windows，实验功能）

手机用系统浏览器连接自己的电脑。电脑需要保持唤醒、联网，并运行 CapySwitch 与 Codex 桌面端。只支持当前 Windows 用户的本机 Codex。桌面项目和会话表结构、桌面工具接口可能随版本变化。

## 部署前须知

此功能默认关闭。仓库只提供通用代码和示例域名。首次使用请先按下方部署步骤配置自己的独立 HTTPS 站点。手机扫码时请核对站点域名。不要把实际域名写回示例文件，部署时将模板复制到仓库之外再填写。请勿上传配置脚本输出、二维码、服务端环境文件、证书私钥、配对文件或签名密钥。已跟踪的文件不受 Git 忽略规则保护。

## 使用

1. 在 CapySwitch 的「设置 → 手机接力」生成二维码。用手机相机扫码，在浏览器打开，核对两端显示的六位标记，在电脑上批准。二维码三分钟失效，请勿截图或转发。
2. 收藏打开后的首页。始终使用同一个浏览器及用户配置。浏览器清理站点数据、无痕会话结束、换手机或换站点需要重新配对。桌面切换 Codex 账号不会移除设备。
3. 从项目列表选择会话，或搜索标题。归档会话仅可阅读。手机按约 1.6 秒的间隔刷新打开的会话，列表约 7 秒刷新。浏览器进入后台会暂停轮询。历史内容按页加载，展示用户与助手的文字，省略工具原始输出与内部推理。选择题回执显示所选答案。点「图片」查看会话中已嵌入的 PNG、JPEG、WebP 和 GIF 附件，点开后可切换原始尺寸。仅有路径或远端文件 ID 的图片暂不可用。单张图片的 Base64 上限为 580 万字符，最多列出前 1000 张，最多扫描会话前 256 MiB 的解压记录。手机消息提交给原桌面会话，桌面可能将其标记为工具转交。发送超时先检查电脑，客户端不会自动重发。
4. 设备丢失或更换时在电脑上「撤销手机授权」。每次只允许绑定一个浏览器。手机上的移除按钮仅清除浏览器记录。项目和历史对话可能包含敏感信息，授权即允许手机用户在当前 Codex 权限下提出开发任务。审批继续由桌面端处理。

## 自托管

使用专用且受信任的 HTTPS 域名，勿与其他应用共用同一来源。站点负责提供浏览器代码，服务器管理员有能力改变代码。保护服务器管理权与证书，禁用网站分析脚本和请求正文日志。

1. 先在电脑启动一次 CapySwitch，退出后用同一个 Windows 用户运行 `powershell -File mobile/configure.ps1 -Origin https://mobile.example.org`，替换为实际域名。脚本只输出供服务器使用的三行环境变量。将其放入服务器上仅管理员可读的 `/opt/capyswitch-mobile/relay.env`。不要提交该文件。本地中继配置和配对信息分别保存在 `%APPDATA%\coding-auth\mobile-relay.dpapi` 与 `mobile-device.dpapi`，由 Windows DPAPI 保护。
2. 在配有 systemd 和 Python 3.10+ 的 Linux 主机，将本目录的 `relay.py`、`index.html`、`phone.js`、`phone.css` 放到 `/opt/capyswitch-mobile/`。将服务单元复制到 `/etc/systemd/system/`，执行 `systemctl daemon-reload` 和 `systemctl enable --now capyswitch-mobile`。示例服务仅绑定回环地址。
3. 根据 `nginx.conf.example` 替换域名和证书路径。确认反代能访问回环端口，配置测试通过再平滑重载。电脑主动通过 HTTPS 长轮询，不对公网映射本机端口。重新打开 CapySwitch 后按上面的步骤配对。
4. 停用时先撤销手机授权，再执行 `systemctl disable --now capyswitch-mobile`，移除独立站点并检查、重载反向代理。保留原有其他服务。

中继仅在内存中短暂保存密文，路由标识及连接时间对服务器可见。浏览器生成 256 位随机密钥，以不可导出的 CryptoKey 存入 IndexedDB。二维码使用一次性片段传递配对密钥。请求及响应使用 AES-GCM、随机 IV 和方向标记，响应绑定请求 IV。两端时间误差须小于一分钟。Codex 登录凭证不参与手机配对。

## 验证

在仓库根目录运行 `npm test` 和 `node scripts/test-mobile.mjs`。浏览器测试使用独立临时数据。Windows 真机只读检查可在当前 Codex 项目环境中运行 `cargo test --manifest-path src-tauri/Cargo.toml desktop_read_only -- --ignored --nocapture`。

## 输入框、模型与附件

- 点击输入框旁的加号选择照片。系统支持时可直接拍照。每条消息可附一张图，手机将其转为最长边 2048 像素、最多 2.1 MB 的 JPEG。发送后保存在电脑的 `%LOCALAPPDATA%\CapySwitchMobile\Photos` 下，以会话 ID 分目录。消息附带本机路径，Codex 需要具备读取权限。图片会留在电脑，撤销授权不会删除图片。
- 模型列表读取本机 Codex 缓存。默认跟随当前会话，可为下一次提交选择模型和对应推理强度。仅显示桌面发送接口可接受的档位，账户实际可用性以 Codex 返回为准。运行中的任务不会被强制切换。
- 消息中的原图可直接预览。项目目录内由助手以 Markdown 链接提供的常用图片、文档、音视频和 ZIP 可分块下载，单文件上限 128 MiB。小图片按可见区域自动加载。音视频点击后下载到浏览器内存再播放，具体格式受浏览器支持限制。仅限本会话已关联的文件，不提供通用文件浏览。
- 复用 [Mobile Codex Remote](https://github.com/lanchoxie/remote_codex/tree/51d4fcc7a12fa62b2a5293a1555f653e7ee6ac5d/apps/mobile-web/public) 的 image-preview.js 与 ui/composer-mobile-layout.js。原始 MIT 许可及版权声明保留在 phone.js 开头。
