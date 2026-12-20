# 大湾鸡桌宠 Android 版

Android 8.0 及以上。应用包名为 `com.dsh.pet.dawanji`。[发布页](https://github.com/KindLittleTurtle/dawanji-desktop-pet/releases/latest)提供已签名的通用 APK，无需选择处理器架构。

## 手机使用

1. 打开应用，选择跳跳公主、云朵或两只一起。点击预览中的角色可以摸头，长按可以打开动作图鉴。
2. 点「启动桌宠」，在系统设置中允许「大湾鸡桌宠」显示在其他应用上层。返回应用。允许通知后可以从通知栏收起桌宠。
3. 回到手机主屏幕。轻点摸头，连点摸两下，按住拖动换位置，松开后会说话。轻点气泡可提前关闭。
4. 长按桌宠或点应用图标打开控制台。进入控制台时悬浮角色暂时隐藏，返回主屏幕后重新出现。可调大小，分别开关随机漫游、自主动作和互动气泡。找不到角色时可点「重置位置」再返回主屏幕。
5. 点「收起桌宠」停止服务。关闭服务或重启手机后需手动启动。

## 对话与更新

- 点「检查角色更新」查看角色包，再点「应用角色包」更新设定、伙伴关系、离线气泡和有变动的动作素材。新增角色也会进入图鉴和聊天。在安卓端手动检查角色更新时，应用会直接访问本项目的 GitHub 发布记录并获取角色清单。确认应用后按需下载图片和动作数据，缓存于应用数据目录。GitHub 可收到 IP 地址、请求时间、客户端标识及请求的文件名。此功能不会上传本地角色文件、偏好、聊天或 AI 密钥，不使用应用更新镜像。启动时角色包不可用会自动加载内置角色。

- 「跳跳单聊」「云朵单聊」分别打开一对一聊天。「一起聊」每轮打乱角色发言顺序，偶尔有两位同时生成回复，先完成的先发。每位角色每轮回复一次。聊天对象独立于悬浮角色的显示开关，各窗口单独保存当前会话。聊天标题旁的角色会展示模型选中的动作。
- 在控制台下方点「检查更新」。也可以开启「启动时检查更新」，默认关闭，自动检查每天最多一次。检查时通过 HTTPS 请求项目的 GitHub 公开发布列表。GitHub 会收到 IP 地址、应用版本和请求时间等网络信息，不会收到密钥、对话或角色位置。
- 仅检查最近 30 条发布记录中带有匹配通用 APK 的正式版本。点「下载更新」后从 GitHub 下载到应用缓存，检查大小、GitHub 提供的 SHA-256、包名、版本号和当前安装包签名。校验通过后可按系统提示允许本应用发起安装并确认升级。日常使用和检查更新都无需授予安装权限。
- 同版本覆盖测试不会触发升级提醒。1.1.5 的 APK 使用同名 `.apk.sha256` 附件校验，后续版本统一列入 SHA256SUMS.txt。

## AI 与隐私

- 打开「AI 接口」→「快速连接 DeepSeek Flash」，只在手机上填写 API Key，点「测试并启用」。使用 [DeepSeek 官方接口](https://api-docs.deepseek.com/zh-cn/) 和 `deepseek-flash` 模型。测试仅发送一条固定 JSON 格式的简短请求，验证流式回复成功后才保存。测试和后续使用可能产生费用。
- 只允许沿用同一官方服务的已保存密钥。摸头、拖动与连接测试关闭思考模式。聊天使用服务的默认思考设置。
- 默认离线，未配置 AI 时可使用本地角色动画、摸头、拖动和气泡。应用不申请相机、录音、定位、读屏或文件权限，没有广告或分析服务。检查更新和下载新版时会连接 GitHub。
- 选填兼容 Chat Completions 的 HTTPS 基础地址（包括服务商规定的版本路径，例如 `https://example.com/v1`）、模型和密钥。程序自动追加 `/chat/completions`。要求服务支持流式输出和提示词指定的 JSON 回复。暂不支持桌面端 Responses、附件、日程、联网工具及角色自主对聊。
- 启用 AI 后，聊天会把角色设定及本次对话的近期消息发送给指定服务，后一位角色的请求包含前一位的回复。开启气泡时，摸头和拖动也会发送互动描述，可能附带最近一次回应。不会发送屏幕、前台应用名或触摸坐标。请求可能计费。服务端保存和使用数据的方式取决于所选服务商。
- 会话只在内存中保留，关闭聊天窗口不会写入聊天文件。已发出的请求可能仍在处理。角色位置、开关、接口地址和模型名保存在应用私有目录。API 密钥使用 Android Keystore 中的密钥加密后保存。在「AI 接口」中点「关闭并清除」可以移除接口配置和已保存的密文。系统清除应用数据可移除全部本地设置。

## 在 Windows 上构建

使用 PowerShell 7、JDK 17 或更高版本、Node.js 22 或更高版本和 Android SDK Platform 36、Build Tools 36.0.0。首次生成跳跳精灵条需要 Python 和 Pillow，依赖见仓库的 `pets/tiaotiao/requirements.txt`。从本目录执行以下命令。

```powershell
npm.cmd ci
& 'C:\Program Files\PowerShell\7\pwsh.exe' -File .\build.ps1
```

可用 `-Sdk` 指定 SDK 目录，默认使用 ANDROID_HOME 或 `%LOCALAPPDATA%\Dawanji\android-sdk`。本地测试签名保存在 `%LOCALAPPDATA%\Dawanji\android-test-signing`，密码由当前 Windows 用户的 DPAPI 保护。覆盖安装需保留原签名。请勿把签名材料加入仓库或分发给用户。

输出为 `build/Dawanji-<版本号>-android.apk`。文件名和 versionName 统一读取当前检出的 `apps/dawanji-desktop/package.json` 的 version 字段，发布时从 main 构建。versionCode 按主版本 × 1000000 + 次版本 × 1000 + 修订号计算。构建脚本会核对签名包内的版本、APK 对齐和每个动作文件。仅在没有改动资源和共享代码时使用 `-ReuseAssets`。

## GitHub Actions 发布

主分支使用桌面版的版本号。将 `v<版本号>` 标签推送到 main 中已有的提交，即可触发 `desktop-release.yml`，并行构建六组桌面包和一个通用 APK。全部通过后统一校验并发布。只想构建时可在 main 手动运行该工作流，随后用 `desktop-promote.yml` 发布已验收产物。手动运行 `android.yml` 只构建和签名安卓包。

编译任务使用 `-Unsigned`。独立签名任务使用仓库的 Actions Secrets `ANDROID_KEYSTORE_BASE64` 和 `ANDROID_KEYSTORE_PASSWORD`，分别对应 Base64 编码的 PKCS12 签名库和密码，别名为 `pet`。工作流核对发布证书的 SHA-256 指纹，缺少签名材料或签名不一致时终止。请妥善保管原签名库，切勿放入仓库、日志或构建产物。

## 共享范围

- `pack.mjs` 调用桌面版 catalog、pose、walk、group 及 ai-runtime，从内置角色生成移动端精灵条、时间轴、侧身校正矩形、漫游参数、角色提示和离线回应。只读取项目内置资源，不读取桌面用户目录。
- Android 负责触摸识别、动作绘制、系统悬浮窗、前台通知、位置持久化和 HTTPS 请求。移动端没有嵌入 Electron。修改共享逻辑后重新打包。运行 `node verify.mjs` 可比对所有动作和时间轴，检查每帧可见区域。
- 前台服务按 [Android specialUse 文档](https://developer.android.com/develop/background-work/services/fgs/service-types#special-use) 在清单说明了用途。APK 包含仓库的 NOTICE、LICENSE 和 LICENSE-ASSETS.md。
