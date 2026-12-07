# Override V32 本地仿真交付报告

版本 **VOSS 0.1.0**，2026-11-23。应用从本机网页执行最新找到的 V32 Blocks 快照，提供 3D 视口、15 秒竞赛、完整诊断、Driver、遥测、回放、版本比较与批量运行。V1.0 精度验收仍需生成 Python、真实机器人和现场数据。各阶段进展见 [开发状态](../DEVELOPMENT_STATUS.md)。

## 0.1.1 网页更新

网页初次启动使用 Match 实体物理和首个 Stack 验证起点。原有相对路线仍用于路线诊断，隐藏实体物件。实体场地在升降时扫掠滑架和夹爪碰撞体，遇到固定物体时约束行程。以下相对路线结果仍以原诊断起点生成。

## 架构与数据

- VEXcode V5 Blocks 2.x 文件是 JSON 封套，`workspace` 内装 Blockly XML。导入识别 My Blocks、实际设备、变量 ID、参数关联、停用块和阶段事件。受限 Python 使用 AST 降为仿真指令，允许指定虚拟设备、事件、函数和命令子集。
- Source 执行加载积木中的 DrivePID、TurnPID、ArcPath、并行和机构控制，采用虚拟 V5 硬件反馈。独立 Reference 根据 PDF 构建，台架可分别执行直线、倒车、转向、10″ 连续圆弧和 7″ 非法半径。实验参数覆盖只存在于仿真运行。
- 控制运行、地面运动和渲染独立。200 Hz 固定步长使相同配置的结果与渲染分帧无关。Normal 按约 25 ms、CrazyMode 按约 15 ms 的循环估计。VEX 固件线程先后顺序、启动校准时长和调度延迟需要实机验证。
- Rapier 使用刚体和冲量驱动。电机目标通过速度或电压模型变为轮速。物理距离使用 155.6 mm/圈，控制和里程计使用 150 mm/圈。物理轮距 317.5 mm、代码弧线轮距 377 mm 和转向阻力独立。Encoder 读取虚拟电机旋转状态。地面轨迹来自 Rapier 刚体，独立里程计从 Encoder 和 Inertial 反馈积分。
- 3D 视口根据 Appendix A 绘制 3566.4 mm 可移动场地内宽、地砖、围栏、九个 Goal、四个 Loader 和四个 Toggle。灰色泡棉提供接缝和细纹，围栏为拉丝金属及半透明面板，赛件以模塑高度、尺寸和圆口从参数化网格构建。GLB 作为可换外观。
- 机器人的铝槽框架、前端双层链条和带辐条导轮参照 `IMG_2878.MOV` 和 `IMG_2887 2.MOV` 建模。底盘尺寸、轮距、轴距和轮径来自 PDF，桅杆高度和小部件位置来自视频比例估计。四个驱动轮、升降滑架、进料导轮读取原有电机遥测。新增外观零件采用现有简化碰撞体。
- 完整计分需要完整栈、Toggle、黄 Pin 所有权与结束接触状态。当前实验局部计分只认实际抓取、释放后进入有几何捕获条件的空 Goal，检查该有色 Pin 上半。相对布局的计分为不可用。项目使用自制几何和材质，官方页面与尺寸图用于核对。

## 源码与 PDF 审查

| 项目 | 源证据和处理 |
|---|---|
| 默认文件 | `Override V32 with testing PID.v5blocks`，VEXcode 4.68.1，文件格式 2.0.0，SHA-256 `af1463963a127bac0b83f53db8b8e3c4f7ab9a18b9ee44329af57f1b903c50ed`。本机原件和快照读取得到相同哈希 |
| 设备 | 11 台模拟电机，原始 Reverse 都为 OFF，左负右正。Inertial1 位于 21，LiftBumper 位于 H |
| 第 10 步 | 实际 DriveAndPick 把参数 4 传给 ElevatorToRun，后者选择 1.447 圈。PDF 文字写的第 3 层不用于执行 |
| Intake Driver | PDF 第 7 页总表和第 9 页按键表存在速度表述差异。Source 执行 R1 的实际积木。Auto 吐出 70% |
| 机制超时 | PDF 某些表达式未完整显示。Source 直接执行积木表达式。Reference 中机构保护时限和部分到位、故障优先级是近似 |
| CrazyMode | 正式 Auto 启用块在源中停用。实验 Crazy 通过阶段开始时间和时间戳触发源码的判断 |
| 程序覆盖 | 39 个 My Blocks、20 个已读取事件根。入口可访问集合的 7,019 个启用节点均被识别，另有 5 个禁用节点。模拟已动态执行 V32 的默认 13 步及 Driver 可达主路径。完整生成 Python 未提供，Level 4 固件等效和异常路径覆盖尚未验收 |
| Python 子集 | 支持直接函数调用、参数、变量、条件、while/range、等待、部分数学、VEX 阶段、Event 和简单 Thread 回调、虚拟电机与传感器。任意系统模块、文件、网络和未支持的语法无法由解释器执行。完整 V32 导出 Python 未实测 |

## Autonomous 结果

