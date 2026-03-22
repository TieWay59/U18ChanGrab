# U18ChanGrab 架构说明（v1 迁移版）

## 目标

将 REF 目录中的单文件 userscript 迁移到 vite-plugin-monkey
模板中，先做到功能等价，再为后续扩展预留模块化边界。

## 技术架构

当前采用四层结构：

1. 启动层（Bootstrap）

- 文件：src/modules/bootstrap.ts
- 负责组装 UI 与下载管理器，执行一次初始化。

1. 领域层（采集 + 下载）

- 文件：src/modules/image.ts
- 文件：src/modules/download-manager.ts
- 采集层负责从页面提取原图 URL、缩略图 URL、尺寸与文件大小信息。
- 下载层负责限流、重试、进度跟踪、打包触发。

1. 基础设施层（网络 + ZIP + GM API）

- 文件：src/modules/network.ts
- 文件：src/modules/zip.ts
- 文件：src/modules/gm.ts
- 网络层封装 GM_xmlhttpRequest。
- ZIP 层封装 zip.js 写入和 File System Access 流式保存能力。
- GM 层统一导出脚本引擎 API，隔离调用入口。

1. 表现层（UI）

- 文件：src/modules/ui.ts
- 负责浮层、缩略图网格、筛选器、状态块、底部下载控制栏。

## 主要运行流程

1. 脚本启动，创建右下角托盘按钮。
2. 用户点击“原图下载”，渲染图片面板并采集页面图片。
3. 缩略图预加载完成后允许下载。
4. 下载器按限流与随机间隔拉取原图，失败重试。
5. 下载成功的文件统一打包 ZIP：

- 优先流式写盘（showSaveFilePicker + TransformStream）
- 失败回退 Blob 下载

## 面向对象（用户与场景）

主要面向：

1. 站点使用者

- 在帖子页批量抓取原图
- 按尺寸筛选需要的图片
- 控制下载速率，降低封禁风险

1. 脚本维护者/二次开发者

- 需要在现有流程中新增功能（比如命名策略、黑白名单、规则化筛选）
- 需要替换下载/打包后端（例如未来接入其他 ZIP 实现）

## 扩展建议

1. 把 ui.ts 继续拆分为

- filter-panel
- image-grid
- status-footer

1. 把下载策略抽象为接口

- RateLimiter
- RetryPolicy
- OutputWriter

1. 增加可持久化配置

- 通过 GM_setValue / GM_getValue 保存下载速率、超时、随机延迟等参数

## 兼容性说明

1. 已保留 REF 版本中的 zip.js 兼容补丁逻辑。
2. 已保留“预览禁止回退原图”约束，避免下载前产生原图流量。
3. p-throttle 优先从 @resource 动态导入，失败后才回退 CDN import。
