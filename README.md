# VEX Override Simulation Studio

**在线版：** https://kz375.github.io/voss-simulator/ （每次推送到 `main`，GitHub Actions 自动构建并发布，约 1–2 分钟）

VOSS 0.2.0 默认内置 **Override V36 with testing PID**（`public/reference/v36.v5blocks`，SHA-256 `2554ce21…`）。直接执行真实积木：PID、并行任务、机构、传感器和遥测打印。

## 0.2.0 更新

- 内置工程换成 V36；V32 和旧版程序仍在 `public/reference/`，可以导入对比。
- **拖进来就跑**：把 VEXcode 导出的 `.v5blocks` 拖到网页上就能运行；把机器人日志（Auto Viewer 导出的 JSON 或控制台文本）拖进来，就打开「Real robot」对比。
- 界面改成英文，配色和 Auto Viewer 一致。
- 新工具：
  - **Real robot**：导入真车记录，真车路线叠在场地上，逐步对比时间和误差，并可自动校准模拟器参数（驱动响应、牵引、转向打滑、升降/进料速度）。
  - **Time analysis**：完整跑一遍，显示每步用时、15 秒内能否跑完、哪些相邻步骤可以并行（AND）省时间。
  - **PID sweep**：对 `tuneTurnKp`、`tuneTurnKd`、`pidDecelK` 等变量做网格搜索，每组带随机扰动多跑几次，按得分排名，后台多线程运行。
  - **Test bench**：用程序自己的 My Blocks 跑 T1–T8（转弯、直行、1219 mm、360°、10×360° IMU、升降各层、方形连续动作、圆弧），控制台用 `#T,id,name` … `#T,id,end` 标记。
  - **60 s skills** 运行模式。
- 里程计轨迹直接用程序自己的 `poseX/poseY`（没有时用 `pidMmPerTurn` 和 `imuScale` 积分）。
- 传感器安装位置（Distance12、Distance16、Optical6、GPS14）可在 Robot setup 里填写。
- 碰撞：车身离地 25 mm；碰撞分为意外撞击 / 轻碰 / 正常接触三类。
- **Loader（Match Load）**：按官方 Appendix A《Loader Specifications》重建。透明管内径 86 mm，放下时离地 82.5–365 mm，升起后顶端 583.5 mm（行程 218.5 mm）；黑色支架高 301 mm、宽 102.1 mm，顶部卡圈伸进场地 95 mm。管子和支架都有真实碰撞体（空心管、侧板、卡圈），赛件从顶部落进管内立在地上，机器人只能从管下的开口取走最下面那个。
- **投放 Match Load**：3D 视图左上角的 **Match loads**：选 Loader，投 Pin / Cup / Pin 套 Cup，或升降 Loader。运行前点击会进计划（0 s 就位），运行中点击在当前时间投入，并记进这次运行。计划在 **Field setup → Match loads** 里编辑（时间、Loader、类型）。库存按手册：Skills 3 红黄 Pin、4 蓝黄 Pin、7 Cup，只用红方 Loader；Match 每方 10 Cup、10 本方 Pin、1 黄黄 Pin。
- **规则检查**：Collisions 面板顶部列出 SG11（Match 只能在手控阶段、只能用本方 Loader 投放和升降；只有本方机器人能取）、RSC2（Skills 只用红方 Loader）、SG1（开局车身压到 Load Zone）以及库存不足。Load Zone 胶带按 Tape Line 图重画。
- 代码结构：`src/app/useStudio.ts`（状态和操作）、`src/app/App.tsx`（布局）、`src/app/panels.tsx` 与 `src/app/tools.tsx`（各面板）、`src/core/`（仿真核心，新增 `timing.ts`、`testbench.ts`、`realrun.ts`、`jobs.ts`）。
- `e2e/` 浏览器测试已改成英文界面，CI 里会跑（`e2e` 任务），也会打包离线单文件版并在断网状态下打开测试。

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
