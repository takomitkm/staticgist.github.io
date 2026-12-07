# staticgist.github.io

GitHub Pages 上的静态 Gist 博客。通过 GitHub Actions 在**构建时**拉取公开 Gist、生成静态数据快照，
部署到 GitHub Pages。访客访问站点时**不发起任何 GitHub REST API 请求**，因此不受 API 速率限制、
无需访客登录、无需任何个人凭据（PAT / OAuth / GitHub App Secret）。

> 这是 `yetone/yetone.github.io` 的重构版本：原版在浏览器端动态请求 GitHub Gist REST API，访客
> 一访问就会消耗 API 配额、且极易触发匿名速率限制。本版把数据获取移到 GitHub Actions 构建阶段。

## 工作原理

1. **构建阶段（GitHub Actions，`Deploy` workflow）**：
   - `npm run build` 调用 `scripts/build-gists.mjs`，以**匿名**方式请求
     `GET https://api.github.com/users/{gistOwner}/gists`（分页，每页 100 条），
     按过滤规则筛选文章，并用列表响应里的 `raw_url` 下载每篇正文。
   - 产出自包含的 `dist/data/gists.json`（含所有文章正文与额外文件内容），
     连同 `index.html` / `css` / `js` / `font` 组装成完整站点目录 `dist/`。
   - `npm run validate` 校验生成的 JSON schema 与内容完整性。
   - `actions/upload-pages-artifact` 上传 `dist/` 为 Pages artifact。
2. **部署阶段**：`actions/deploy-pages` 把 artifact 发布到 GitHub Pages。仅此阶段使用
   GitHub 自动提供的 `GITHUB_TOKEN`（`pages: write` + `id-token: write`）。
3. **访客访问**：浏览器只 `GET data/gists.json`（静态文件），用真实 Markdown 渲染。
   零 GitHub API 请求、零登录、零令牌。

### 过滤规则（与原站点一致）

文章需同时满足：

- `description` 非空
- 文件列表包含名为 `!.md` 的文件
- `!.md` 文件的 `language === 'Markdown'`

### 为什么不需要 PAT / Secret

- 拉取**公开** Gist 是匿名 GET，不需要认证。
- `GITHUB_TOKEN` 是 GitHub Actions 自动提供的**短期仓库级**令牌，仅用于 Pages 部署，
  不是用户提供的个人凭据。
- 全流程不引用任何 `secrets.*` / `GH_TOKEN` / OAuth / GitHub App。

## Fork 部署步骤（仅 4 步）

1. **Fork 仓库**。
2. **在仓库 `Actions` 标签页启用 GitHub Actions**（fork 默认禁用，需手动开启）。
3. **`Settings → Pages → Build and deployment source`** 选择 **GitHub Actions**。
4. **手动执行一次 `Deploy` workflow**（Actions → Deploy → Run workflow），或直接 push 触发。

**无需修改任何配置**：`gistOwner` 默认自动跟随仓库归属（`github.repository_owner`），
fork 后即为你自己的用户名。

完成后站点部署在 `https://<你的用户名>.github.io/<仓库名>/`。

> **关于 fork 的 Actions 默认禁用**：GitHub 对 fork 仓库默认禁用 Actions。首次使用需在
> `Actions` 页点击启用。此配置无需任何 Secret / Environment / 自定义变量——
> fork 不依赖原作者的任何凭据配置。

## 配置（site.config.json）

| 键 | 默认 | 说明 |
|---|---|---|
| `gistOwner` | `__repository_owner__` | Gist 所有者。**默认自动跟随仓库归属**（fork 后 = fork 者用户名，无需修改）；也可显式写死某个用户名（如 `yetone`）覆盖 |
| `gistFilename` | `!.md` | 作为文章正文的文件名 |
| `postsPerPage` | `20` | 首页分页条数 |
| `requestConcurrency` | `4` | 正文下载并发数 |
| `requestTimeoutMs` | `30000` | 单请求超时（毫秒） |
| `maxAttempts` | `3` | 失败重试次数 |
| `maxContentBytes` | `1048576` | 单文件内容上限（超过即中止构建，不静默截断） |

`gistOwner` 的解析优先级：`site.config.json` 显式值（非哨兵）> `GIST_OWNER` 环境变量
（workflow 注入 `${{ github.repository_owner }}`，即仓库归属）> 默认 `yetone`。

## 本地开发

```bash
npm ci            # 安装（仅 devDependencies，无运行时第三方依赖）
npm run build     # 拉取公开 Gist 并生成 dist/（含 dist/data/gists.json）
npm run validate  # 校验生成数据 schema 与内容完整性
npm test          # 运行测试（node --test）
```

- `npm run build` 需要网络访问 GitHub（匿名，无需令牌）。
- 构建产物在 `dist/`，可直接用任意静态服务器预览：
  `npx serve dist`（或 `python -m http.server -d dist`）。

## 测试

测试覆盖（`test/*.test.mjs`，`node --test`）：

- **A 数据获取**：分页、空列表、过滤（desc 空 / 缺 `!.md` / 非 Markdown）、
  raw_url 失败、403/429、无效 JSON、超时重试、临时错误恢复。
- **B 静态数据**：schema、中文/特殊字符保留、换行保留、无截断、顺序、生成时间、额外文件自包含。
- **C 前端**：列表/详情模板渲染、HTML 用 srcdoc、GeoJSON 渲染服务、无浏览器端 GitHub API、
  无失效 CDN、相对路径、无 cacheAll/getPromise。
- **D Actions**：build→deploy 依赖、无 PAT/Secret、GITHUB_TOKEN 仅部署用、SHA pinning、失败不部署。
- **E 回归**：全仓无残留 Gist REST API 调用、无失效 CDN。

## 文件结构

```
site.config.json            # 站点配置（gistOwner 等）
scripts/build-gists.mjs     # 构建器：拉取 Gist、过滤、下载正文、生成 dist/
scripts/validate-gists.mjs  # 产物校验
.github/workflows/deploy.yml# 构建 + Pages 部署
dist/                       # 构建产物（git 忽略，由 Actions 生成）
js/app.js                   # 浏览器端：加载 data/gists.json 渲染（无 API 请求）
index.html                  # 页面骨架 + 模板
```

## 安全说明

- Markdown 正文是外部文本，`marked` 以 `sanitize: true` 渲染，防止 HTML 注入 / XSS。
- 额外文件中的 HTML 用 `<iframe srcdoc sandbox="allow-scripts allow-same-origin">` 隔离，
  不注入主文档；不依赖已失效的 `cdn.rawgit.com`。
- 构建器对正文/文件内容设置大小上限，超限即**中止构建**而非静默截断，避免发布不完整内容。
- 任何一篇正文下载失败都会使构建失败，**保留上一次成功的 Pages 部署**。

## 许可

MIT（见 `LICENSE`）。
