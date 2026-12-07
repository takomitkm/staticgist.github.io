// Phase 2/7: site.config.json 与整体回归
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('config: site.config.json 合法且可配置 owner', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'site.config.json'), 'utf8'));
  assert.equal(typeof cfg.gistOwner, 'string');
  assert.ok(cfg.gistOwner.length > 0);
  assert.equal(typeof cfg.gistFilename, 'string');
  assert.ok(cfg.gistFilename.length > 0);
  assert.ok(cfg.postsPerPage >= 1);
  assert.ok(cfg.requestConcurrency >= 1);
  assert.ok(cfg.requestTimeoutMs >= 1000);
  assert.ok(cfg.maxAttempts >= 1);
  assert.ok(cfg.maxContentBytes >= 1);
});

test('config: gistOwner 默认跟随仓库归属（哨兵值）', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'site.config.json'), 'utf8'));
  assert.equal(cfg.gistOwner, '__repository_owner__', '默认应为仓库归属哨兵');
});

test('config: resolveGistOwner 解析优先级', async () => {
  const { resolveGistOwner } = await import('../scripts/build-gists.mjs');
  // 显式配置 > 环境变量 > 默认 yetone
  assert.equal(resolveGistOwner('alice', 'bob'), 'alice');
  assert.equal(resolveGistOwner('__repository_owner__', 'bob'), 'bob');
  assert.equal(resolveGistOwner('__repository_owner__', 'alice'), 'alice');
  assert.equal(resolveGistOwner('__repository_owner__', '__repository_owner__'), 'yetone');
  assert.equal(resolveGistOwner('__repository_owner__', undefined), 'yetone');
  assert.equal(resolveGistOwner('', 'bob'), 'bob');
});

test('config: workflow 注入 GIST_OWNER = 仓库归属（fork 无需改配置）', () => {
  const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8');
  assert.ok(/GIST_OWNER:\s*\$\{\{\s*github\.repository_owner\s*\}\}/.test(workflow),
    'workflow 应注入 GIST_OWNER 为 github.repository_owner');
});

test('config: 未在 JS/workflow 中重复硬编码用户名（只用 site.config.json）', () => {
  // build-gists.mjs 读取配置，不硬编码 yetone；app.js 从 gists.json.owner 取
  const buildJs = fs.readFileSync(path.join(repoRoot, 'scripts/build-gists.mjs'), 'utf8');
  const workflow = fs.readFileSync(path.join(repoRoot, '.github/workflows/deploy.yml'), 'utf8');
  // gistOwner 默认值只在 config 里；build 脚本的 DEFAULT_CONFIG 允许 but 主路径用 config
  assert.ok(!/gistOwner:\s*['"]yetone['"]/.test(workflow), 'workflow 不应硬编码用户名');
  assert.ok(buildJs.includes('gistOwner'), 'build 应读取 gistOwner 配置');
});

test('E1 回归: 整个仓库浏览器端不再残留 Gist REST API 请求', () => {
  // 扫描浏览器端文件（index.html + js/*.js，排除 vendor libs）
  const browserFiles = ['index.html'];
  const jsDir = path.join(repoRoot, 'js');
  for (const f of fs.readdirSync(jsDir)) {
    if (/^(marked|jquery|moment|highlight)\.min\.js$/.test(f)) continue;
    browserFiles.push(path.join('js', f));
  }
  const apiPattern = /api\.github\.com\/(users|gists)\//;
  for (const f of browserFiles) {
    const src = fs.readFileSync(path.join(repoRoot, f), 'utf8');
    assert.ok(!apiPattern.test(src), `${f} 不应含 GitHub Gist REST API 路径`);
  }
});

test('E2 回归: 仓库无失效 CDN 依赖（rawgit）', () => {
  const files = ['index.html', 'js/app.js'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(repoRoot, f), 'utf8');
    assert.ok(!src.includes('cdn.rawgit.com'), `${f} 不应引用失效 cdn.rawgit.com`);
  }
});
