## Windows + Android 0.3.17

- 批量导入进行中，侧栏会直接显示失败账号的邮箱与失败原因，不用等到任务结束后才排查。
- 侧栏进度继续显示当前账号的 2FA 验证码和刷新倒计时，方便直接在浏览器工作区里核对。
- 页面加载时跳过脚本评估，脚本回调等待时间从 8 秒缩短到 2 秒，减少填写 TOTP 后和授权回调跳转时的停顿。
- 授权账户选择页点击账号后有 8 秒冷却，不再在页面跳转期间反复点击账号卡片；页面加载完成后仍会继续点击授权按钮。
- 新账号在官方授权前会检查 `/backend-api/me` 的手机号绑定状态。未绑定手机号的账号会直接失败并提示「未绑定手机号，无法登录 Codex」，不会继续打开 OAuth；结果卡片显示手机号检查项。
- 保留 0.3.15 的本机加密登录凭据库与「已保存的登录凭据」查看、0.3.14 的账号详情「打开浏览器环境」、0.3.13 的已保存账号仅登录环境，以及周额度相关修复。
- 密码和 TOTP 密钥通过 Windows DPAPI 加密保存，不写入公开仓库、日志或工作区 `localStorage`；年龄验证需本人在 Persona 完成，脚本只检测并提示。

- Windows 下载 CapySwitch-Setup-0.3.17.exe。保留定制更新源、额度排序、Token 统计和可选手机接力。
- Android 下载 CapySwitch-Android-0.3.17.apk，支持 Android 8 及以上。已安装 0.2.0 可直接点首页「更新」。0.1.0 请手动覆盖安装一次。无需先卸载。
- 发送前可查看缩略图、放大或移除图片，单条消息最多 6 张，需同时升级电脑端。表格按行展示，视频播放和另存并排显示。
- Android 保留视频按需播放与签名校验。部署手机接力需自行配置 HTTPS 中继。

[手机接力部署](https://github.com/xioahuihui-1024/CodexAuth/blob/main/mobile/README.md) · [Android 使用说明](https://github.com/xioahuihui-1024/CodexAuth/blob/main/android/README.md)

SHA256SUMS.txt 包含两个安装包的校验值。