下表在默认相对场地、初始位姿 `(-885,-790,0°)` 执行。位置是相对 Auto 坐标，单位 mm。相对场地无官方目标交互和计分。这里的时间、故障、位姿全为模拟。理想几何终点约 `(1159,161,231.5°)`。

| 运行 | 时间 | 完成情况 | 最终模拟位置和航向 | 模拟位置和独立里程计差 |
|---|---:|---|---|---:|
| Physics Normal 竞赛 | 15.000 s | 第 11 步截止 | (1219.8, 211.4, 165.7°) | 18.0 mm |
| Physics Normal 完整 | 17.810 s | 13/13 | (1143.4, 147.2, 231.5°) | 17.2 mm |
| Physics Crazy 竞赛 | 15.000 s | 第 11 步截止 | (1204.5, 383.2, 229.6°) | 190.0 mm |
| Physics Crazy 完整 | 16.260 s | 13/13 | (1121.4, 313.3, 231.5°) | 188.7 mm |
| Kinematic Normal 完整 | 17.495 s | 13/13 | (1202.5, 159.5, 231.5°) | 43.6 mm |
| 独立 Reference Kinematic | 16.720 s | 13/13 | (1204.6, 161.9, 231.5°) | 43.7 mm |

Normal 实际积木在物理模式完成路线，完整运行内没有负结果码。Crazy 诊断加快 1.55 s，同时末端的物理–里程计偏差在当前模型中增加约 171 mm。底盘的牵引和侧滑系数待测，不能从该差值推断真实比赛运动。原始 ArcPath action 的报时和其补转如有发生时的完整时耗，应用以步骤边界和动作日志分别记录。

[可复现结果 JSON](RUN_RESULTS.json) 包含每步时间、理论距离、物理距离、累计结束时间、目标偏差、主要耗时节点、结果码、估计重叠和模拟碰撞。比较和批量面板可将不同程序与种子叠加。默认相对场地的 0 次碰撞反映该模式没有比赛物体碰撞体。

## Match 实体碰撞

从默认起点 `(-885,-790,0°)` 执行内置 V32 Normal Auto，15 秒内记录 11 次车体接触。第一次在 0.460 s 撞到 Cup c22，接触初始冲量为 0.061 N·s。车体在 0.710 s 接触 Goal G1，接触初始冲量为 1.272 N·s。15 秒截止时路线尚未完成。回放保留接触时间、部位、接触点、撞前法向车速和冲量。

V32 第一次地面抓取在第 5 步，源码请求 1.4 ft，约 426.7 mm。相对布局台架的实际物理位移约 422 mm。截图附近的估算起点在首段圆弧触碰 Goal G1，后续实际车身轨迹因接触偏离规划。Match 的车头碰撞体按敞开式取物口近似，抓取窗口使用导轮位置和车头坐标。夹爪接住嵌套 Stack 的 Cup 后，Cup 与 Pin 一同抬升和释放。默认配置在验证起点 `(-1320,0,90°)` 运行未修改的 V32 源程序，第 5 步约 6.63 s 抓起 Cup c22 和 Pin p23。该起点用来复现仿真，实车起点仍待测量。

