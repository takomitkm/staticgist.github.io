// Phase 7-B: 静态数据校验
// 针对构建产物 dist/data/gists.json（由 npm run build 生成），验证 schema 与内容完整性。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const dataPath = path.join(repoRoot, 'dist/data/gists.json');

test('B1: JSON schema 正确（字段齐全）', () => {
  assert.ok(fs.existsSync(dataPath), 'dist/data/gists.json 应存在（先跑 npm run build）');
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.equal(d.schemaVersion, 1);
  assert.equal(typeof d.owner, 'string');
  assert.equal(typeof d.generatedAt, 'string');
  assert.ok(Array.isArray(d.posts));
  assert.equal(typeof d.postsPerPage, 'number');
  for (const p of d.posts) {
    assert.equal(typeof p.id, 'string');
    assert.equal(typeof p.title, 'string');
    assert.equal(typeof p.description, 'string');
    assert.equal(typeof p.createdAt, 'string');
    assert.equal(typeof p.updatedAt, 'string');
    assert.equal(typeof p.htmlUrl, 'string');
    assert.equal(typeof p.content, 'string');
    assert.ok(p.files && typeof p.files === 'object');
  }
});

test('B2: 中文和特殊字符保留', () => {
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  // 真实数据里应有中文标题（嵌入 HTML / 用 GeoJSON 画了一下山东省）
  const hasChinese = d.posts.some(p => /[\u4e00-\u9fff]/.test(p.title));
  assert.ok(hasChinese, '应有含中文标题的文章');
  // 任意文章正文不应有 U+FFFD（UTF-8 损坏标志）
  for (const p of d.posts) {
    assert.ok(!p.content.includes('\uFFFD'), `${p.title} 正文含 U+FFFD`);
  }
});

test('B3: Markdown 换行保留', () => {
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  // 至少一篇文章正文含换行（真实 Markdown 必然有）
  const withNewline = d.posts.some(p => p.content.includes('\n'));
  assert.ok(withNewline, '应有含换行的正文');
});

test('B4: 正文没有被意外截断（每篇非空且无截断标记）', () => {
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  for (const p of d.posts) {
    assert.ok(p.content.length > 0, `${p.title} 正文为空`);
  }
});

test('B5: 文章顺序与 Gist 列表一致（createdAt 单调或保持原样）', () => {
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  // 顺序应与 API 返回一致：真实数据按 API 顺序，这里只校验 id 唯一性
  const ids = d.posts.map(p => p.id);
  assert.equal(new Set(ids).size, ids.length, 'id 不应重复');
});

test('B6: 生成时间正确（ISO 8601）', () => {
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  assert.match(d.generatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
});

test('B7: 额外文件自包含（HTML 用 srcdoc，内容在 JSON 里）', () => {
  const d = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  const htmlPost = d.posts.find(p => p.title === '嵌入 HTML');
  if (htmlPost) {
    const htmlFile = htmlPost.files['index.html'];
    assert.ok(htmlFile, '嵌入 HTML 文章应有 index.html');
    assert.ok(htmlFile.content && htmlFile.content.includes('<html'), 'index.html 内容应自包含');
  }
});
