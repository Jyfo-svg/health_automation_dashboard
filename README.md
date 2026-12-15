# Jyfo-健康数据总览和交互式可视化面板

> **在线可视化看板**：[https://jyfo-svg.github.io/health_automation_dashboard/](https://jyfo-svg.github.io/health_automation_dashboard/)

Windows 本地采集与分析应用。主手机负责蓝牙同步，电脑通过 MuMu 模拟器 12 中登录同一账号的华为运动健康 App 读取云端看板。账号登录由用户在模拟器内完成。

## 启动

安装 Node.js 22.13 或更高版本。在解压后的项目目录打开 PowerShell，执行以下命令。

```powershell
npm ci
npm run verify
npm run build
```

运行服务前，在项目根目录的本地配置文件 `.env.health.local` 中设置 `HEALTH_DB`，指向已有且表结构完整的 SQLite 主库绝对路径。也可通过进程环境指定，两处同时设置时必须指向同一文件。缺少配置或库文件时启动会停止。服务不会在启动时回灌快照或填入演示数据。运行 `npm start` 后打开 `http://127.0.0.1:3001`。开发模式使用 `npm run dev`，浏览器访问 Vite 在终端打印的地址。生产服务使用 `dist/`，修改前端代码后需要重新构建。

## Health AI

在开发模式下另开终端运行 `npm run dev:ai`。Vite 将同源 `/api/ai` 请求转至本机 AI 服务，默认端口为 3002。AI 只读访问主库，用量记录写入独立本地账本。启用 DeepSeek 前，参照 `.env.ai.example` 在 `.env.ai.local` 配置服务端密钥。聊天会将问题、会话上下文和调用工具得到的健康信息发送给模型服务。请勿把密钥放入前端变量、快照或版本库。

## 连接 MuMu 12

1. 在主手机上打开华为运动健康，完成手环同步。在 MuMu 内安装运动健康、登录同一账号，确认能在「健康」首页手动刷新并看到数据。
2. 在「模拟器自动化配置」中设置 MuMu 安装目录、实例编号和本地 ADB 地址。默认实例为 0，地址为 `127.0.0.1:16384`。请按实际实例的 ADB 端口填写。
3. 打开「诊断」检测 ADB、MuMuManager、设备连接和 App 安装状态。选择「立即同步手环」，在「日志」查看每一步结果。已运行的模拟器会保持开启。
4. 自动采集由 Windows 任务计划程序中的唯一任务调用独立入口 `server/standalone-sync.ts`。时间以任务配置为准，服务内部不再调度。可在服务运行期间用另一个终端执行 `npm run sync:now`，它与网页和定时任务共用同一设备锁。

## 数据与分析

- 主库由 `HEALTH_DB` 指定，写连接启用 WAL。真实数据覆盖同日同表的演示行时，未观察到的字段设为空。后续真实补录按提交字段更新。运动按日期、开始时间、运动类型去重。
- 「演示数据」可以重置或清理演示行。首次初始化标记会保留，清空后重启不会自动重新填充。每个业务行的来源代表最近一次写入来源。
- 缺失观测保留为空。周以周一为起点，周/月曲线按有值的日期取均值。散点、相关系数与样本数使用当前粒度下的成对观测。分母为零或样本不足时显示「—」。
- 双周期卡片顺序为 A / B，差值为 A − B，变化率以 B 为基线。雷达按六项指标换算到 0–100，仅用于个人周期比较。饮食净盈亏为摄入减总消耗，热量缺口指标取相反数。三大营养素按每克 4 / 4 / 9 kcal 计算。
- 当前采集器读取健康首页及其详情页可见的中文节点。运动记录取可确认日期、时间和项目的可见列表项。单日详情页优先使用明确日期，没有日期标记时采用本机当天。请将 App 保持在日视图并校准本机日期。部分版本的图形或 WebView 可能不向 UIAutomator 暴露数值。
- 在「诊断」嗅探屏幕节点，或开启保存快照，在 `data/debug/` 查看原始 XML。可在 `server/collector/huaweiParser.ts` 调整标签和规则。采集不会安装辅助 APK。

## 模拟器历史回填

在项目根目录运行 `npm run sync:history -- 2026-11-22 2026-12-08`。起止日期均包含在内。命令复用 MuMu、ADB 和华为运动健康解析器，逐日核对页面日期，并在运动列表中逐条核对项目和开始时间。补采写入现有数据库，成功后导出网页快照。

可在日期后指定 `sleep heart diet steps rings workout` 中的任意项目。中断后可用同一日期范围重新运行，已完成的日期和已保存的运动明细从本地数据库识别。保留的 `--publish` 参数仅更新本地快照。

## CSV 历史回填

在项目根目录运行 `npm run import:history -- "CSV路径" [报告路径]`。默认报告在 `data/history-import-report.json`。命令校验 UTF-8 表头和每个单元格，在 SQLite 事务中按日期合并，回读全部非空值，再导出两份本地快照。重复日期的互补项可合并，同一历史字段出现两个不同值会中止并回滚。

### 存储与字段口径

- 原有四张日表和运动明细表继续接收模拟器和手动录入。新增 `daily_history(date PRIMARY KEY, payload)` 保存 CSV 每日非空值，稳定字段名、原列名及单位见 [字段映射](src/types/history.ts)。日期采用源文件本地日历日期。缺项与实测零分别保存。
- `GET /api/records` 与版本 2 快照共用 `records()`。每个日期继续提供 `workouts` 和既有日表，附加 `history` 保存历史观测。睡眠分期、评分、清醒次数、动态与静息心率、步数、摄入、营养素及全天消耗按相同口径映射。总睡眠由小时换算到最近整分钟，原始小时保留。跨午夜时间保留完整日期时间，旧接口仍提供 HH:mm。
- 真实日表已有值优先，空字段从历史补齐。混合行的 `csv_fields` 列出补入项，纯历史行来源为 `csv`。同日历史屏蔽演示数据。保留活动圆环消耗与饮食侧活动消耗两种口径，活动小时与站立小时各自独立。报告中的冲突列出两个来源供核对。
- 每日运动次数、项目和总时长没有逐次开始时间，保存在日汇总中。锻炼时长优先使用日汇总，缺少汇总时才对有完整时长的单次明细求和。各项目热量占比仅用单次明细。热量缺口按融合后的总消耗减摄入计算，CSV 的原始盈亏单列保留。
- 年度筛选和自定义范围以最新观测日为基准。时间轴补出空日期，周均、月均和相关性只使用有效观测。历史趋势中计数类用柱图，连续指标用折线，可查看有效天数及范围。部分食物仅记录热量时，饮食面板标记涉及的天数。
- `server/collector/syncRunner.ts` 将识别到的字段按日或单次运动键写入本地 SQLite。对于页面明确展示的睡眠 HRV、血氧、效率、呼吸率、中高强度活动等指标，采集器会按相应单位解析。导出在同一读事务内生成健康和骑行快照，逐文件替换。使用前确认两份文件的 `generation` 和 `exportedAt` 一致。自动 Git 推送已停用，Pages 工作流仅保留手动入口。

## 验证

`npm run verify` 在内存数据库和模拟 XML 上校验解析结果、幂等覆盖、演示数据清理、事务和分析算法。Windows 实机联调可比较日志、节点快照与同日手机记录，尤其是首次使用的 App 版本、睡眠日期归属和饮食详情页。

## 历史回填与骑行专项

使用 Node 22.13 或以上版本。在仓库根目录执行。先保存已发布的健康快照副本，作为基线供导入与验证使用。以下命令使用 PowerShell，替换两个 ZIP 路径即可。

```powershell
npm ci
New-Item -ItemType Directory -Force data | Out-Null
Invoke-WebRequest https://jyfo-svg.github.io/health_automation_dashboard/data/health-snapshot.json -OutFile data/baseline.json
$huawei = "D:\path\HUAWEI_HEALTH.zip"
$strava = "D:\path\strava.zip"
npm run import:archives -- "$huawei" "$strava" --web data/baseline.json
npm run import:archives -- "$huawei" "$strava" --web data/baseline.json --apply
npm run export:snapshot
npm run verify:cycling -- data/baseline.json
```

- 单独更新 Strava 时运行 `npm run import:archives -- "D:\path\export.zip"`，支持根目录或 strava/ 内的 activities.csv。预检通过后追加 `--apply`，再执行 `npm run export:snapshot`。相同活动 ID 跳过，同日不同活动保留。单包导入不写入健康日记录。
- 看板只显示户外跑步、力量训练和户外骑行。模拟器手动、定时及历史采集只读取自由训练（归为力量训练）和户外跑步（含跑步别名）。旧快照保留原始字段，混合项目日无法拆分的热量不分配给剩余项目。多指标分析按北京时间显示户外骑行的移动分钟、次数和公里数，遵循全局日期范围。热量达标度按有效日平均盈亏严格大于 0 kcal 计 100 分。
- 日期图表和区间滑块在触摸切换时调用浏览器振动接口。设备和浏览器须支持振动，首次交互可能在抬手时才被允许。
- 默认只读预检，输出 JSON 核对结果。健康数据以配置的主库为基线，`--web` 可额外排除线上已覆盖的日期。使用 `--existing 旧库路径` 可额外只读排除另一份数据库中的健康日期。导入目标必须与已配置的 `HEALTH_DB` 一致。保留原有 `import:history` 完整表头及同日补字段逻辑。
- 只接受包含「健康按日汇总.csv」与本版本原始 JSON 的华为 ZIP。采取整日排除。Strava 仅读取根目录或 `strava/` 下的 `activities.csv`，活动 ID 独立去重。加 `--apply` 时在同一事务内重查覆盖并写入新增记录，提交后导出双快照。基线文件仅用于核对，缺失日期不会从基线自动恢复。重复的 Strava ID 不覆盖库内现有记录。
- `npm run dev` 使用本地 API。静态预览运行 `npm run build:pages` 和 `npx --no-install vite preview --host 127.0.0.1`。骑行日期独立，默认全量。本周、本月、本季、今年以末次骑行日期为基准。点击或滑动到自定义后，可拖动左右两端。选择指标卡切换趋势，点选柱所在日期查看全部骑行。周以周一开始，仅汇总所选区间内记录。
- 发布前应成对审核健康和骑行快照，确认不存在 GPS 或其他未获准公开的内容。请勿提交 ZIP、数据库、日志、备份或本地核对报告。
