# CapySwitch Pocket 0.1 · Android 试用版

独立的 Kotlin 原生客户端。Android 8.0 或更新系统，使用当前 Windows CapySwitch 的 HTTPS 中继。电脑需开机、联网并运行 CapySwitch 和 Codex。未内嵌浏览器，不读取 Codex 登录凭据。

## 首次连接

1. 安装已签名 APK，先打开确认相机可用。电脑当前只支持一个授权，浏览器和 APK 使用不同的设备密钥。
2. 准备迁移时，在电脑端设置的手机接力面板撤销旧浏览器授权并生成二维码。此操作会断开原浏览器。要切回网页需再配对。
3. 在 App 内扫码，确认服务器域名，在电脑上核对六位标记并批准。密钥由 Android Keystore 加密保管。丢失手机时应在电脑端撤销。
4. 点项目标题折叠分组，搜索标题进入对话。输入框支持附一张图片、选择模型与强度。归档只读。附件用系统文件选择器保存后交给系统应用打开。未确认的任务请在电脑核对，客户端不会自动重发。

首版使用前台轮询。运行审批、终止任务和新建会话仍需电脑操作。未提供后台推送、完整文件管理或流式视频播放。

## 来源与适配

基于 [OpenCodexLabs/open-codex-mobile](https://github.com/OpenCodexLabs/open-codex-mobile/tree/8f43b7e465f1b4525f0c52087e004519b8046529/android) 的部分 Android 模块，保留 SidebarThreadGrouping、SidebarRelativeTimeFormatter 和 TurnAttachmentCodec。CodexImageAttachment 去除了序列化插件依赖。为 CapySwitch 独立实现界面、线程适配、扫码和传输，未移植上游的完整 Compose 客户端或桥接服务。扫码使用 ZXing Core 3.5.3。两项目均使用 Apache-2.0，见 assets/LICENSE。

## 本地构建

在 PowerShell 7 设置 CAPY_ANDROID_TOOLS 指向仓库外的工具目录，包含 jdk（Temurin 17）、k21/kotlinc（2.1.21）、platforms/android-36、build-tools/35.0.0、r8.jar（Google R8 8.10.21）、zxing.jar。使用独立的 pocket.jks 签名，在同目录的 sign.dpapi 中保存当前 Windows 用户通过 ConvertFrom-SecureString 加密的口令。不要提交签名文件。运行 build.ps1，产物位于工具目录的 build/CapySwitch.apk。后续覆盖安装需使用相同签名。
