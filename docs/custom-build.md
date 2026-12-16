# Windows 和 Android 联合发布

[最新正式版](https://github.com/xioahuihui-1024/CodexAuth/releases/latest) 始终使用同一个 capyswitch-vX.Y.Z 标签，包含 Windows 安装包、签名 APK 和 SHA256SUMS.txt。两个客户端均可识别该标签。原作者版本仅用于提醒，在实际合并上游后再更新 updates.rs 的 MERGED。

1. 同步 package.json、package-lock.json、Cargo.toml、Cargo.lock、tauri.conf.json 和 AndroidManifest.xml 的版本，并逐次递增 Android versionCode。运行 python scripts/check-release.py 检查。更新 docs/custom-release.md 后提交并推送 main。
2. 在可信 Windows 签名电脑准备 PowerShell 7.4+、Python 3.11+、GitHub CLI、桌面构建依赖、Playwright 和 Edge。按 [Android 说明](../android/README.md) 将 CAPY_ANDROID_TOOLS 指向仓库外的本地工具及原始签名目录。
3. 在干净的 main 对应提交上运行以下命令。

```powershell
./scripts/publish-custom.ps1 -Publish
```

脚本自动测试并重新构建两端，校验版本和签名，上传三个指定文件到草稿，再启动 GitHub Actions 的 Publish Windows and Android。省略 -Publish 可仅在本地构建。旧 Android 脚本入口也会执行联合流程。无需推送额外标签。

Actions 复核 main 提交、版本、校验值及 APK 签名和包信息，仅在通过后公开并标记 Latest。失败时保留草稿，可在核对后从 Actions 使用同一草稿数字 ID 重试。不要将签名文件、服务器配置、配对信息或密钥提交到 Git 或上传到 Actions。
