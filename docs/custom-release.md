## Windows + Android 0.3.14

- Windows 账号卡片展开后的详情新增「打开浏览器环境」：按账号邮箱找到对应的专属浏览器环境并直接进入浏览器工作区。
- 如果该账号还没有环境，会先自动创建一个以邮箱命名的环境再打开；环境列表保存在浏览器工作区，可直接登录、重命名、归档或删除。
- 保留 0.3.13 的批量导入行为：已在 CapySwitch 中保存的账号只登录专属环境，不重复配置或 OAuth 授权；新账号继续配置并通过官方 OAuth 导入。
- 包含 0.3.12 的桥接参数修复、0.3.11 的专属环境/删除环境/验证码提示修复与周额度显示修复。
- 密码和 TOTP 密钥只保留在当次内存；年龄验证需本人在 Persona 完成，脚本只检测并提示。

- Windows 下载 CapySwitch-Setup-0.3.14.exe。保留定制更新源、额度排序、Token 统计和可选手机接力。
- Android 下载 CapySwitch-Android-0.3.14.apk，支持 Android 8 及以上。已安装 0.2.0 可直接点首页「更新」。0.1.0 请手动覆盖安装一次。无需先卸载。
- 发送前可查看缩略图、放大或移除图片，单条消息最多 6 张，需同时升级电脑端。表格按行展示，视频播放和另存并排显示。
- Android 保留视频按需播放与签名校验。部署手机接力需自行配置 HTTPS 中继。

[手机接力部署](https://github.com/xioahuihui-1024/CodexAuth/blob/main/mobile/README.md) · [Android 使用说明](https://github.com/xioahuihui-1024/CodexAuth/blob/main/android/README.md)

SHA256SUMS.txt 包含两个安装包的校验值。
