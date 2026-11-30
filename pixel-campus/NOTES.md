# 像素上应 · 奉贤校区（步行 + 自由飞行实景观光）

浏览器里的上海应用技术大学奉贤校区 Minecraft 体素校园，作为 https://map.sitmc.club 的
「实景漫游」视图使用（LiveAtlas iframe 内嵌，也可独立打开）。进入后默认**步行**游览：

- 步行：WASD 行走、R 疾跑、空格跳跃、Shift/C 潜行、E 开关门、V 第一/第三人称、M 校园地图传送（独立版）、Esc 暂停（独立版）。
- 自由飞行：按 **F** 在步行 ↔ 自由飞行之间切换；步行时**双击空格 / 快速连点「跳跃/上升」按钮 = 直接起飞**。飞行时无重力，但**保留实体碰撞体积（不能穿墙/穿地形）**，WASD 水平移动、空格上升、Shift/C 下降、R 加速（约 2.5 倍）、V 切换第一/第三人称；会被校园边界和高度范围（y ∈ [-40, 320]）限制并拉回。落地时会自动切回步行。飞行时隐藏步行小人。

只保留步行与自由飞行的自由观光，不含鞘翅竞速/烟花等小游戏。

## 地标深链（LiveAtlas 调用）

页面支持通过 URL 直接进入指定地标的实景，自动跳过大厅、不播放入场云降动画：

| 参数 | 说明 |
| --- | --- |
| `?place=<地标 id>` | 直接抵达该地标（id 见 `assets/landmarks.json`，如 `library`、`south-gate`、`bay-plaza`），默认步行 |
| `?x=<num>&z=<num>` | 按世界坐标取最近的地标并抵达，默认步行 |
| `?fly=1`（或 `mode=fly`） | 以自由飞行进入；可与其他参数组合，抵达地标后升至约 24 格俯瞰 |
| `?embed=1` | 嵌入模式：隐藏大厅/暂停/站外链接与页面内返回按钮，由宿主提供返回地图按钮 |
| `#place=<id>` 等 | 与查询参数等价，写在 hash 中也生效（`index.html#place=library`） |

示例：

```text
https://example.com/campus/?place=library
https://example.com/campus/?place=library&fly=1
https://example.com/campus/?x=-30&z=-271
https://example.com/campus/?place=south-gate&embed=1
https://example.com/campus/?fly=1
```

- 深链成功后会 toast 提示「已抵达 <地标名>」，并记录到本地探访簿（`localStorage` 键 `sit.visited`）。
- 参数无效/落点不可用时，独立访问回退到大厅；嵌入模式则直接用默认地标（南门）进入，不会抛出未捕获异常。
- 若页面位于 iframe 中（`window.parent !== window`），即使不带 `embed=1` 也自动进入嵌入模式。

## 嵌入通信协议（postMessage）

宿主页面（LiveAtlas）按下列协议与 iframe 通信，消息均为普通对象：

**宿主 → 校园**

```js
iframe.contentWindow.postMessage({ type: 'pixel-campus:enter', place: 'library' }, origin);
iframe.contentWindow.postMessage({ type: 'pixel-campus:enter', place: 'library', fly: true }, origin);
iframe.contentWindow.postMessage({ type: 'pixel-campus:enter', x: -30, z: -271 }, origin);
```

- `place`：地标 id（优先于坐标）。
- `x` / `z`：世界坐标，取最近地标。
- `fly`：`true` / `1` / `mode:'fly'` 时以自由飞行抵达；缺省步行。
- 若引擎已启动，则直接传送到目标地标；尚未启动时等价于深链进入。连续多条消息会依次排队执行。

**校园 → 宿主**

```js
// 请求宿主退出实景视图（页面内返回按钮在嵌入模式隐藏，协议保留）
{ type: 'pixel-campus:close' }
```

建议宿主监听 `message` 事件并校验 `event.origin` 与 `event.source === iframe.contentWindow`。

## UI 与移动端

- 视觉与 LiveAtlas 统一：深色面板（`#222/#121212`）、1px 边框、`.5rem` 圆角、2px 硬阴影、
  sans 正文 + monospace 坐标，与地图站点风格一致。
- 嵌入 LiveAtlas 时不显示大厅、不显示暂停面板、不显示「漫步校园 · 步行/飞行」模式文字与底部操作提示横幅；
  hotbar 精简为「视角 / 模式 / 开门 / 帮助 / 设置」，校园地图与暂停只在独立访问时提供。
  唯一退出方式是 LiveAtlas 左上角「返回地图」。
- 移动端按 Minecraft 基岩版布局：左下经典基岩版摇杆（半透明圆角方形底盘 + 深色方形滑块），
  右下两枚**基岩版原版贴图按钮**（跳跃/潜行，飞行时自动换成上升/下降；贴图取自官方资源包
  `textures/gui/controls/*`，位于 `assets/gui/touch/`，按下有 pressed 变体），无疾跑按钮；
  hotbar 贴屏幕底部居中，左上小地图 + 坐标；竖屏/横屏都可单手操作，适配 safe-area 且无横向滚动。
- 触屏动作键：`Space` 对应跳跃/上升，`C` 对应潜行/下降；桌面键盘 R 加速在触屏上不提供。

## 模型数据不随仓库分发

3D 体素模型、地标坐标和小地图属于保密数据，**不包含在本仓库里**（已在 `.gitignore` 中排除）：

- `assets/world/`（体素分块、高度、远景、贴图集、光照等）
- `assets/campus-map.webp`（带标注的校园总平面图）
- `assets/landmarks.json`、`assets/visit-points.json`（地标与落点坐标）

部署时请从私有部署目录（完整源）构建，例如：

```bash
node scripts/build-deploy.mjs --dist=dist --campus="<私有完整 campus 源目录>" --out=deploy/site
```

## 本地运行

- HTTP：任意静态服务器托管本目录即可（例如 `node preview/server.mjs`，见 LiveAtlas 仓库），入口 `index.html`。
- file://：直接双击 `index.html`，`boot.js` 会加载 `offline.js` 单文件包并用 blob URL 重写模块导入与资源路径。
- 修改任意源码后需要重新打包：`node tools/pack-offline.mjs`（零依赖，Node ESM）。
  打包会排除 `tools/`、`offline.js`、`ui-shots/`、`*.map`。

## 目录要点

- `app.js`：大厅/面板/深链/嵌入模式与 postMessage 入口。
- `tour.js`：观光引擎（渲染、步行碰撞、自由飞行、地图、传送、入场动画）。
- `world-render.js` / `world-stream.js` / `block-*.js`：世界数据流式加载与近景方块。
- `assets/landmarks.json`、`assets/visit-points.json`：42 处地标与安全步行落脚点（`walk` 为 `[x,y,z,dirX,dirZ]`）。
- `tools/pack-offline.mjs`：生成 `offline.js`。
- `ui-shots/`：移动端/嵌入视图验收截图（不参与部署打包）。
