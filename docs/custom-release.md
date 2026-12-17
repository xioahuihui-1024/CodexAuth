## Windows + Android 0.3.15

- 批量导入账号时，密码和 TOTP 密钥不再只保留在内存中：开始执行时通过 Windows DPAPI 加密保存到本机 `workspace-credentials.dpapi`，重启后仍可查询。
- 批量导入页新增「已保存的登录凭据」：展开可查看每个账号当前的密码和 TOTP 密钥，方便记录旧密码以及换绑、轮换后的新 2FA 密钥。
- 浏览器环境列表的账号头像统一改为 GPT 图标，不再显示邮箱首字母。
- 继续保留 0.3.14 的账号详情「打开浏览器环境」、0.3.13 的已保存账号仅登录环境、0.3.12 的批量导入参数修复和周额度相关修复。
- 凭据不写入公开仓库、日志或工作区 `localStorage`；年龄验证需本人在 Persona 完成，脚本只检测并提示。

- Windows 下载 CapySwitch-Setup-0.3.15.exe。保留定制更新源、额度排序、Token 统计和可选手机接力。
- Android 下载 CapySwitch-Android-0.3.15.apk，支持 Android 8 及以上。已安装 0.2.0 可直接点首页「更新」。0.1.0 请手动覆盖安装一次。无需先卸载。
- 发送前可查看缩略图、放大或移除图片，单条消息最多 6 张，需同时升级电脑端。表格按行展示，视频播放和另存并排显示。
- Android 保留视频按需播放与签名校验。部署手机接力需自行配置 HTTPS 中继。

[手机接力部署](https://github.com/xioahuihui-1024/CodexAuth/blob/main/mobile/README.md) · [Android 使用说明](https://github.com/xioahuihui-1024/CodexAuth/blob/main/android/README.md)

SHA256SUMS.txt 包含两个安装包的校验值。
