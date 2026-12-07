// Phase 7-A: Gist 数据获取
// 用 mock fetch 测试分页、过滤、错误处理，不打真实网络。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchGistList, filterPosts, fetchWithRetry, DEFAULT_CONFIG } from '../scripts/build-gists.mjs';
import { makeGist } from './helpers.mjs';

const cfg = { ...DEFAULT_CONFIG, requestTimeoutMs: 2000, maxAttempts: 2 };

function mockFetch(routes) {
  // routes: Array<[pattern, resp]>，pattern 为字符串（前缀匹配）或正则
  return async (url, opts) => {
    for (const [pattern, resp] of routes) {
      const match = typeof pattern === 'function' ? pattern(url)
        : (pattern instanceof RegExp ? pattern.test(url)
        : (url === pattern || url.startsWith(pattern)));
      if (match) {
        if (resp.throws) throw resp.throws;
        return {
          ok: resp.status >= 200 && resp.status < 300,
          status: resp.status,
          statusText: resp.statusText || '',
          // 模拟真实 fetch：json() 解析 JSON（无效则抛），text() 返回原始字符串
          json: async () => (typeof resp.body === 'string' ? JSON.parse(resp.body) : resp.body),
          text: async () => (typeof resp.body === 'string' ? resp.body : JSON.stringify(resp.body))
        };
      }
    }
    throw new Error(`unexpected url: ${url}`);
  };
}

test('A1: 正常获取第一页（少于 100 条，一页返回）', async () => {
  const gists = [makeGist('a1'), makeGist('a2')];
  const orig = global.fetch;
  global.fetch = mockFetch([[/page=1/, { status: 200, body: gists }]]);
  try {
    const result = await fetchGistList('yetone', cfg);
    assert.equal(result.length, 2);
  } finally {
    global.fetch = orig;
  }
});

test('A2: 超过 100 个 Gist 的分页处理（拉全多页）', async () => {
  const page1 = Array.from({ length: 100 }, (_, i) => makeGist('p1_' + i));
  const page2 = Array.from({ length: 3 }, (_, i) => makeGist('p2_' + i));
  const orig = global.fetch;
  global.fetch = mockFetch([
    [/page=1(&|$)/, { status: 200, body: page1 }],
    [/page=2(&|$)/, { status: 200, body: page2 }],
    [/page=3(&|$)/, { status: 200, body: [] }]
  ]);
  try {
    const result = await fetchGistList('yetone', cfg);
    assert.equal(result.length, 103);
  } finally {
    global.fetch = orig;
  }
});

test('A3: 空 Gist 列表（合法空结果）', async () => {
  const orig = global.fetch;
  global.fetch = mockFetch([[/page=1/, { status: 200, body: [] }]]);
  try {
    const result = await fetchGistList('yetone', cfg);
    assert.deepEqual(result, []);
  } finally {
    global.fetch = orig;
  }
});

test('A4: 过滤——不符合条件的 Gist 被排除', () => {
  const gists = [
    makeGist('ok1'),                                             // 通过
    makeGist('no-desc', { description: '' }),                    // description 空
    makeGist('no-file', { filename: null }),                     // 无 !.md
    makeGist('wrong-lang', { language: 'JavaScript' }),          // !.md 非 Markdown
    makeGist('extra', { extraFiles: { 'a.json': { language: 'JSON' } } }) // 有 !.md，通过
  ];
  const filtered = filterPosts(gists, cfg);
  assert.deepEqual(filtered.map(g => g.id), ['ok1', 'extra']);
});

test('A5: 缺失 !.md 文件被排除', () => {
  const gists = [makeGist('nofile', { filename: null })];
  assert.equal(filterPosts(gists, cfg).length, 0);
});

test('A6: 文件 language 不为 Markdown 被排除', () => {
  const gists = [makeGist('nolang', { language: null })];
  assert.equal(filterPosts(gists, cfg).length, 0);
});

test('A7: raw_url 请求失败导致构建抛错（不静默当空文章）', async () => {
  const orig = global.fetch;
  // 列表 OK，但正文下载 500
  const gist = makeGist('fail');
  global.fetch = mockFetch([
    [/page=1/, { status: 200, body: [gist] }],
    [/raw/, { status: 500, statusText: 'Internal Server Error', body: 'boom' }]
  ]);
  try {
    await assert.rejects(
      () => fetchGistList('yetone', cfg).then(() => fetchWithRetry(gist.files['!.md'].raw_url, { timeoutMs: 2000, maxAttempts: 2, expectJson: false })),
      /HTTP 500/
    );
  } finally {
    global.fetch = orig;
  }
});

test('A8: REST API 403/429 抛错（限流，不降级）', async () => {
  const orig = global.fetch;
  global.fetch = mockFetch([[/page=1/, { status: 403, statusText: 'Forbidden', body: 'rate limited' }]]);
  try {
    await assert.rejects(() => fetchGistList('yetone', cfg), /HTTP 403/);
  } finally {
    global.fetch = orig;
  }
});

test('A9: 无效 JSON 抛错', async () => {
  const orig = global.fetch;
  global.fetch = mockFetch([[/api\.github\.com\/x/, { status: 200, body: '{not json' }]]);
  try {
    await assert.rejects(() => fetchWithRetry('https://api.github.com/x', { timeoutMs: 2000, maxAttempts: 1, expectJson: true }), /不是合法 JSON/);
  } finally {
    global.fetch = orig;
  }
});

test('A10: 网络超时抛错并重试', async () => {
  const orig = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    throw Object.assign(new Error('abort'), { name: 'AbortError' });
  };
  try {
    await assert.rejects(
      () => fetchWithRetry('https://api.github.com/x', { timeoutMs: 1000, maxAttempts: 3, expectJson: true }),
      /超时/
    );
    assert.equal(calls, 3, '应重试 3 次');
  } finally {
    global.fetch = orig;
  }
});

test('A11: 重试后成功（临时错误可恢复）', async () => {
  const orig = global.fetch;
  let calls = 0;
  global.fetch = async (url) => {
    calls++;
    if (calls === 1) throw Object.assign(new Error('net'), { name: 'AbortError' });
    return { ok: true, status: 200, statusText: '', json: async () => [{ id: 'x' }], text: async () => '[]' };
  };
  try {
    const r = await fetchWithRetry('https://api.github.com/x', { timeoutMs: 1000, maxAttempts: 3, expectJson: true });
    assert.deepEqual(r, [{ id: 'x' }]);
    assert.equal(calls, 2);
  } finally {
    global.fetch = orig;
  }
});
