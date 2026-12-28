<!--
  SPDX-FileCopyrightText: 2026 object not found
  SPDX-License-Identifier: MIT
-->

# ONF Energy 巡站 APK

Android 版直接读取 APK 内的巡站页面，启动时显示「离线样例 · 只读」。仅查看样例无需启动服务器。若只想体验网页，见[巡站快速启动](../README.md)。

## 在本机打包

准备 Node.js 24、npm、Python 3.10+、JDK 17、Android SDK Platform 35 和 Build Tools 35.0.0。确认终端能找到 `javac` 和 `keytool`，并将 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT` 设为 SDK 根目录。

在 `onf-energy-app` 根目录运行，勿在 `android/` 子目录直接执行。

~~~sh
npm ci
npm test
npm run build
python android/build_apk.py
~~~

看到签名校验通过和 `Review build:` 输出后，取用 `android/build/onf-energy-rounds-review.apk`。若提示缺少平台或工具，检查 `platforms/android-35/android.jar` 与 `build-tools/35.0.0/`。也可通过 `--platform` 传入该 JAR 文件路径、`--tools` 传入工具目录。

## 安装与核对

1. 在 Android 8.0（API 26）及以上测试机上安装 APK，使用支持现代 JavaScript 的 Android System WebView。有 ADB 时可运行 `adb install android/build/onf-energy-rounds-review.apk`。
2. 打开「ONF 储能巡站」，确认能看到只读样例和设备快照。点击 Logo 或页脚署名可查看联系方式。
3. 联机时点「连接设置」，输入可信的 HTTPS 服务源与令牌。配套服务端只在 `live` 配置允许应用内部源 `https://app.onfenergy.invalid` 跨域。这个地址只供 WebView 读取包内资源，不能填作后端。电脑本机的 HTTP 演示服务也不能直接用于 APK。
4. 切到后台再返回，在线会话会重新核验身份。提交告警时若发生中断，先查记录再操作。若系统回收了渲染进程，应用会重回只读样例，需手动重连。结束时可在连接设置中断开并清除会话。

每次构建使用独立的临时签名，无法覆盖安装另一签名的同包名 APK。卸载旧审核包会清除其本地数据。正式分发前需要持续管理签名，另行验证真机联网、处置记录和升级流程。

## 代码导航

- `AndroidManifest.xml` 定义包名 `org.onfenergy.rounds`、最低 API 26、目标 API 35，仅声明网络权限并禁止明文流量。
- `src/RoundsActivity.java` 管理 WebView、应用内资源和前后台切换，禁用文件访问与外部页面跳转，不注册原生 JavaScript 桥。
- `build_apk.py` 从 `dist/` 选取资源，排除网页 gzip 副本和 Service Worker，调用 aapt2、javac、d8、zipalign 和 apksigner 完成打包、签名与验证。