V32 的 Match 与 Skills Auto 实体物理仿真在 0 秒让夹爪持有一颗预装 Pin。Match 按起点所在场侧估计红或蓝联盟，Skills 使用红黄 Pin。默认首抓验证中，Preload 随升降移动并在 2.440 s 被第 3 步吐出，此后按实体物理运动。Match 的 73 个场上赛件与预装 Pin 分开建模。[Match 预装规则 SG5](https://manuals.vex.com/v5/override/v2.1/game/) · [Skills 预装规则 RSC2](https://manuals.vex.com/v5/override/v2.1/skills/)

初始冲量取接触后前 35 ms 的车体水平动量变化，持续推压计入该窗口。多物体同时接触时按求解器的接触量分摊。机器人法向速度取碰撞前一物理步，并计入转动与升降。在同一围栏台架，25% 和 90% 电机指令分别测得约 370 和 1312 mm/s，初始冲量分别为 3.55 和 8.25 N·s。两次都停在围栏内。

Match 场上按 36 个 Cup 和 37 个 Pin 设置。杯口与 Goal 使用分段空心刚体，嵌套赛件能承重、翻倒或脱离。两秒静置试验最大水平位移为 0.25 mm。独立台架验证围栏、Goal、Loader、Toggle 与空走廊，另用冲量验证 Pin 能脱离 Cup。官方备用赛件套装标示总重 0.15 kg，模拟分别取 Pin 0.08 kg 和 Cup 0.07 kg。泡棉及其他接触系数、质量拆分、真实起点仍需实物标定。此模式运行单台机器人，Toggle 的物理碰撞使用固定障碍。 [官方 Match 布局](https://manuals.vex.com/v5/override/v2.1/game/) · [官方赛件套装](https://www.vexrobotics.com/276-9255.html)

## 校准与可信度

历史整程 23.49 s、6 次失败、旧版 7″ 弧线、330 mm 轮距和 (1123,100) 的估计终点均独立保存。历史 Lift 三个数据点拟合速度 **1.2996 圈/s**、截距 **0.0298 s**、训练 RMSE **0.0112 s**。Intake 两个点拟合 **2.7778 圈/s**、截距 **0.12 s**，样本数不足以独立验证。仿真默认分别使用 PDF 代表值 1.26 和 2.6 圈/s。Ratchet 接触默认 0.19 圈，可用实测替换。Bumper 状态取决于共用升降机位置。实际高度、重心、轮胎打滑、驱动摩擦、额定瓦数和准确比赛起点未知。

VEX 2.1 R10 上限 88 W。若实际安装 11 只，至少 6 只是 5.5 W 才可能满足总额定功率限制。R11 另有 55 W 子系统限制。仅软件齿轮箱设置不足以确认各电机 SKU 或实机合规。模拟电流、负载和温度是估计数值。 [赛事规则 R10/R11](https://manuals.vex.com/v5/override/v2.1/robot/)

## 测试和测量

- 第一轮运行核心检查，验证真实源哈希、符号、英尺换算、两种时间推进粒度、15 秒清理、Rapier 车墙接触、Driver、5 个独立台架和 Python 白名单。
- 第二轮使用本机 Chrome，从页面启动、打开 3D、查看配置、跑竞赛、暂停和单步、看遥测和错误、保存和重开回放、上传工程、对比、批测、重载，及运行参考台架、Driver 和 Python 片段。
- `npm test` 共 33 个核心及集成用例。解压后的网页包通过 Playwright Chrome 9/9，覆盖开局预装与首抓、俯视旋转后选点和设车头、校准残差、配置和回放导入导出、批测复现、Retina 绘制及 Match 碰撞回放。子目录下拦截外网后完成两次批量仿真。其他 Phase 20 矩阵按 [开发状态](../DEVELOPMENT_STATUS.md) 标注。
- 100 次无渲染 Physics 批量诊断约 5.0 s，平均模拟完成时间 17.901 s，P95 18.165 s，15 s 完成率 0%。默认样本只扰动模拟配置，不代表实际成功率。实际数值与最差种子见数据文件。
- TypeScript、Vite 生产构建已执行。浏览器性能采样来自本机 Chrome headless 软件 WebGL。多轮负载和视角变化下观测为约 4–15 FPS，首屏绘制样本约 0.30–3.55 s，JS 堆样本 47–120 MiB。采样覆盖多个开发构建和软件光栅环境，未验收真实 GPU 的 60 FPS 目标。标准和高画质在操作与运行时使用原生像素密度。视口停稳后分别以 1.25× 和最高 1.5× 原生密度重绘一次，受设备尺寸及像素预算约束。Chrome Retina 环境中，923 × 560 的视口实测标准档渲染为 2307 × 1400，高画质为 2769 × 1680。

## 资料与许可证

场地尺寸来自 VEX Override v2.1 Appendix A 和《Field Element Locations》《Scoring Object Locations》《Pin/Cup/Goal Specifications》标注图。VEX 官方 STEP 和视觉图未纳入仓库。外观微结构、纹理、阴影和摄影场景为自制。 [官方赛事资源](https://www.vexrobotics.com/v5/competition/vrc-current-game) · [Appendix A](https://manuals.vex.com/v5/override/v2.1/appendix-a/) · [官方产品级场地展示](https://www.vexrobotics.com/276-9250.html)

VEX API 的单位、阻塞动作和事件语义参考官方文档。调查了 PROS、LemLib、EZ-Template、VEX Auton Simulator 和 Webots 的模块边界，未将这些项目代码纳入交付。 [VEX V5 API](https://api.vex.com/v5/home/python/index.html) · [PROS](https://github.com/purduesigbots/pros) · [LemLib](https://github.com/LemLib/LemLib) · [EZ-Template](https://github.com/EZ-Robotics/EZ-Template) · [Webots](https://github.com/cyberbotics/webots)

第三方依赖由 `package-lock.json` 锁定。核心依赖 React 19.3.1、Three.js 0.187、Vite 8.3.8、Vitest 5.1.1、Lezer/Python 1.1.19 和 lucide-react 采用 MIT 或 ISC。Rapier 0.21、Playwright 1.65.1、xmldom 和 TypeScript 采用各自 npm 包提供的许可证。核验后的清单见 [第三方依赖](LICENSES.md)。

## 交付与操作

本地项目 `VEX-Override-Simulation-Studio`。双击 `Start VOSS.command`，访问 [VOSS](http://127.0.0.1:4173/)。命令行使用 `npm run build`、`npm test`、`npm run test:e2e` 和 `npm run report -- docs/RUN_RESULTS.json`。用户配置与回放保存在这个 localhost 源的 IndexedDB。完整操作见 [README](../README.md)。Git 检查点保存在本地。

后续提高可信度所需的资料是实际生成 Python、真实起点、CAD 或照片、机构几何以及带独立测量的时间与位置日志。当前模型已足以定位相对路线中耗时和反馈差异，正式比赛场地验证和完整得分需后续校准。
