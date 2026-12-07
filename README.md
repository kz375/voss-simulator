# VEX Override Simulation Studio

**在线版：** https://kz375.github.io/voss-simulator/ （每次推送到 `main`，GitHub Actions 自动构建并发布，约 1–2 分钟）

VOSS 0.2.0 默认内置 **Override V36 with testing PID**（`public/reference/v36.v5blocks`，SHA-256 `2554ce21…`）。直接执行真实积木：PID、并行任务、机构、传感器和遥测打印。

## 0.2.0 更新

- 内置工程换成 V36；V32 和旧版程序仍在 `public/reference/`，可以导入对比。
- **拖进来就跑**：在 VEXcode 里导出 `.v5blocks`，拖到网页任意位置即可加载运行，不需要重新构建。
- 新支持的积木：陀螺仪 heading、电池电量、手柄震动、`atan2`、`repeat until`。
- 规划路线直接从 Autonomous 积木读出（PIDDrive、TurnPID、DriveAndPick、ArcPath 等），以后换新版本程序也会自动更新。
- `zAutoLog` 的结果进入控制台和时间轴；`v5_console_print` 的每一行都被记录。
- 运行结束后，底部工具栏可以 **导出遥测文本**，或 **在 Auto Viewer 中打开**（https://kz375.github.io/override-auto-viewer/），用同一套方式看路线和每步误差。
- V36 已删除 CrazyMode，所以控制模式选择只在加载 V32 程序时出现。

## 修改流程

1. 改 `src/` 里的代码，提交并推送到 `main`。
2. Actions 里的 **Build and deploy** 跑完后，刷新在线版就是新版本。`test` 任务同时跑全部单元测试（含 V36 的整段运行），结果在 Actions 日志里。
3. 只换机器人程序不用改代码：把新的 `.v5blocks` 拖进网页即可。要换成默认内置程序，替换 `public/reference/v36.v5blocks`，并更新 `src/data/v32.json` 里的 `sources.v36`。

## 在浏览器运行

在 Finder 双击 **Start VOSS.command**，或在项目目录运行：

    npm ci
    npm run dev -- --port 4173 --strictPort

打开 [本地工作台](http://127.0.0.1:4173/)。启动器在生产模式下重新构建网页。运行 `./Start\ VOSS.command --dev` 可启用开发热更新。端口被占用时启动器会寻找相邻端口，并显示实际地址。需要 Node.js 22.12 或 24 以上版本及支持 WebGL2 的浏览器。

## 使用

1. 网页默认打开 Match 实体物理场地和首个 Stack 验证起点。点击 **运行** 执行 15 秒竞赛，也可以切换到 **完整诊断**。可暂停、恢复、单步 5 ms、重置，或用 4× 加速。
2. 3D 视口有正交俯视、机器人跟随、驾驶观察、测距和图层控制。标准和高画质在运行与拖动时使用屏幕原生分辨率。镜头停稳后，标准档以 1.25 倍原生像素密度重绘，高画质以最高 1.5 倍重绘。右侧星光图标切换高画质。支持的设备会在静止透视视角补算环境遮蔽。进入 **场地设置 → 从俯视图选择** 后点击地面即可填写起点。**在俯视图设置车头** 保持起点并用点击确定车头方向。右侧旋转按钮每次转动俯视图 90°，也可在比赛布局输入角度。Esc 取消选点，Alt 点击两点测距测角。
3. **导入 VEXcode** 接受本机的 `.v5blocks`，或使用受限虚拟 VEX API 的 `.py`。导入面板显示文件哈希及兼容性。没有通过预检查的程序无法执行。
4. **Autonomous 路线** 列出解释得到的步骤、理想坐标和本次运行分析。V32 的 Match 与 Skills 实体物理开局预装一颗 Pin，夹爪升降时带动它，并在第 4 步吐料。**验证首个 Stack** 用 V32 源程序和 Match 验证起点运行，第 7 步抓到一整组时视口显示 **夹爪持有 Stack**。这里也可运行独立 PDF Reference 或圆弧、直线和转向台架。
5. **遥测** 显示仿真反馈并可与回放联动。**任务** 查看事件和资源，**控制台**查看动作结果。用当前 Block ID 设置断点。
6. **Driver 模拟** 使用原始 V32 的 Driver 事件。选择键盘、虚拟轴或 Gamepad。WASD 控制底盘，Q/E 控制升降，J/K 控制 Intake。其他按键见界面。
7. **回放库** 保存、重开和导出回放。**版本比较** 在相同配置下运行两个版本，并在视口叠加轨迹。**批量测试** 在 Worker 中执行 1 至 500 次可复现扰动。
8. **机器人配置** 保存物理参数并可挂接本地 GLB 2.0 外观。**实机校准** 导入 `turns,seconds` CSV，查看拟合残差并保存机构速度。配置和回放在当前浏览器源的 IndexedDB 保存，JSON 可以手动迁移。
9. 打开底部 **碰撞**，点击 **运行 Match 碰撞检查**，用当前程序和起点跑一轮 15 秒实体物理仿真。运行结束后，点击记录即可回到接触帧。记录显示时间、对象、机器人部位、前 35 ms 的水平冲量、撞前法向车速和接触点坐标。

## 开发和验收

    npm run check
    npm test
    npm run build
    npm run test:e2e
    npm run report -- docs/RUN_RESULTS.json
    npm run package:web -- ../VOSS-网页完整版-v0.2.0.zip --offline-html ../VOSS-v0.2.0.html

双击网页包里的 **打开 VOSS.html** 即可离线运行。也可双击 **Start VOSS.command**，使用本机 Python 3 提供 `site/` 并打开本地网址。

浏览器测试使用本机 Chrome。开发服务器与生产预览默认绑定回环地址。相对路线仅用于无场地物体的路线测试，Match/Skills 是实验碰撞布局，计分是已实现规则的局部结果。机器人材质和机构细节是根据尺寸制作的近似模型。

本版默认用 Match 实体物理和模拟验证起点 `(-1320, 0, 93°)` 跑当前比赛程序。Distance12 朝前、Distance16 朝右、Optical6 朝向 Toggle 高度均为待实测的安装假设。GPS 读取理想场地坐标，电机扭矩上限使用简化的加速模型。历史程序的诊断结果见 [中文开发报告](docs/REPORT.md) 和 [可复现结果](docs/RUN_RESULTS.json)。

## 项目文件

- `public/reference/v32.v5blocks` 是用 SHA-256 核验的比赛程序副本。
- `public/reference/v32-legacy.v5blocks` 是历史程序，可导入进行对比。
- `src/data/v32.json` 记录硬件、控制器、机构、路线、历史数据和待标定项。
- `src/core` 独立仿真、导入、物理、源执行、独立参考控制器和分析。
- `src/ui` Three.js 视口、场地和遥测。
- [阶段验收状态](DEVELOPMENT_STATUS.md) 逐项注明 Phase 0–20。
