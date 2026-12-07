# 部署到 map.sitmc.club（LiveAtlas + 像素上应实景校园）

本仓库在 LiveAtlas 前端基础上增加了可选的「实景漫游（real scene）」**视图模式**：
在现有「平面视图 / 立体视图」的地图视图切换里增加第三个「实景漫游」入口，选中后
地图视口内直接切换为 `./campus/` 下的像素校园 3D 实景（iframe 填满地图区域），
LiveAtlas 的侧栏、地标列表等 UI 保持可用；地图左下角控件与每个地标弹窗的
「进入实景」按钮也会切到该视图，并把地标 Minecraft 坐标通过
`?x=<x>&z=<z>&name=<地标名>` 传给实景站点，进入后自动传送到对应地标开始观光。
实景站点支持**步行**与**自由飞行**（按 `F` 切换，飞行无重力但保留碰撞体积、不能穿墙；`?fly=1` 可直接以飞行进入），
不含鞘翅竞速/烟花等小游戏玩法。

- 地图站点：https://map.sitmc.club/ （Dynmap 后端，`standalone/` 与 `tiles/` 由服务器提供，本仓库只负责前端）
- 实景视图：随地图前端一起部署，静态文件在 https://map.sitmc.club/campus/ （由私有完整 campus 源目录构建/复制而来；仓库里的 `pixel-campus/` 只含代码与文档，3D 模型和地标数据保密、不入库）
- 功能默认关闭：没有在 `index.html` 配置 `realScene` 时，LiveAtlas 行为与上游完全一致。

## 目录

```text
pixel-campus/                 像素校园实景站点源码（纯静态，零依赖）
deploy/index.template.html    map.sitmc.club 线上定制版 index.html 模板（中文文案/主题/logo，保留）
deploy/site/                  构建输出（不要提交，gitignore）
preview/                      本地预览：mock Dynmap 配置 + 瓦片代理 + 端到端检查脚本
scripts/build-deploy.mjs      组装可上传目录
```

## 构建

前置：Node 18+，仓库已带 Yarn 4 离线缓存（`.yarn/cache`），无需联网安装依赖。

```powershell
cd LiveAtlas

# 1) 类型检查 + 前端构建（不要跑 `yarn build`，它还包含本机不需要的 Maven 插件打包）
node .yarn/releases/yarn-4.0.2.cjs vue-tsc --noEmit
node .yarn/releases/yarn-4.0.2.cjs vite build --out-dir dist

# 2) 组装部署目录：dist + campus + 线上定制 index.html（自动替换新 hash 资源、注入 realScene 配置）
node scripts/build-deploy.mjs --dist=dist --campus="<私有完整 campus 源目录>" --out=deploy/site
```

`build-deploy.mjs` 会：

1. 把 `dist/`（`live-atlas/assets/*` 新 hash 文件、favicons）复制到 `deploy/site/`；
2. 把私有完整 campus 源目录（排除 `offline.js`、`tools/`、`NOTES.md`）复制到 `deploy/site/campus/`；
3. 用 `deploy/index.template.html` 生成 `deploy/site/index.html`：
   - 指向本次构建的 `index-*.js` / `vendor-*.js` / `index-*.css`；
   - 同步 splash 版本号；
   - 在 `window.liveAtlasConfig` 中注入：

```js
realScene: {
    enabled: true,
    url: './campus/',
    label: '实景漫游',
    controlLabel: '实景漫游',
    markerLabel: '进入实景',
    returnLabel: '返回地图',
    newTab: false
},
```

如需打包 zip：`Compress-Archive -Path deploy/site/* -DestinationPath deploy/map.sitmc.club.zip -Force`

## 上传（上线）

`deploy/site/` 的内容上传到 `map.sitmc.club` 站点根目录（与 `standalone/`、`tiles/` 同级）：

| 上传项 | 说明 |
| --- | --- |
| `index.html` | 覆盖旧文件（新版本入口） |
| `live-atlas/assets/*` | 新增的 hash 资源；旧的 `index-*.js`/`*.css` 可保留也可删除（HTML 只引用新文件） |
| `live-atlas/favicons/*` | favicon/manifest，一般无需变化 |
| `campus/**` | 新增目录，约 52MB（体素世界分块 `.gz` + 音频 + 贴图） |

**不要覆盖/删除** 服务器上的 `standalone/`、`tiles/`（Dynmap 配置、地图瓦片、地标数据）以及其它站点文件。
若服务器不允许直接写根目录，可先上传到临时目录再移动；nginx 只需保证静态文件可访问。

### Nginx 参考

站点本身是纯静态文件，现有配置无需特殊改动，仅需确认：

- `campus/` 下的 `.gz` 文件按静态文件返回即可（前端会检测响应是否已解压：未解压时用
  `DecompressionStream('gzip')` 解压，已解压则直接使用，两种服务器行为都兼容）；
- 建议给 `/campus/` 增加缓存策略，hash 资源可长缓存：

```nginx
location /campus/ {
    try_files $uri $uri/ =404;
    # .gz 是游戏世界分块数据，不要开启 gzip_static/gzip 二次压缩
    gzip off;
    add_header Cache-Control "public, max-age=3600";
}

location /live-atlas/assets/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
}
```

> 注意：如果 nginx 配置了 `gzip on;` 并带有 `gzip_types application/gzip`，可能对 `.gz` 响应
> 追加 `Content-Encoding: gzip`，浏览器会透明解压一次，前端仍能正确处理。最稳妥是给
> `location ~* \.gz$ { gzip off; }`。

## 微信 / QQ 内置浏览器引导遮罩

站点主要在 QQ 群、微信群里分享，而这两个 App 的内置浏览器打不开、也拖不动 Leaflet 地图
（实景漫游的 WebGL 同样不行）。因此入口页内置了一层「请在浏览器中打开」的遮罩：

