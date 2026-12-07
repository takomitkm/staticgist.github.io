#!/usr/bin/env node
/**
 * build-gists.mjs
 *
 * 静态 Gist 站点构建器。
 *
 * 在构建时通过 GitHub Gist REST API（无需认证）拉取公开 Gist 列表，
 * 按过滤规则（description 非空、包含 gistFilename 文件、该文件 language === 'Markdown'）
 * 筛选出文章，下载每篇的 Markdown 正文，输出 dist/data/gists.json。
 *
 * 设计要点（对应仓库 README Phase 3）：
 *   - 只做一次 Gist 列表请求（分页），每篇文章正文用列表响应里的 raw_url 下载，
 *     不逐篇调用 GET /gists/{id}。
 *   - 有限并发（requestConcurrency）、超时、有限重试、HTTP 状态码检查、
 *     对异常响应给出可诊断错误。
 *   - 任何一篇正文下载失败 => 构建失败，不产出不完整数据。
 *   - 合法空列表与 API 失败必须区分：空列表是合法的；请求失败则非零退出。
 *   - 中文/换行/特殊字符不丢失；超大文件按 maxContentBytes 明确报错（不静默截断）。
 *
 * 用法：
 *   node scripts/build-gists.mjs [--config site.config.json] [--out dist/data/gists.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

// ---------- 参数 ----------
export function parseArgs(argv) {
  const args = { config: 'site.config.json', out: 'dist/data/gists.json' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--config' && argv[i + 1]) { args.config = argv[++i]; continue; }
    if (argv[i] === '--out' && argv[i + 1]) { args.out = argv[++i]; continue; }
  }
  return args;
}

// ---------- 配置 ----------
export const DEFAULT_CONFIG = {
  // 哨兵值：表示「使用仓库归属」（GIST_OWNER 环境变量，由 workflow 注入
  // ${{ github.repository_owner }}）。fork 后自动跟随 fork 者的用户名，
  // fork 用户无需改任何配置。若环境变量也未设置，回退 yetone。
  gistOwner: '__repository_owner__',
  gistFilename: '!.md',
  postsPerPage: 20,
  requestConcurrency: 4,
  requestTimeoutMs: 30000,
  maxAttempts: 3,
  maxContentBytes: 1048576
};

// 解析最终 gistOwner：显式配置（非哨兵） > GIST_OWNER 环境变量 > yetone
export function resolveGistOwner(configured, envOwner) {
  if (typeof configured === 'string' && configured && configured !== '__repository_owner__') {
    return configured;
  }
  if (typeof envOwner === 'string' && envOwner && envOwner !== '__repository_owner__') {
    return envOwner;
  }
  return 'yetone';
}

export function loadConfig(configPath, envOwner) {
  const abs = path.isAbsolute(configPath) ? configPath : path.resolve(repoRoot, configPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`配置文件不存在: ${abs}`);
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw new Error(`配置文件 ${abs} 不是合法 JSON: ${e.message}`);
  }
  const cfg = { ...DEFAULT_CONFIG, ...raw };
  // 解析最终 gistOwner：显式配置 > GIST_OWNER 环境变量 > yetone
  cfg.gistOwner = resolveGistOwner(cfg.gistOwner, envOwner);
  const errors = [];
  if (typeof cfg.gistOwner !== 'string' || !cfg.gistOwner.trim()) {
    errors.push('gistOwner 必须是非空字符串');
  }
  if (typeof cfg.gistFilename !== 'string' || !cfg.gistFilename.trim()) {
    errors.push('gistFilename 必须是非空字符串');
  }
  if (!Number.isInteger(cfg.postsPerPage) || cfg.postsPerPage < 1) {
    errors.push('postsPerPage 必须是 >= 1 的整数');
  }
  if (!Number.isInteger(cfg.requestConcurrency) || cfg.requestConcurrency < 1) {
    errors.push('requestConcurrency 必须是 >= 1 的整数');
  }
  if (!Number.isInteger(cfg.requestTimeoutMs) || cfg.requestTimeoutMs < 1000) {
    errors.push('requestTimeoutMs 必须是 >= 1000 的整数');
  }
  if (!Number.isInteger(cfg.maxAttempts) || cfg.maxAttempts < 1) {
    errors.push('maxAttempts 必须是 >= 1 的整数');
  }
  if (!Number.isInteger(cfg.maxContentBytes) || cfg.maxContentBytes < 1) {
    errors.push('maxContentBytes 必须是 >= 1 的整数');
  }
  if (errors.length) {
    throw new Error(`配置文件 ${abs} 无效:\n  - ${errors.join('\n  - ')}`);
  }
  return cfg;
}

// ---------- HTTP ----------
/**
 * 带超时 + 有限重试的 GET。返回解析后的 JSON 或文本。
 * 对任何失败（网络错误 / 超时 / HTTP 非 2xx / JSON 解析失败）都抛错，
 * 绝不把失败静默当成空结果。
 */
