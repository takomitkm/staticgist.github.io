fork cuz i was banned by gh api limit.


你需要重构 takomitkm/yetone.github.io，将当前浏览器端动态请求 GitHub Gist REST API 的架构，改为 GitHub Actions 构建时获取公开 Gist、生成静态数据，然后部署到 GitHub Pages。

仓库：
https://github.com/takomitkm/yetone.github.io

核心目标：
1. 访客访问博客时绝对不需要请求 GitHub REST API。
2. 不需要访客登录 GitHub。
3. 不需要用户提供 PAT、OAuth Token、GitHub App Secret 或其他个人凭据。
4. Fork 后可以使用自己的公开 Gist 部署。
5. 保留现有博客的主要展示和路由功能。
6. 通过 GitHub Actions 定期更新 Gist 快照。

注意：不要只写设计文档，必须完成实现、测试和 CI 工作流。

========================================
PHASE 1: 审计现有实现
========================================

先完整阅读：

- index.html
- js/app.js
- js/lighthouse.js
- js/shani.js
- css/app.css
- 其他相关资源

记录现有功能和数据依赖。

尤其分析：

1. 首页如何获取 Gist 列表。
2. 文章详情如何获取 Gist 内容。
3. 当前的 Gist 过滤逻辑。
4. localStorage 缓存逻辑。
5. cacheAll() 的预加载行为。
6. HTML / GeoJSON 等额外文件的展示逻辑。
7. hash router 的路由行为。

现有核心过滤条件：

- description 非空
- 文件列表包含名为 `!.md` 的文件
- `!.md` 文件的 language 为 Markdown

保留这些行为，除非有明确理由需要修改。

不要因为重构数据获取方式而破坏原有页面行为。

========================================
PHASE 2: 配置设计
========================================

创建一个配置文件：

site.config.json

例如：

{
  "gistOwner": "yetone",
  "gistFilename": "!.md",
  "postsPerPage": 20
}

要求：

1. Gist owner 可配置。
2. 默认值使用 yetone。
3. 不在多个 JS 文件和 workflow 中重复硬编码用户名。
4. Fork 用户只需要修改 gistOwner。
5. 不要求配置任何 Secret。
6. 不要将仓库名称、Gist 用户名和 GitHub Pages URL 混为一谈。

========================================
PHASE 3: 静态 Gist 生成器
========================================

创建：

scripts/build-gists.mjs

使用 Node.js 原生 fetch 和文件系统 API 即可。
尽量不要引入不必要的第三方依赖。

数据源：

GET https://api.github.com/users/{username}/gists?per_page=100&page=1

不提供 Authorization Header。

必须支持分页：

- 每页最多请求 100 条。
- 正确读取全部分页。
- 处理空页。
- 避免无限循环。
- 不得只读取第一页后假设所有 Gist 已经获取。

对每个 Gist：

1. 读取 description。
2. 读取 id。
3. 读取 created_at 和 updated_at。
4. 读取 html_url。
5. 读取 files。
6. 按照原来的规则过滤。
7. 获取 `!.md` 文件的 raw_url。
8. 下载 Markdown 正文。

重要：

不要为了获取每篇文章的正文而调用：

GET /gists/{id}

使用列表响应中的 raw_url 下载正文。

这样整个构建通常只需要一次 Gist REST API 列表请求，而不是一篇文章一次 API 请求。

文件请求需要：

- 有限并发，例如 4～6 个。
- 超时控制。
- 对临时网络错误实施有限重试。
- 检查 HTTP 状态码。
- 对异常 JSON、无效响应给出可诊断的错误。
- 不能将失败请求当成空文章。
- 不能在请求失败时生成不完整的数据并覆盖正常部署。

特别处理：

如果 Markdown raw 文件获取失败，应该让构建失败，避免将不完整博客发布上线。

如果用户确实没有任何符合条件的 Gist，可以生成合法的空列表，但需要区分合法空结果与 API 请求失败。

生成文件：

dist/data/gists.json

建议结构：

{
  "schemaVersion": 1,
  "generatedAt": "...",
  "owner": "yetone",
  "posts": [
    {
      "id": "...",
      "title": "...",
      "description": "...",
      "createdAt": "...",
      "updatedAt": "...",
      "htmlUrl": "...",
      "content": "...",
      "files": {}
    }
  ]
}

字段可以根据现有模板合理调整，但需要稳定、可版本化。

文章顺序应与原 Gist 列表一致。

不要在构建过程中丢失特殊字符、中文、换行符和 Markdown 内容。

对于超大文件，设置合理的内容大小限制并明确报告，不得静默截断正文。

========================================
PHASE 4: 静态数据消费
========================================

重构 js/app.js。

核心改变：

彻底删除浏览器端对以下 API 的直接依赖：

- /users/{username}/gists
- /gists/{id}

浏览器启动时：

GET ./data/gists.json

然后直接使用静态数据渲染首页。

文章详情：

