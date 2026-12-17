## Windows + Android 0.3.12

- 修复 Windows 浏览器工作区启动「批量导入账号」时提示「操作未授权或参数错误。」的问题；带账号与环境对应关系的启动请求现在能通过桌面桥接校验。
- 包含 0.3.11 的工作区自动登录与配置：每行 `email----password----totp_secret`，自动完成密码和 TOTP 登录、开启设备代码登录、检查年龄和邮箱更换资格，再通过官方 OAuth 加密导入 Codex 账号。
- 每个账号自动创建或复用按邮箱命名的专属浏览器环境，可重新打开，也可在二次确认后删除环境及网页数据；批量创建环境和自动登录合并为同一个入口。
- TOTP 验证页支持关闭「如何找到验证码」提示层并选择真正的验证按钮；官方 OAuth 账户选择页会打开与输入邮箱匹配的账号。
- Windows 周额度用尽时，账号页将仍有余额的 5 小时进度条置灰并提示暂不可用；推荐队列排除周额度已用尽的账号。
- 密码和 TOTP 密钥只保留在当次内存；年龄验证需本人在 Persona 完成，脚本只检测并提示。Codex 桌面端的推理级别和 Persistent 模式是全局偏好，只检查并设置一次。

- Windows 下载 CapySwitch-Setup-0.3.12.exe。保留定制更新源、额度排序、Token 统计和可选手机接力。
- Android 下载 CapySwitch-Android-0.3.12.apk，支持 Android 8 及以上。已安装 0.2.0 可直接点首页「更新」。0.1.0 请手动覆盖安装一次。无需先卸载。
- 发送前可查看缩略图、放大或移除图片，单条消息最多 6 张，需同时升级电脑端。表格按行展示，视频播放和另存并排显示。
- Android 保留视频按需播放与签名校验。部署手机接力需自行配置 HTTPS 中继。

[手机接力部署](https://github.com/xioahuihui-1024/CodexAuth/blob/main/mobile/README.md) · [Android 使用说明](https://github.com/xioahuihui-1024/CodexAuth/blob/main/android/README.md)

SHA256SUMS.txt 包含两个安装包的校验值。