export async function fetchWithRetry(url, { timeoutMs, maxAttempts, expectJson = true }) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: expectJson ? 'application/vnd.github+json' : 'text/plain' }
      });
      if (!res.ok) {
        // 403/429 是限流，读 body 给诊断信息
        let detail = '';
        try {
          const body = await res.text();
          detail = body.slice(0, 300);
        } catch { /* 忽略 */ }
        throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}${detail ? ` — ${detail}` : ''}`);
      }
      if (expectJson) {
        try {
          return await res.json();
        } catch (e) {
          throw new Error(`响应不是合法 JSON for ${url}: ${e.message}`);
        }
      }
      return await res.text();
    } catch (e) {
      if (e.name === 'AbortError') {
        lastErr = new Error(`请求超时 (${timeoutMs}ms) for ${url}`);
      } else {
        lastErr = e;
      }
      if (attempt < maxAttempts) {
        const delay = 500 * attempt; // 线性退避
        await new Promise(r => setTimeout(r, delay));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

// ---------- Gist 列表 ----------
/**
 * 分页拉取用户的全部公开 Gist。
 * 每页 per_page=100；遇到空页即停；超过合理页数上限防无限循环。
 */
export async function fetchGistList(owner, cfg) {
  const all = [];
  const MAX_PAGES = 50; // 5000 个 Gist 上限，防死循环
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `https://api.github.com/users/${encodeURIComponent(owner)}/gists?per_page=100&page=${page}`;
    const arr = await fetchWithRetry(url, {
      timeoutMs: cfg.requestTimeoutMs,
      maxAttempts: cfg.maxAttempts,
      expectJson: true
    });
    if (!Array.isArray(arr)) {
      throw new Error(`Gist 列表响应不是数组 for ${url}`);
    }
    all.push(...arr);
    if (arr.length < 100) break; // 空页或最后一页
  }
  return all;
}

// ---------- 过滤 ----------
/**
 * 保持与原站点一致：description 非空、包含 gistFilename、该文件 language === 'Markdown'。
 * 返回满足条件的 Gist 列表（保留原始顺序）。
 */
export function filterPosts(gists, cfg) {
  const filename = cfg.gistFilename;
  return gists.filter(g => {
    if (!g || typeof g !== 'object') return false;
    if (!g.description) return false;
    const files = g.files;
    if (!files || typeof files !== 'object') return false;
    const mainFile = files[filename];
    if (!mainFile) return false;
    return mainFile.language === 'Markdown';
  });
}

// ---------- 并发下载 ----------
/**
 * 用固定并发池下载一组 URL，保持输入顺序返回结果。
 */
export async function downloadAll(items, worker, concurrency) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  }
  const workers = [];
  for (let k = 0; k < Math.min(concurrency, items.length); k++) {
    workers.push(run());
  }
  await Promise.all(workers);
  return results;
}