直接从已经获取的静态数据中查找文章。

不要再请求 GitHub API。

删除不再需要的 cacheAll() 及其逐篇预加载 API 请求逻辑。

重新评估 localStorage 缓存：

如果静态 JSON 已经足够小，不要为了保留旧代码而继续维持复杂缓存。

确保相对路径适用于：

- https://username.github.io/
- https://username.github.io/repository/

不要硬编码站点根目录路径 `/data/gists.json`。

保留：

- 原有首页展示。
- 文章标题。
- 发布时间。
- Markdown 渲染。
- 文章 hash 路由。
- 额外文件的展示能力（合理情况下保留原有预览，避免继续依赖已经失效的 CDN）。
- 浏览器前进、后退行为。

注意：

Gist Markdown 是外部文本数据，检查 HTML 注入和 XSS 风险。不能因为改成静态 JSON 就忽略内容渲染安全性。

========================================
PHASE 5: GitHub Actions
========================================

创建：

.github/workflows/deploy.yml

工作流支持：

1. push 到默认分支时构建部署。
2. 定期自动更新 Gist 快照。
3. workflow_dispatch 手动触发。

建议每日定时更新，避免不必要的运行。

构建流程：

1. checkout。
2. 检查 Node 环境。
3. 执行 scripts/build-gists.mjs。
4. 检查生成的数据格式。
5. 上传 GitHub Pages artifact。
6. 部署 GitHub Pages。

使用官方 GitHub Pages Actions：

- actions/configure-pages
- actions/upload-pages-artifact
- actions/deploy-pages

选择当前官方支持的版本，遵循仓库的 Action SHA pinning 规范。

使用 GitHub 自动提供的 GITHUB_TOKEN 完成 Pages 部署，设置所需的：

- pages: write
- id-token: write

构建阶段获取公开 Gist 时不要使用 GITHUB_TOKEN。

绝对禁止：

- 要求用户创建 PAT。
- 要求用户配置 GH_TOKEN。
- 要求用户创建 OAuth App。
- 要求用户创建 GitHub App。
- 在源代码中写入任何 Token。
- 通过 Actions Secret 传递个人账号凭据。

说明：

这里的 GITHUB_TOKEN 是 GitHub Actions 自动提供的短期仓库级凭据，只用于 Pages 部署，不是用户提供的 PAT。

部署过程必须有明确的 build -> deploy 依赖关系。

如果 Gist 数据获取失败：

- 构建失败。
- 不上传错误生成的 artifact。
- 不执行部署。
- 保留上一次成功的 Pages 部署。

不要把 API 失败降级成空 JSON 后继续发布。

========================================
PHASE 6: Fork 体验
========================================

更新 README.md。

明确说明：

Fork 用户只需要：

1. Fork 仓库。
2. 修改 site.config.json 的 gistOwner。
3. 在 Actions 标签页启用 GitHub Actions。
4. 在 Settings -> Pages 中将 Build and deployment source 设置为 GitHub Actions。
5. 手动执行一次 Deploy workflow，或者 push 触发。

不需要 PAT，不需要 Secrets，不需要 OAuth。

特别说明 GitHub 对 fork 仓库的 Actions 默认禁用行为，以及首次启用要求。

确保 fork 项目不依赖原作者仓库的 Secrets、Environment 或自定义变量。

========================================
PHASE 7: 测试
========================================

至少完成以下测试：

A. Gist 数据获取

- 正常获取第一页。
- 超过 100 个 Gist 的分页处理。
- 空 Gist 列表。
- 不符合过滤条件的 Gist。
- 缺失 `!.md` 文件。
- 文件 language 不为 Markdown。
- raw_url 请求失败。
- REST API 403 / 429。
- 无效 JSON。
- 网络超时。

B. 静态数据

- JSON schema 正确。
- 中文和特殊字符保留。
- Markdown 换行保留。
- 正文没有被意外截断。
- 文章顺序正确。
- 生成时间正确。

C. 前端

- 首页正常显示。
- 详情页正常显示。
- 刷新详情 URL 正常。
- 浏览器前进和后退正常。
- 没有浏览器端 GitHub API 请求。
- 没有失效 CDN 依赖。
- Pages 项目路径下静态 JSON 路径正常。

D. Actions

- build 成功。
- Pages artifact 生成。
- deploy job 成功。
- 无自定义 Secret 也能构建。
- 不会因为临时 API 错误部署空页面。

E. 回归

搜索整个仓库，确认浏览器端不再残留 Gist REST API 请求。

========================================
PHASE 8: 交付报告
========================================

完成后提供：

1. 架构变化。
2. 修改文件清单。
3. 新旧数据获取方式对比。
4. API 请求数量变化。
5. 测试结果。
6. CI 各 Job 状态。
7. Fork 部署步骤。
8. 尚存问题及限制。

不要只报告代码修改完成。

必须实际执行构建和测试。

不要声称没有执行的测试已经通过。
