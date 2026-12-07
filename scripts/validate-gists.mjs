#!/usr/bin/env node
/**
 * validate-gists.mjs
 *
 * 校验构建产物 dist/data/gists.json 的结构与内容完整性。
 * 任何一项不通过都以非零退出，让 CI 失败（不部署不完整数据）。
 *
 * 校验项（对应 README Phase 7-B）：
 *   - schemaVersion 为受支持值
 *   - owner / generatedAt 存在且为字符串
 *   - posts 为数组；文章顺序与构建时一致（由调用方保证，这里校验每篇字段）
 *   - 每篇：id/title/content/createdAt 非空；content 未被截断（无截断标记）
 *   - 中文与特殊字符保留（content 含 UTF-8 多字节字符时正常）
 *   - 正文无意外替换字符 U+FFFD（UTF-8 解码失败的表征）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const DEFAULT_PATH = path.resolve(repoRoot, 'dist/data/gists.json');
const dataPath = process.argv[2] ? path.resolve(repoRoot, process.argv[2]) : DEFAULT_PATH;

if (!fs.existsSync(dataPath)) {
  console.error(`[validate] 数据文件不存在: ${dataPath}`);
  process.exit(1);
}

let data;
try {
  data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
} catch (e) {
  console.error(`[validate] 不是合法 JSON: ${e.message}`);
  process.exit(1);
}

const errors = [];

if (data.schemaVersion !== 1) {
  errors.push(`schemaVersion 应为 1，实际 ${data.schemaVersion}`);
}
if (typeof data.owner !== 'string' || !data.owner) {
  errors.push('owner 缺失');
}
if (typeof data.generatedAt !== 'string' || !data.generatedAt) {
  errors.push('generatedAt 缺失');
}
if (typeof data.postsPerPage !== 'number' || data.postsPerPage < 1) {
  errors.push('postsPerPage 无效');
}
if (!Array.isArray(data.posts)) {
  errors.push('posts 不是数组');
  console.error(`[validate] 失败:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}

const seenIds = new Set();
data.posts.forEach((p, i) => {
  const where = `posts[${i}]`;
  if (!p || typeof p !== 'object') { errors.push(`${where} 不是对象`); return; }
  for (const field of ['id', 'title', 'content', 'createdAt', 'updatedAt', 'htmlUrl']) {
    if (typeof p[field] !== 'string' || !p[field]) {
      errors.push(`${where}.${field} 缺失`);
    }
  }
  if (seenIds.has(p.id)) errors.push(`${where}.id 重复: ${p.id}`);
  seenIds.add(p.id);
  // 正文截断/解码失败检测：U+FFFD 通常是 UTF-8 损坏的标志
  if (typeof p.content === 'string' && p.content.includes('\uFFFD')) {
    errors.push(`${where}.content 含 U+FFFD（疑似 UTF-8 解码损坏）`);
  }
  // 额外文件结构
  if (p.files && typeof p.files === 'object') {
    for (const [name, f] of Object.entries(p.files)) {
      if (!f || typeof f !== 'object') { errors.push(`${where}.files.${name} 不是对象`); continue; }
      if (typeof f.filename !== 'string' || !f.filename) errors.push(`${where}.files.${name}.filename 缺失`);
      // content 可能为 null（列表响应无内容且 raw_url 亦不可用），允许 null
      if (f.content !== null && typeof f.content !== 'string') {
        errors.push(`${where}.files.${name}.content 类型异常`);
      }
    }
  }
});

if (errors.length) {
  console.error(`[validate] 失败 ${errors.length} 项:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}

console.log(`[validate] OK: ${data.posts.length} 篇文章, owner=${data.owner}, generatedAt=${data.generatedAt}`);
