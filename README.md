# staticgist.github.io

GitHub Pages 上的静态 Gist 博客。通过 GitHub Actions 在**构建时**拉取公开 Gist、生成静态数据快照，
部署到 GitHub Pages。访客访问站点时**不发起任何 GitHub REST API 请求**，因此不受 API 速率限制、
无需访客登录、无需任何个人凭据（PAT / OAuth / GitHub App Secret）。

## Fork 部署步骤（仅 4 步，无需改任何配置）

1. **Fork 仓库**。
2. **在仓库 `Actions` 标签页启用 GitHub Actions**（fork 默认禁用，需手动开启）。
3. **`Settings → Pages → Build and deployment source`** 选择 **GitHub Actions**。
4. **手动执行一次 `Deploy` workflow**（Actions → Deploy → Run workflow），或直接 push 触发。

- **无需修改任何配置**：`gistOwner` 默认自动跟随仓库归属（`github.repository_owner`），
  fork 后即为你自己的用户名。若想强制指定某个用户，改 `site.config.json` 的 `gistOwner`
  为对应用户名即可（覆盖仓库归属）。
- 完成后站点部署在 `https://<你的用户名>.github.io/<仓库名>/`。
- 此配置无需任何 Secret / Environment / 自定义变量，fork 不依赖原作者的任何凭据配置。
- 拉取**公开** Gist 是匿名请求，不需要认证；`GITHUB_TOKEN` 是 Actions 自动提供的
  短期仓库级令牌，仅用于 Pages 部署。


## 为什么做这个
用的便宜梯子GitHub api限制永远没解开过，很不爽
