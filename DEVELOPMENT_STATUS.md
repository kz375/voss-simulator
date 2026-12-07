# VOSS 0.1.0 阶段验收

2026-11-23，macOS arm64 本地独立工程。状态针对任务书的完整验收标准。截至此版本，核心和网站已实际运行，多项阶段仍为部分完成。

| Phase | 状态 | 代码与验收 | 剩余工作或阻塞 |
|---:|---|---|---|
| 0 初始化与调查 | COMPLETED | 12 页 PDF，V32 默认快照、锁定依赖、Git、构建和测试 | 持续跟进依赖、规则与工程版本 |
| 1 硬件数据库 | PARTIALLY COMPLETED | v32.json，11 电机、端口、方向、物理与控制常量、可编辑配置 | 实机 SKU、热与电模型校准 |
| 2 场地 | PARTIALLY COMPLETED | 官方尺寸和九个 Goal 坐标、四种相机、普通点击选起点、测量和碰撞体可视化。73 个开局赛件通过静置检查 | 精确碰撞网格、实测起点与各赛事场墙差异 |
| 3 机器人 3D | PARTIALLY COMPLETED | 实拍重建的方孔铝架、开放底盘、升降、双层链条进料和队号牌。行走轮、升降和进料导轮与电机遥测联动，支持 GLB 外观替换 | 实测桅杆与夹爪尺寸、真实 CAD、质量分布、GLB 关节绑定 |
| 4 物理与运动学 | PARTIALLY COMPLETED | 200 Hz、两种模式、独立 Encoder。分段空心 Cup 与 Goal、材料分类、接触位置与前 35 ms 水平冲量 | 摩擦和回弹实测、场上多机、Toggle 转动、与独立样本标定的全向轮模型 |
| 5 虚拟 V5 | PARTIALLY COMPLETED | Motor、Encoder、Inertial、Bumper、Timer 和 Brain 面板。实际 V32 使用的单位、等待与设备命令 | VEX 完整 API 和详细失效、噪声及延迟 |
| 6 DrivePID 与 TurnPID | PARTIALLY COMPLETED | 原始积木闭环与独立参考控制器。源日志和归一化反馈 | 逐周期同实机与生成 Python 日志核对 |
| 7 ArcPath | PARTIALLY COMPLETED | 实际 V32 含 24 mm、10″ 右弧和 278.32 mm 直线连续运行 | 完整反向组合、全部补转与故障台架用例 |
| 8 Lift、Intake、Bumper | PARTIALLY COMPLETED | 独立 Encoder，共用升降状态、位置触点、可配 Ratchet、试验抓取释放 | 实机高度、爪姿态、触点抖动、堆栈接触标定 |
| 9 AND 与调度 | PARTIALLY COMPLETED | 真实 AND、广播、等待和并发屏障。阶段退出清理已测试 | 独立实机事件时序，所有冲突及距离触发分支 |
| 10 Odometry | PARTIALLY COMPLETED | 150 mm/圈与惯性中点积分。源里程计与独立积分结果分别记录 | 高漂移、故障、噪声和延迟完整测试矩阵 |
| 11 V32 13 步 | PARTIALLY COMPLETED | 源积木 13 步、15 s 截止、Normal/Crazy 诊断与逐步报告 | 实机起点映射与官方计分验证 |
| 12 导入与 Python | PARTIALLY COMPLETED | Blocks XML IR、只读 SHA-256、问题定位、真实 V32 动态执行、受限 Python AST | 正式生成 Python、逐周期语义对比及完整固件验证 |
| 13 Driver | PARTIALLY COMPLETED | V32 Driver 入口、输入、原始电压混合、升降保护与宏逻辑；键盘测试 | 实体手柄映射与宏分支全面验收 |
| 14 遥测、调参与调试 | PARTIALLY COMPLETED | 曲线、时间轴、源日志、断点、单步和实验变量覆盖 | 逐积木 Step Into/Over、完整控制贡献和性能指标 |
| 15 规则与时间分析 | PARTIALLY COMPLETED | Ruleset 2.1 来源，几何嵌入后有色半 Pin 局部计分，逐步耗时与重叠分析 | Toggle、黄 Pin、堆叠、完整 Match/Skills/胜点、形式化依赖图 |
| 16 实机校准 | PARTIALLY COMPLETED | 旧数据来源、机构线性拟合、CSV、RMSE、速度保存 | 最新实测训练与独立验证集、完整动力学拟合 |
| 17 工作台 | PARTIALLY COMPLETED | 3D、轨迹、任务、检查器与工程工具实装。中灰灯光、正交镜头和可选环境遮蔽 | 可停靠面板、位置误差审查、无障碍与全部设备解析 |
| 18 回放与批量 | PARTIALLY COMPLETED | IndexedDB、回放导出与导入、A/B、Worker 1–500 次、最差种子 | 完整物体事件轨、更多比较指标、全套分布报告 |
| 19 启动与性能 | PARTIALLY COMPLETED | macOS 启动器、代码分包、合并场景、WASM 延迟加载、资源释放、导入边界 | 60 FPS 目标、设置数据迁移、长期资源测试 |
| 20 质量验收 | PARTIALLY COMPLETED | 阶段测试、真实文件验收、浏览器实际操作和中文报告 | 剩余阶段的完整测试矩阵与最终 V1.0 独立 QA |

## 继续开发的输入

V32 生成 Python、真实 V32 起点、各口电机 SKU、V32 CAD 或多角度照片、各层 Claw 高度、独立距离/航向/时间序列、Ratchet 接触实测。内置场地展示使用官方绘图内宽和尺寸，官方 STEP 可从 VEX 下载。