- 位置：`index.html`（vite 构建用）和 `deploy/index.template.html`（线上入口）里
  `browser-guard:start` … `browser-guard:end` 之间的两段（`<head>` 内一段 UA 判定 + 样式，
  `<body>` 开头一段标记 + 交互脚本）。纯内联，不依赖构建产物、不额外发请求；两处内容必须
  保持一致，改的时候整段复制过去；
- 判定：微信（含 Windows / Mac 客户端）、企业微信、QQ 客户端内置浏览器里出现
  （`MicroMessenger`、`wxwork`、UA 中的 `QQ/x.y.z`，QQ 只在手机 UA 上拦）。独立 QQ 浏览器
  UA 里只有 `MQQBrowser`，桌面浏览器和手机系统浏览器都不会被拦，也不会多一次跳转；UA 被
  改写时用 `WeixinJSBridge` / `WeixinJSBridgeReady` 兜底识别微信；
- 交互：实时显示当前地址，提供「复制链接」（优先 Clipboard API，失败退回 `execCommand`，
  再失败可长按网址手动复制）和「仍然继续访问」；点过继续后本次会话（sessionStorage）内不再
  拦截，误点也不会被困住；
- 遮罩出现时 `#splash` 隐藏、`#app` 只做 `visibility: hidden`（保留布局尺寸），点「仍然继续
  访问」后派发 `resize`，地图会重新测量尺寸。

临时开关（预览 / 排障用）：

| 方式 | 作用 |
| --- | --- |
| 链接加 `?browser-guard=on` | 强制显示（桌面截图、预览用） |
| 链接加 `?browser-guard=off` | 本次访问强制关闭 |
| 链接加 `?browser-guard=debug` | 强制显示，并把 UA / 判定结果打印在遮罩里（排查「为什么没弹」时用） |
| `window.liveAtlasConfig.ui.browserGuard = false` | 整站关闭（加在 index.html 的配置里即可） |

微信 X5 对 HTML 缓存比较顽固，换版本后没生效时先怀疑缓存：用没访问过的地址（例如加
`?v=2`）打开一次，或在「微信 → 设置 → 通用 → 存储空间 → 清理缓存」清一次。线上 nginx 建议
让入口页不过期，免得用户长期看到旧版本：

```nginx
location = /index.html {
    add_header Cache-Control "no-cache";
}
```

`vite build` 和 `build-deploy.mjs` 不需要额外配置（遮罩是内联的，构建会原样带过去）。验证方式
见下一节。

## 本地预览与验收

`preview/server.mjs` 会用本地 mock 的 Dynmap 配置 + 真实瓦片（反向代理并缓存到
`preview/cache/`）来运行 `deploy/site/`，与线上同源结构一致：

```powershell
# 终端 1
$env:PREVIEW_ROOT="deploy/site"
$env:CAMPUS_DIR="deploy/site/campus"
node preview/server.mjs        # http://127.0.0.1:8123

# 终端 2：端到端检查（headless Chrome + CDP，自动截图到 preview/shots/）
node preview/check.mjs
```

`preview/check.mjs` 覆盖：

1. 地图正常启动、42 个地标、侧栏按钮顺序为「实景漫游 → 像素上应 → 分类 → Players」；
2. 点击侧栏「实景漫游」后在地图视口内切到实景（不是弹层），iframe URL 带当前中心坐标，
   实景直接进入步行模式（无大厅），LiveAtlas 侧栏仍在、Leaflet 控件隐藏；
3. 左上「返回地图」按钮切回普通地图并保留地图位置；地标弹窗顶部「进入实景」按钮从该坐标进入；
4. 实景内按 F 切换「自由飞行」（无重力但有碰撞体积），按空格 Y 上升，再按 F 回到步行；侧栏地标列表点击可在实景内传送；
   实景 iframe 发 `pixel-campus:close` 可退出；实景模式下地图视图单选被禁用（唯一退出是返回地图）；
5. 嵌入模式下无大厅、无暂停、无模式文字/操作提示横幅、hotbar 无地图/暂停、无重复按钮，
   移动端（390x844）hotbar 贴底居中、摇杆 112px 圆形、动作键仅「跳/蹲（升/降）」两枚圆形按钮；
6. 独立访问 `campus/?place=library`、`campus/?place=library&fly=1` 深链正常，双页面无控制台错误，
   UI 中不存在鞘翅/竞速残留文案。

微信 / QQ 遮罩由 `node preview/check-browser-guard.mjs` 单独验证（同样先起
`preview/server.mjs`）：用 headless Chrome 分别以手机微信 / 电脑版微信 / QQ / 桌面浏览器 /
`?browser-guard=debug` 打开页面，断言遮罩是否出现、文案、复制与「仍然继续访问」按钮，以及
桌面 UA 下地图仍能正常启动；截图输出到 `preview/shots/browser-guard-*.png`。`check.mjs` 保持不变。

## 回滚

保留上一版 `index.html` 与 `live-atlas/assets/` 备份即可直接覆盖回滚；`campus/` 是新增目录，
回滚时删除或保留都不影响旧版地图（旧版 `index.html` 不引用它）。

## 维护

- 只改实景站点：修改 `pixel-campus/` 后重新执行构建第 2 步（或直接把 `pixel-campus/` 同步到
  服务器 `campus/`），实景页面路径不变，LiveAtlas 无需重新构建。
- 只改地图前端：重新 `vite build` + `build-deploy.mjs`，上传 `index.html` 与 `live-atlas/assets/`。
- 修改地标/深链协议：见 `pixel-campus/NOTES.md`；LiveAtlas 侧见 `README.md` 的
  “Real scene integration” 一节。
