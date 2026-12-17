## Windows + Android 0.3.13

- Windows 浏览器工作区「批量导入账号」会识别 CapySwitch 中已保存的账号：这些账号登录专属浏览器环境后直接完成，不再重复检查设置、打开官方 OAuth 授权或切换当前登录。
- 新账号仍按原流程开启设备代码登录、检查年龄与邮箱更换资格，并通过官方 OAuth 加密导入。
- 包含 0.3.12 的修复：批量导入启动时不再提示「操作未授权或参数错误。」；桌面桥接层允许带账号与环境对应关系的任务启动请求。
- 包含 0.3.11 的工作区功能：按邮箱建立或复用专属浏览器环境、环境二次确认删除、TOTP 帮助层关闭、OAuth 已记住账号选择，以及周额度用尽显示和推荐队列修复。
- 密码和 TOTP 密钥只保留在当次内存；年龄验证需本人在 Persona 完成，脚本只检测并提示。

- Windows 下载 CapySwitch-Setup-0.3.13.exe。保留定制更新源、额度排序、Token 统计和可选手机接力。
- Android 下载 CapySwitch-Android-0.3.13.apk，支持 Android 8 及以上。已安装 0.2.0 可直接点首页「更新」。0.1.0 请手动覆盖安装一次。无需先卸载。
- 发送前可查看缩略图、放大或移除图片，单条消息最多 6 张，需同时升级电脑端。表格按行展示，视频播放和另存并排显示。
- Android 保留视频按需播放与签名校验。部署手机接力需自行配置 HTTPS 中继。

[手机接力部署](https://github.com/xioahuihui-1024/CodexAuth/blob/main/mobile/README.md) · [Android 使用说明](https://github.com/xioahuihui-1024/CodexAuth/blob/main/android/README.md)

SHA256SUMS.txt 包含两个安装包的校验值。
