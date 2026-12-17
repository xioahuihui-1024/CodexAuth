## Windows + Android 0.3.9

- Windows 的「浏览器」工作区新增「添加到 CapySwitch」。在当前环境打开官方验证页，核对登录账号、输入本机设备码并确认。成功后自动保存，当前 Codex 登录保持不变。
- 授权只绑定当前环境，期间暂停切换。取消、超时或关闭工作区会结束请求。设备码仅临时显示在本机，请勿分享。
- 复用登录状态取决于官方验证页。个人账号或组织需要允许设备码登录。若页面要求重新登录或不支持内嵌浏览器，可取消后从「账号」页授权。
- 支持批量创建环境。每行填一个名称或邮箱，可在末尾加 ----。导入前预览和去重，不导入密码或密钥，不自动登录。
- Android 同步版本号，功能沿用上一版。

- Windows 下载 CapySwitch-Setup-0.3.9.exe。保留定制更新源、额度排序、Token 统计和可选手机接力。
- Android 下载 CapySwitch-Android-0.3.9.apk，支持 Android 8 及以上。已安装 0.2.0 可直接点首页「更新」。0.1.0 请手动覆盖安装一次。无需先卸载。
- 发送前可查看缩略图、放大或移除图片，单条消息最多 6 张，需同时升级电脑端。表格按行展示，视频播放和另存并排显示。
- Android 保留视频按需播放与签名校验。部署手机接力需自行配置 HTTPS 中继。

[手机接力部署](https://github.com/xioahuihui-1024/CodexAuth/blob/main/mobile/README.md) · [Android 使用说明](https://github.com/xioahuihui-1024/CodexAuth/blob/main/android/README.md)

SHA256SUMS.txt 包含两个安装包的校验值。