// ---------- 主流程 ----------
export async function main() {
  const args = parseArgs(process.argv.slice(2));
  // GIST_OWNER 环境变量由 workflow 注入 ${{ github.repository_owner }}（仓库归属）
  const cfg = loadConfig(args.config, process.env.GIST_OWNER);

  console.log(`[build-gists] 拉取 @${cfg.gistOwner} 的公开 Gist 列表...`);
  const gists = await fetchGistList(cfg.gistOwner, cfg);
  console.log(`[build-gists] 列表响应共 ${gists.length} 条 Gist`);

  const posts = filterPosts(gists, cfg);
  console.log(`[build-gists] 过滤后 ${posts.length} 篇（条件: description 非空 + ${cfg.gistFilename} 存在 + language === 'Markdown'）`);

  // 下载每篇的全部文件内容（主正文用列表响应里的 raw_url，不逐篇调 /gists/{id}）。
  // 额外文件内容也一并下载，使 dist/data/gists.json 自包含：前端展示额外文件
  // （HTML 用 srcdoc iframe、代码用代码块）不再依赖任何运行时 CDN/API 请求。
  const downloaded = await downloadAll(posts, async (g, idx) => {
    const fileEntries = Object.entries(g.files);
    const mainFile = g.files[cfg.gistFilename];
    if (!mainFile.raw_url) {
      throw new Error(`Gist ${g.id} (${g.description}) 的 ${cfg.gistFilename} 缺少 raw_url，无法下载正文`);
    }
    const contents = {};
    console.log(`[build-gists] (${idx + 1}/${posts.length}) 下载 ${g.id} (${fileEntries.length} 个文件)`);
    for (const [name, f] of fileEntries) {
      if (!f.raw_url) continue; // 列表响应里无 raw_url 的文件无法下载内容（原站点也不展示）
      const content = await fetchWithRetry(f.raw_url, {
        timeoutMs: cfg.requestTimeoutMs,
        maxAttempts: cfg.maxAttempts,
        expectJson: false
      });
      const bytes = Buffer.byteLength(content, 'utf8');
      if (bytes > cfg.maxContentBytes) {
        throw new Error(
          `Gist ${g.id} (${g.description}) 的文件 ${name} ${bytes} 字节超过上限 ${cfg.maxContentBytes} 字节；` +
          `为避免静默截断已中止构建。若确属合理内容，请调大 site.config.json 的 maxContentBytes。`
        );
      }
      contents[name] = content;
    }
    return { g, contents };
  }, cfg.requestConcurrency);

  // 组装输出（保留原列表顺序）
  const schemaVersion = 1;
  const postsOut = downloaded.map(({ g, contents }) => {
    // 额外文件：保留文件名 / language / content / raw_url，供前端展示（合理保留）
    const files = {};
    for (const [name, f] of Object.entries(g.files)) {
      if (name === cfg.gistFilename) continue;
      files[name] = {
        filename: name,
        language: f.language || null,
        rawUrl: f.raw_url || null,
        // 自包含：构建时下载的内容，前端不再请求任何 CDN/API
        content: contents[name] !== undefined ? contents[name] : null
      };
    }
    return {
      id: g.id,
      title: g.description,
      description: g.description,
      createdAt: g.created_at,
      updatedAt: g.updated_at,
      htmlUrl: g.html_url,
      content: contents[cfg.gistFilename],
      files
    };
  });

  const out = {
    schemaVersion,
    generatedAt: new Date().toISOString(),
    owner: cfg.gistOwner,
    // 前端分页所需；与 site.config.json 保持单源，构建时一并写入
    postsPerPage: cfg.postsPerPage,
    posts: postsOut
  };

  const distRoot = path.resolve(repoRoot, 'dist');
  const defaultOut = path.join(distRoot, 'data', 'gists.json');
  const outPath = path.isAbsolute(args.out) ? args.out : path.resolve(repoRoot, args.out);
  const jsonContent = JSON.stringify(out, null, 2) + '\n';

  // 组装可部署的站点目录 dist/：把静态资源与生成的 gists.json 一起放入，
  // 使 dist/ 就是 GitHub Pages artifact 根（包含 index.html / css / js / font / data）。
  // 先清空 dist/（保留目录本身），避免上次构建的陈旧文件混入。
  fs.rmSync(distRoot, { recursive: true, force: true });
  fs.mkdirSync(distRoot, { recursive: true });
  // 默认输出到 dist/data/gists.json；若 --out 指定了别处，也照写一份
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, jsonContent, 'utf8');
  if (outPath !== defaultOut) {
    fs.mkdirSync(path.dirname(defaultOut), { recursive: true });
    fs.writeFileSync(defaultOut, jsonContent, 'utf8');
  }
  const staticDirs = ['css', 'js', 'font'];
  for (const d of staticDirs) {
    const src = path.resolve(repoRoot, d);
    if (!fs.existsSync(src)) continue;
    fs.cpSync(src, path.join(distRoot, d), { recursive: true });
  }
  for (const f of ['index.html']) {
    const src = path.resolve(repoRoot, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(distRoot, f));
  }
  console.log(`[build-gists] 已写出 ${outPath}（${out.posts.length} 篇，generatedAt=${out.generatedAt}）`);
  console.log(`[build-gists] 已组装部署目录 ${distRoot}`);
  return out;
}

// 仅当作为 CLI 直接执行时运行 main（被测试 import 时则不跑）
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch(err => {
    console.error(`[build-gists] 构建失败: ${err.message}`);
    process.exit(1);
  });
}
