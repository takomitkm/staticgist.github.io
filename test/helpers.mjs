// 测试辅助：构造 Gist 列表响应对象
export function makeGist(id, { description = 'desc', filename = '!.md', language = 'Markdown', extraFiles = {} } = {}) {
  const files = {};
  if (filename) {
    files[filename] = {
      filename,
      language,
      raw_url: `https://gist.githubusercontent.com/yetone/${id}/raw/${filename}`
    };
  }
  for (const [name, f] of Object.entries(extraFiles)) {
    files[name] = {
      filename: name,
      language: f.language || 'Text',
      raw_url: f.raw_url || `https://gist.githubusercontent.com/yetone/${id}/raw/${name}`,
      content: f.content ?? null
    };
  }
  return {
    id,
    description,
    created_at: `2024-01-01T00:00:00Z`,
    updated_at: `2024-01-01T00:00:00Z`,
    html_url: `https://gist.github.com/yetone/${id}`,
    files
  };
}
