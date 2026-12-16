# 定制版发布

桌面「检查更新」仅从本仓库 Releases 选择正式安装包。原作者的版本只用于提醒。合并并测试上游版本后，更新 src-tauri/src/updates.rs 中的 MERGED。桌面版与 Android 版本号独立，发布前同步 package.json、package-lock.json、Tauri 和 Cargo 版本。每次 Android 更新递增 versionCode 和 versionName。

## 首次发布或 Android 有改动

在可信的 Windows 签名电脑安装 PowerShell 7.4+、GitHub CLI、项目构建依赖、Playwright 浏览器和 Edge。按 [Android 说明](../android/README.md) 设置仓库外的 CAPY_ANDROID_TOOLS。确认本地代码与远端 main 一致后运行以下命令。

```powershell
./scripts/publish-custom.ps1 -Publish
```

省略 -Publish 可仅构建和测试。脚本自动测试、打包 Windows、用本机原有证书签名 APK，发布两个指定安装包和 SHA256SUMS.txt。保留签名密钥的离线备份。不要将签名材料、服务端配置或账号数据传到仓库或 CI。

## 仅桌面更新

向 main 当前提交推送与新版号匹配的 build-vX.Y.Z 标签，或在 Actions 手动运行 Custom desktop release。工作流要求版本号递增，核对 Android 目录与相应的 Android 独立发布版或上一桌面正式版完全相同，校验并复用已签名的 APK，自动测试和构建 Windows，发布 capyswitch-vX.Y.Z。Android 目录发生变化时会停止，请用上述本机联合发布流程。不要使用纯数字标签，它会触发上游原有发布流程。

## 仅 Android 更新

在本机签名环境中运行 `./scripts/publish-android.ps1 -Publish`。使用独立的 android-vX.Y.Z 标签，保留 Windows 的 Latest 标记。桌面打包工作流会优先复用相应 Android 标签中的已签名安装包。首次安装及 0.1.0 升级请使用 [Android 0.2.0](https://github.com/xioahuihui-1024/CodexAuth/releases/tag/android-v0.2.0)，以后可用应用内更新。
