// Phase 7-D: Actions 工作流验证
// 静态校验 deploy.yml：build->deploy 依赖、无 PAT/Secret、GITHUB_TOKEN 仅用于 Pages 部署、
// Action SHA pinning、定时触发。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const wfPath = path.join(repoRoot, '.github/workflows/deploy.yml');

test('D1: workflow 存在且可解析', () => {
  assert.ok(fs.existsSync(wfPath), 'deploy.yml 应存在');
  const yml = fs.readFileSync(wfPath, 'utf8');
  assert.ok(yml.includes('name: Deploy'), '应有 name');
  assert.ok(yml.includes('workflow_dispatch'), '应支持手动触发');
  assert.ok(yml.includes('cron:'), '应有定时触发');
});

test('D2: build -> deploy 依赖关系明确', () => {
  const yml = fs.readFileSync(wfPath, 'utf8');
  assert.ok(yml.includes('deploy:'), '应有 deploy job');
  assert.ok(yml.includes('needs: build'), 'deploy 应 needs build');
  // build 在 deploy 之前
  const buildIdx = yml.indexOf('build:');
  const deployIdx = yml.indexOf('deploy:');
  assert.ok(buildIdx >= 0 && deployIdx > buildIdx, 'build 应在 deploy 之前');
});

test('D3: 无 PAT/Secret/OAuth/个人凭据', () => {
  const yml = fs.readFileSync(wfPath, 'utf8');
  const lower = yml.toLowerCase();
  assert.ok(!/secrets\./.test(lower), '不应引用 secrets');
  assert.ok(!/\bgh_token\b/.test(lower), '不应使用 GH_TOKEN');
  assert.ok(!/\bpat\b/.test(lower), '不应使用 PAT');
  assert.ok(!/oauth/.test(lower), '不应使用 OAuth');
  assert.ok(!/github_app/.test(lower), '不应使用 GitHub App');
});

test('D4: GITHUB_TOKEN 仅用于 Pages 部署（build 阶段不用 token）', () => {
  const yml = fs.readFileSync(wfPath, 'utf8');
  // build job 里不应出现任何 token 注入
  const buildSection = yml.split('jobs:')[1].split('deploy:')[0];
  assert.ok(!/GITHUB_TOKEN|github\.token/i.test(buildSection), 'build 阶段不应使用任何 token');
  // 部署阶段用 GITHUB_TOKEN（自动提供）
  assert.ok(yml.includes('pages: write'), '应有 pages: write 权限');
  assert.ok(yml.includes('id-token: write'), '应有 id-token: write 权限');
});

test('D5: Action SHA pinning', () => {
  const yml = fs.readFileSync(wfPath, 'utf8');
  // 每个 uses: 应带 40 位 SHA（或注释里带 @vN 版本说明）
  const uses = yml.match(/uses:\s*([^\s]+)/g) || [];
  assert.ok(uses.length >= 3, '应有至少 3 个 action uses');
  for (const u of uses) {
    const val = u.replace(/^uses:\s*/, '');
    const ref = val.split('#')[0].trim();
    const hasSha = /[0-9a-f]{40}/.test(ref);
    const hasVersionTag = /@v\d+/.test(val) || /#\s*v\d+/.test(val);
    assert.ok(hasSha || hasVersionTag, `action ${val} 应 pin 到 SHA 或带版本标签注释`);
  }
});

test('D6: 构建失败不部署（build 有验证步骤）', () => {
  const yml = fs.readFileSync(wfPath, 'utf8');
  assert.ok(yml.includes('npm run build'), '应有构建步骤');
  assert.ok(yml.includes('npm run validate'), '应有数据校验步骤');
  assert.ok(yml.includes('Verify artifact contents'), '应有 artifact 校验步骤');
});
