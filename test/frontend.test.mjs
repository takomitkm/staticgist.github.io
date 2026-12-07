// Phase 7-C: 前端行为验证
// 用真实的 shani/marked/highlight/moment + 最小 window 环境，验证模板编译与渲染。
// 同时做静态断言：浏览器端不再请求 GitHub REST API、不再依赖失效 CDN。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function loadLibraries() {
  // 构建一个带 window 的最小沙箱，加载仓库真实的前端库
  const sandbox = { window: {}, console, setTimeout, clearTimeout };
  sandbox.global = sandbox;
  vm.createContext(sandbox);
  for (const lib of ['js/shani.js', 'js/lighthouse.js', 'js/marked.min.js', 'js/highlight.pack.js', 'js/moment.min.js']) {
    vm.runInContext(fs.readFileSync(path.join(repoRoot, lib), 'utf8'), sandbox, { filename: lib });
  }
  return sandbox;
}

function extractTemplate(id) {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const m = html.match(new RegExp(`<script type="text/template" id="${id}">([\\s\\S]*?)<\\/script>`));
  assert.ok(m, `模板 ${id} 应存在`);
  return m[1];
}

test('C1: 列表模板编译并渲染首页（含中文标题）', () => {
  const sb = loadLibraries();
  const compile = sb.window.shani.compile(extractTemplate('gist-list-tpl'));
  const html = compile({
    gists: [
      { id: 'g1', description: '嵌入 HTML', created_at: '2024-01-01T00:00:00Z' },
      { id: 'g2', description: '用 GeoJSON 画了一下山东省', created_at: '2024-02-02T00:00:00Z' }
    ],
    filename: '!.md'
  });
  assert.ok(html.includes('嵌入 HTML'), '应渲染中文标题');
  assert.ok(html.includes('g1'), '应包含文章 id');
  assert.ok(html.includes('href="#/blog/g1"'), '应生成 hash 路由链接');
});

test('C2: 详情模板渲染——HTML 额外文件走 srcdoc（无失效 CDN）', () => {
  const sb = loadLibraries();
  sb.window.marked = (s) => `<p>${s}</p>`; // 简化 marked，聚焦模板
  sb.window.moment = () => ({ format: () => 'T' });
  const compile = sb.window.shani.compile(extractTemplate('gist-detail-tpl'));
  const html = compile({
    title: '嵌入 HTML',
    content: '正文',
    created_at: '2024-01-01T00:00:00Z',
    html_url: 'https://gist.github.com/x',
    files: [
      { filename: 'index.html', language: 'HTML', raw_url: null, content: '<b>hi</b>', src: null, srcdoc: '&lt;b&gt;hi&lt;/b&gt;', kind: 'iframe' }
    ]
  });
  assert.ok(html.includes('srcdoc='), 'HTML 文件应用 srcdoc iframe');
  assert.ok(!html.includes('cdn.rawgit.com'), '不应引用失效 CDN cdn.rawgit.com');
});

test('C3: 详情模板渲染——GeoJSON 走 render.githubusercontent.com（非 REST API）', () => {
  const sb = loadLibraries();
  sb.window.marked = (s) => `<p>${s}</p>`;
  sb.window.moment = () => ({ format: () => 'T' });
  const compile = sb.window.shani.compile(extractTemplate('gist-detail-tpl'));
  const html = compile({
    title: 'Geo',
    content: '正文',
    created_at: '2024-01-01T00:00:00Z',
    html_url: 'h',
    files: [
      { filename: 'a.json', language: 'JSON', raw_url: 'https://gist.githubusercontent.com/y/r', content: '{}', src: 'https://render.githubusercontent.com/view/geojson/?url=x', srcdoc: null, kind: 'geojson' }
    ]
  });
  assert.ok(html.includes('render.githubusercontent.com'), 'GeoJSON 应用渲染服务');
});

test('C4: 浏览器端不再请求 GitHub REST API（静态断言）', () => {
  const appJs = fs.readFileSync(path.join(repoRoot, 'js/app.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  // 不得出现 /users/ 或 /gists/ 的 API 调用路径
  assert.ok(!/api\.github\.com\/users\/|api\.github\.com\/gists\//.test(appJs), 'app.js 不应有 GitHub Gist API 调用');
  assert.ok(!/api\.github\.com\/users\/|api\.github\.com\/gists\//.test(indexHtml), 'index.html 不应有 GitHub Gist API 调用');
});

test('C5: 不依赖失效 CDN（rawgit）', () => {
  const files = ['js/app.js', 'index.html'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(repoRoot, f), 'utf8');
    assert.ok(!src.includes('cdn.rawgit.com'), `${f} 不应引用 cdn.rawgit.com`);
  }
});

test('C6: 数据加载用相对路径（兼容子路径部署）', () => {
  const appJs = fs.readFileSync(path.join(repoRoot, 'js/app.js'), 'utf8');
  assert.ok(appJs.includes("'data/gists.json'"), '应使用相对路径 data/gists.json');
  assert.ok(!appJs.includes("'/data/gists.json'"), '不应硬编码站点根 /data/gists.json');
});

test('C7: app.js 不再调用 cacheAll / getPromise / CacheService', () => {
  const appJs = fs.readFileSync(path.join(repoRoot, 'js/app.js'), 'utf8');
  assert.ok(!/cacheAll\s*\(/.test(appJs), '不应有 cacheAll');
  assert.ok(!/getPromise\s*\(/.test(appJs), '不应有 getPromise');
  assert.ok(!/CacheService/.test(appJs), '不应有 CacheService');
});

test('C8: 详情路由与刷新 URL 行为（hash 路由存在）', () => {
  const appJs = fs.readFileSync(path.join(repoRoot, 'js/app.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  assert.ok(/\/blog\//.test(indexHtml), '模板应含 /blog/ 路由');
  assert.ok(/router\s*\(/.test(appJs) || /routers/.test(appJs), '应注册路由器');
});
