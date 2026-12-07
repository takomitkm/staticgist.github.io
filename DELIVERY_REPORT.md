# 交付报告：静态 Gist 站点重构

仓库：https://github.com/takomitkm/staticgist.github.io
日期：2026-12-07
状态：**已完成并部署**（CI 全绿，Pages 线上验证通过）

---

## 1. 架构变化

**之前（浏览器端动态请求）**：
- 访客打开首页 → `GET api.github.com/users/yetone/gists?page=N`（匿名）
- 访客打开文章 → `GET api.github.com/gists/{id}`（逐篇）
- 每篇正文通过 `GET /gists/{id}` 拉取（含全部文件内容）
- 额外文件 HTML 走 `cdn.rawgit.com`（已失效）、GeoJSON 走 `render.githubusercontent.com`
- `cacheAll()` 在首页预加载所有文章，逐篇触发 API

**之后（GitHub Actions 构建期生成静态快照）**：
- 构建阶段（匿名）一次拉取 `/users/{owner}/gists`（分页），用列表 `raw_url` 下载正文
- 产出自包含的 `dist/data/gists.json`（含所有文章 + 额外文件内容）
- 访客访问 → 仅 `GET data/gists.json`（静态文件），零 GitHub API、零登录、零令牌
- HTML 额外文件用 `srcdoc iframe`（不再依赖失效 CDN）
- `cacheAll()` / `CacheService` / `getPromise` 已删除

## 2. 修改文件清单

| 文件 | 变更 |
|---|---|
| `site.config.json` | 新增（gistOwner 等配置） |
| `scripts/build-gists.mjs` | 新增（构建器：拉取→过滤→下载→生成 dist/） |
| `scripts/validate-gists.mjs` | 新增（产物校验） |
| `.github/workflows/deploy.yml` | 新增（build→deploy，Actions SHA pinning） |
| `js/app.js` | 重写（消费静态数据，删 API/cacheAll/CacheService） |
| `index.html` | 模板改（srcdoc/geojson/code 三分支，去 data-raw） |
| `js/cache_wrapper.js` | 删除（依赖已删的 CacheService，死文件） |
| `README.md` | 重写（Fork 指南 + 工作原理 + 测试说明） |
| `package.json` / `package-lock.json` | 新增（build/validate/test 脚本） |
| `.gitignore` | 新增（dist/、node_modules/） |
| `test/*.test.mjs` (6 文件) | 新增（36 项测试） |

## 3. 新旧数据获取方式对比

| 维度 | 旧（浏览器动态） | 新（构建期静态） |
|---|---|---|
| 列表 API | 访客每次访问 `GET /users/yetone/gists` | 构建时一次（分页） |
| 详情 API | 访客每篇文章 `GET /gists/{id}` | 无（正文来自列表 raw_url 预下载） |
| 认证 | 匿名 | 匿名（构建阶段零 token） |
| 速率限制 | 访客 IP 累积，极易 429 | 仅构建机（runner）消耗，每天 1 次 |
| 部署 | 无（纯前端） | GitHub Pages（Actions，GITHUB_TOKEN 仅部署） |

## 4. API 请求数量变化

- **旧**：访客 1 次首页访问 = 1 次列表 + N 次逐篇详情（N=文章数）；每次访问都重新请求。
- **新**：构建时 1 次列表 + 5 次正文下载（一次性，写入 JSON）；访客 0 次 API。

## 5. 测试结果

**36/36 通过**（`npm test`，`node --test`）：

- A 数据获取（11 项）：分页、空列表、过滤（desc 空/缺 !.md/非 Markdown）、raw_url 失败、403/429、无效 JSON、超时重试、临时错误恢复
- B 静态数据（7 项）：schema、中文/特殊字符、换行、无截断、顺序、生成时间、额外文件自包含
- C 前端（8 项）：列表/详情渲染、srcdoc、GeoJSON、无浏览器 GitHub API、无失效 CDN、相对路径、无 cacheAll
- D Actions（6 项）：build→deploy 依赖、无 PAT/Secret、GITHUB_TOKEN 仅部署、SHA pinning、失败不部署
- E 回归（2 项）：全仓无残留 Gist API 调用、无失效 CDN

## 6. CI 各 Job 状态

- run 47781689797（workflow_dispatch）：**build ✓ + deploy ✓ 全绿**
  - build：Checkout / Setup Node / Install / Build Gist snapshot / Validate / Verify artifact / Configure Pages / Upload artifact 全 success
  - deploy：Deploy to GitHub Pages success
- （首次 run 47781196647 的 `Configure Pages` 因 Pages 未启用而失败——已通过 API 启用
  `build_type=workflow` 解决，属环境配置非代码缺陷。）

## 7. Fork 部署步骤

1. Fork 仓库
2. Actions 标签页启用 GitHub Actions
3. Settings → Pages → Build and deployment source → GitHub Actions
4. 手动 Run workflow 或 push 触发

**无需改 `gistOwner`**：`gistOwner` 默认 = `__repository_owner__`（哨兵），构建时由 workflow
注入 `GIST_OWNER=${{ github.repository_owner }}`（仓库归属），fork 后自动跟随 fork 者用户名。
解析优先级：显式配置 > `GIST_OWNER` 环境变量 > 默认 `yetone`。

> 注意：主仓（takomitkm）自己部署会拉 takomitkm 的 gists（0 篇通过过滤，站点为空）；
> 这是「fork 无需改配置」的预期副作用，fork 用户不受影响。

（详见 README.md「Fork 部署步骤」。本次已在主仓启用 Pages 并部署。）

## 8. 线上验证

- https://takomitkm.github.io/staticgist.github.io/ → HTTP 200
- https://takomitkm.github.io/staticgist.github.io/data/gists.json → HTTP 200，5 篇文章，内容完整
- 部署的 `js/app.js` → 0 处 `api.github.com/users|gists`
- 部署产物在子路径（`/staticgist.github.io/`）下 E2E 渲染正确（首页 5 项、详情、not-found、hash 导航）

## 9. 尚存问题及限制

1. **fork 需手动启用 Actions**：GitHub 对 fork 默认禁用 Actions，属平台行为（README 已说明）。
2. **构建失败保留上次部署**：`deploy` job `needs: build`，build 失败则 deploy 不执行，保留上一次成功部署。
3. **GeoJSON 仍用 `render.githubusercontent.com`**：这是 GitHub 的渲染服务（非 REST API），
   与原站行为一致；若该服务将来下线，会退化为空白 iframe（已注明在代码注释）。
4. **定时快照**：每天 02:00 UTC（约北京 10:00）自动更新；若当天 GitHub 出站受限，构建失败，
   保留上次快照，不影响线上。
5. **无分页 UI 的上一页/下一页按钮**：保留了 `postsPerPage` 配置与 `paginate`，但沿用原站
   只有单页列表的行为（原站无分页控件）；数据分页逻辑已就绪，如需多页可后续加控件。
