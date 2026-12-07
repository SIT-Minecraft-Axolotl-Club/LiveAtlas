# LiveAtlas · 上应大 Minecraft 社特别版

> 基于 [JLyne/LiveAtlas](https://github.com/JLyne/LiveAtlas) 的定制分支，线上站点：**https://map.sitmc.club**

这是**上海应用技术大学 Minecraft 六角恐龙社（SIT-Minecraft）**维护的 LiveAtlas 分支。
在保留上游「Dynmap / Squaremap / Pl3xmap / Overviewer 现代前端」能力的基础上，加入了像素校园
**实景漫游**、2D ↔ 3D 联动、微信/QQ 内置浏览器引导遮罩，以及配套的实景资源导出流程。

| 入口 | 地址 |
| --- | --- |
| 2D / 3D 地图 | https://map.sitmc.club/ |
| 实景漫游（独立访问） | https://map.sitmc.club/campus/ |
| 实景资源导出器 | https://github.com/SIT-Minecraft-Axolotl-Club/Campus-Export |
| 上游项目 | https://github.com/JLyne/LiveAtlas |

> 仓库里的 `pixel-campus/` 只包含实景**运行时**（Three.js 行走/飞行、地图、传送）。
> 3D 校园模型、地标坐标等保密数据不入库（见 `.gitignore`），由 Campus-Export 从存档烘焙后单独部署。

## 和上游的差异

| 能力 | 上游 LiveAtlas | 本分支 |
| --- | --- | --- |
| 地图视图 | 平面 / 立体 | **+ 实景漫游**（iframe 占满地图视口，不进弹层） |
| 实景入口 | — | 侧栏按钮、地标弹窗「进入实景」、右键菜单「进入实景」 |
| 2D ↔ 3D 联动 | — | `M` 键双向切换；返回时 2D 地图居中到最新 3D 坐标 |
| 右键空降 | — | `exact=1&fly=1` 在点击坐标上空安全飞行（碰撞校验，越界回退到最近地标） |
| 移动端 | 基础适配 | 实景横屏门禁、触屏摇杆 / 动作键、双击跳跃键起飞 |
| 微信 / QQ 打开 | 直接进地图（WebView 里拖不动、WebGL 失败） | **引导遮罩**：显示「请在浏览器中打开」，可复制链接或继续访问 |
| 实景数据 | — | 由 [Campus-Export](https://github.com/SIT-Minecraft-Axolotl-Club/Campus-Export) 烘焙成 `assets/world` + 地标 + 落点 |
| 部署 | 任意静态托管 | 组合部署：`index.html` + `live-atlas/` + `campus/`（见 [DEPLOY.md](DEPLOY.md)） |

## 目录

```text
src/                      Vue 3 + TypeScript 地图前端
  util/realScene.ts       realScene 配置、URL/路由、postMessage 协议
  components/map/RealSceneView.vue   实景视图（iframe、加载、返回、M 键）
pixel-campus/             实景运行时（纯静态、零依赖；数据目录不入库）
deploy/index.template.html  线上定制入口（中文文案/主题/遮罩）
scripts/build-deploy.mjs  组装可上传目录（前端 + campus + 模板）
preview/                  本地预览：mock Dynmap + 真瓦片代理 + 端到端验收脚本
DEPLOY.md                 构建、上传、回滚手册
```

## 快速开始

前置：Node 18+；仓库自带 Yarn 4 离线缓存，无需联网安装依赖。

```powershell
node .yarn/releases/yarn-4.0.2.cjs install --immutable
node .yarn/releases/yarn-4.0.2.cjs serve          # 开发服务器
```

构建部署产物（**不要用 `yarn build`**，它还包含本机不需要的 Maven 插件打包）：

```powershell
node .yarn/releases/yarn-4.0.2.cjs vite build --out-dir dist
node scripts/build-deploy.mjs --dist=dist --campus=pixel-campus --out=deploy/site
```

本地验收：

```powershell
$env:PREVIEW_ROOT="deploy/site"; $env:CAMPUS_DIR="deploy/site/campus"; $env:PORT="8123"
node preview/server.mjs        # 另一个终端：
node preview/check.mjs               # 地图 + 实景联动（headless Chrome）
node preview/check-browser-guard.mjs # 微信/QQ 遮罩
```

完整说明见 [DEPLOY.md](DEPLOY.md)。

## 实景视图配置

在 `index.html`（或 `deploy/index.template.html`）的 `window.liveAtlasConfig` 里加 `realScene`，
不配置时行为与上游完全一致：

```js
realScene: {
    enabled: true,
    url: './campus/',
    label: '实景漫游',
    controlLabel: '实景漫游',
    markerLabel: '进入实景',
    returnLabel: '返回地图'
}
```

深链参数：`?x=&z=&name=`（最近地标）、`?exact=1&fly=1`（上空精准飞行）、`?embed=1`（iframe 内嵌）。
嵌入协议：实景 → 宿主 `pixel-campus:ready / position / close`；宿主 → 实景 `pixel-campus:enter`。
细节见 [`pixel-campus/NOTES.md`](pixel-campus/NOTES.md)。

## 换一张实景地图

实景数据（体素世界、材质图集、地标、步行落点）由独立仓库 **Campus-Export** 从 Java 存档烘焙：

1. 打开 Campus-Export 的 exe（或源码跑 `python app.py`），上传世界 zip，框选范围，粘贴 Dynmap 的
   `marker_*.json`，生成 `*-campus-assets.zip`；
2. 解压，把 `assets/` 覆盖到 `pixel-campus/assets/`（线上直接覆盖 `campus/assets/`）；
3. `node scripts/build-deploy.mjs ...` 重新打包；
4. 上传 `index.html` + `campus/**`（前端没改就不用动 `live-atlas/assets/`）。

工具用法与版本支持（1.18–26.3 存档、内置 26.3 材质）见 Campus-Export 的 README。

## 微信 / QQ 内置浏览器遮罩

入口页内置一层「请在浏览器中打开」的遮罩（`index.html` 与 `deploy/index.template.html` 各一段，
`browser-guard:start` … `browser-guard:end`，纯内联、不额外发请求）：

- 判定：微信（含 Windows/Mac 客户端）、企业微信、QQ 客户端内置浏览器；UA 被改写时用
  `WeixinJSBridge` 兜底。桌面浏览器与手机系统浏览器不受影响，也不会多一次跳转；
- 交互：显示当前地址、复制链接（Clipboard API → `execCommand` → 长按手动复制）、
  「仍然继续访问」（本会话不再拦）；
- 开关：`?browser-guard=on|off|debug`，或 `window.liveAtlasConfig.ui.browserGuard = false`；
- 验证：`node preview/check-browser-guard.mjs`。

## 支持的后端与浏览器

- 地图后端：Dynmap（本站使用）、Squaremap、Pl3xmap、Overviewer，能力差异见
  [上游 wiki](https://github.com/JLyne/LiveAtlas/wiki/Supported-Maps-and-Features)；
- 浏览器：Chrome 66+ / Edge 80+ / Firefox 60+ / Opera 53+ / Safari 11.1+（不支持 IE）。
  实景视图需要 WebGL2。

## 许可与数据

- 代码沿用上游 **Apache-2.0**，版权归 [James Lyne](https://github.com/JLyne) 及贡献者；
  本分支的定制部分同样以 Apache-2.0 发布。
- `pixel-campus/` 的运行时来自社团自己的「像素上应」工程；3D 模型、地标坐标、校园总平面图
  等数据**不在本仓库**，部署时从私有目录构建。
- 上游支持渠道见 [JLyne/LiveAtlas](https://github.com/JLyne/LiveAtlas)；
  本分支的问题请提到本仓库的 issue。
