$(function() {
  var $main = $('#main'),
      // 静态数据在构建时生成（scripts/build-gists.mjs），浏览器端不再请求任何 GitHub REST API。
      // 相对路径，兼容 https://username.github.io/ 与 https://username.github.io/repository/
      dataUrl = 'data/gists.json',
      gistListTpl = $('#gist-list-tpl').html(),
      gistDetailTpl = $('#gist-detail-tpl').html(),
      listRender = shani.compile(gistListTpl),
      detailRender = shani.compile(gistDetailTpl),
      postsPerPage = 20,
      // 额外文件渲染：HTML 用 srcdoc iframe（不再依赖已失效的第三方 CDN），
      // GeoJSON 用 GitHub 渲染服务（render.githubusercontent.com 仍在线，非 REST API）。
      languageOverrides = {
        js: 'javascript',
        html: 'xml'
      },
      posts = [],
      routers = [
        [/^\/blog\/([^\/]*)/, blogDetailHandler],
        [/^\/$/, homeHandler]
      ];

  marked.setOptions({
    sanitize: true, // 外部 Markdown 文本，防 HTML 注入 / XSS
    highlight: function(code, lang) {
      if (languageOverrides[lang]) lang = languageOverrides[lang];
      return hljs.LANGUAGES[lang] ? hljs.highlight(lang, code).value : code;
    }
  });

  function addLoading() {
    removeLoading();
    var $loadingBg = $('<div id="loading-bg"></div>'),
        $loading = $('<div id="loading">正在加载...</div>');
    $('body').append($loadingBg)
      .append($loading);
  }
  function removeLoading() {
    $('#loading-bg').remove();
    $('#loading').remove();
  }
  // HTML 属性值转义：srcdoc 里的 <、>、"、& 会破坏属性边界 / 注入
  function escapeAttr(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  // 分页切片：按 postsPerPage 分页，页码从 1 开始
  function paginate(list, page) {
    var start = (page - 1) * postsPerPage;
    return list.slice(start, start + postsPerPage);
  }
  function renderList(page) {
    var pageNum = parseInt(page, 10) || 1;
    if (pageNum < 1) pageNum = 1;
    var pagePosts = paginate(posts, pageNum),
        html = listRender({
          // 模板用 description/created_at，静态数据用 title/createdAt，做字段映射
          gists: pagePosts.map(function(p) {
            return {
              id: p.id,
              description: p.title,
              created_at: p.createdAt
            };
          }),
          filename: '!.md'
        });
    if ($main.html() !== html) {
      $main.html(html);
    }
    removeLoading();
  }
  // 额外文件展示：HTML 走 srcdoc（自包含，无 CDN）；GeoJSON 走 GitHub 渲染服务；其余走代码块
  function fileRenderInfo(file) {
    var lang = (file.language || '').toLowerCase();
    if (lang === 'html') {
      return {
        kind: 'iframe',
        src: null,
        srcdoc: file.content || ''
      };
    }
    if (lang === 'json') {
      try {
        var parsed = JSON.parse(file.content || '');
        if (parsed && parsed.type === 'FeatureCollection') {
          return {
            kind: 'geojson',
            // 使用仍在线且非 REST API 的渲染服务；rawUrl 由构建时保留
            src: file.rawUrl ? ('https://render.githubusercontent.com/view/geojson/?url=' + encodeURIComponent(file.rawUrl)) : null,
            srcdoc: null
          };
        }
      } catch (e) {
        // 非合法 JSON 或非 FeatureCollection，按代码块渲染
      }
    }
    return {
      kind: 'code',
      src: null,
      srcdoc: null
    };
  }
  function renderDetail(id) {
    var post = null;
    for (var i = 0; i < posts.length; i++) {
      if (posts[i].id === id) { post = posts[i]; break; }
    }
    if (!post) {
      $main.html('<div id="gist-container"><p class="blog-content">文章不存在或已被移除。</p></div>');
      removeLoading();
      return;
    }
    var files = [];
    for (var key in post.files) {
      if (!post.files.hasOwnProperty(key)) continue;
      var f = post.files[key],
          info = fileRenderInfo(f);
      files.push({
        filename: f.filename,
        raw_url: f.rawUrl,
        language: f.language,
        content: f.content,
        src: info.src,
        // srcdoc 值须转义，防止 HTML 内容里的引号/尖括号破坏属性边界
        srcdoc: info.srcdoc ? escapeAttr(info.srcdoc) : info.srcdoc,
        kind: info.kind
      });
    }
    var html = detailRender({
      title: post.title,
      content: post.content,
      files: files,
      html_url: post.htmlUrl,
      created_at: post.createdAt
    });
    if ($main.html() !== html) {
      $main.html(html);
    }
    removeLoading();
  }
  function homeHandler(request) {
    if (!posts.length) {
      addLoading();
      return;
    }
    renderList(request.params.page || '1');
  }
  function blogDetailHandler(request, id) {
    if (!posts.length) {
      addLoading();
      return;
    }
    renderDetail(id);
  }
  // 启动：拉取静态数据（构建产物），无需认证、无需 token
  $.ajax({
    url: dataUrl,
    type: 'GET',
    dataType: 'json'
  }).done(function(data) {
    if (!data || !Array.isArray(data.posts)) {
      console.error('gists.json 格式异常: 缺少 posts 数组');
      $main.html('<div id="gist-container"><p class="blog-content">数据加载失败。</p></div>');
      return;
    }
    posts = data.posts;
    if (typeof data.postsPerPage === 'number' && data.postsPerPage > 0) {
      postsPerPage = data.postsPerPage;
    }
    // router() 会立即按当前 hash 渲染一次（onHashChange 首次调用），
    // 并注册 onhashchange 处理后续浏览器前进/后退。
    router(routers);
  }).fail(function(xhr, status, err) {
    console.error('无法加载 ' + dataUrl + ':', status, err);
    $main.html('<div id="gist-container"><p class="blog-content">数据加载失败，请刷新重试。</p></div>');
  });
});
