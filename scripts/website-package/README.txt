VOSS v0.1.3 · Override V32 网页完整版

双击打开 VOSS.html
1. 将 ZIP 完整解压为 VOSS-Website-v0.1.3。
2. 双击「打开 VOSS.html」，用支持 WebGL2 的浏览器打开。
3. 确认右上角显示 v0.1.3，直接点击「运行」。默认使用 Match 实体物理并预装一颗 Pin。

使用本地地址
在 macOS 双击 Start VOSS.command，启动器会使用本机 Python 3 并打开浏览器。
本地地址在启动窗口关闭后会断开。按 Ctrl+C 可以停止服务。

在终端启动
  python3 serve.py
指定端口
  python3 serve.py --port 4174

网页版文件在 site/，可用启动器提供 HTTP 服务。部署到
静态托管时使用 HTTPS，以便浏览器校验内置 V32 工程。
网页内含 3D 场地、物理引擎、内置比赛 V32 工程（982ed164）和批量仿真所用文件。解压后的
生产版可在本机离线运行，启动时使用已构建文件。浏览器需要支持 WebGL2。

V32 的 Match 和 Skills Auto 实体物理模式预装一颗 Pin。运行
「验证首个 Stack」可查看开局 Preload、第 4 步吐料和第 7 步 Stack 抓取。默认起点（−1320 mm，0 mm，93°）是模拟验证坐标。
Distance 与 Optical 的安装数据和 P0 校准数据仍待实测。

设置与回放保存在当前网页地址对应的浏览器 IndexedDB。离线 HTML 和本地地址各自保存。启动器优先使用 4173，
端口占用时会在终端显示新地址。跨地址迁移回放时可用「回放库」导出和导入 JSON。

第三方软件许可文本随包放在 licenses/。
