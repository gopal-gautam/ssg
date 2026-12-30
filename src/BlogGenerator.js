import { escapeHtml, formatDate, tagPath, toDate } from './utils.js';

const MAX_RELATED_POSTS = 3;

export class BlogGenerator {
  constructor(config, templateResolver, injector, markdownConverter, yamlParser, renderer) {
    this.config = config;
    this.templateResolver = templateResolver;
    this.injector = injector;
    this.markdownConverter = markdownConverter;
    this.yamlParser = yamlParser;
    this.renderer = renderer;
  }

  /**
   * Generate blog index, tag pages, RSS, search index, and sitemap
   */
  generate(posts, pages) {
    const results = {
      index: null,
      tagPages: [],
      rss: null,
      searchIndex: null,
      sitemap: null
    };

    const publishedPosts = this.getPublished(posts);

    // Generate blog index
    results.index = this.generateBlogIndex(publishedPosts);

    // Generate tag pages
    results.tagPages = this.generateTagPages(publishedPosts);

    // Generate RSS feed
    results.rss = this.generateRSS(publishedPosts);

    // Generate search index
    results.searchIndex = this.generateSearchIndex(publishedPosts);

    // Generate sitemap
    results.sitemap = this.generateSitemap(publishedPosts, pages);

    return results;
  }

  /**
   * Published posts, newest first
   */
  getPublished(posts) {
    const time = post => toDate(post.date)?.getTime() ?? 0;
    return posts
      .filter(post => !post.draft)
      .sort((a, b) => time(b) - time(a));
  }

  /**
   * Add prev_post (older), next_post (newer) and related_posts to each post
   */
  linkPosts(posts) {
    const published = this.getPublished(posts);
    const tagCounts = this.countTags(published);
    const link = post => post && { title: post.title, url: this.getPostPath(post) };

    published.forEach((post, i) => {
      post.next_post = link(published[i - 1]);
      post.prev_post = link(published[i + 1]);

      // Rare tags say more about similarity than ones on every post
      const similarity = other => other.tags
        .filter(tag => post.tags.includes(tag))
        .reduce((sum, tag) => sum + 1 / tagCounts.get(tag), 0);

      post.related_posts = published
        .filter(other => other !== post)
        .map(other => ({ other, score: similarity(other) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_RELATED_POSTS)
        .map(({ other }) => link(other));
    });
  }

  countTags(posts) {
    const counts = new Map();
    for (const tag of posts.flatMap(post => post.tags)) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    return counts;
  }

  /**
   * Generate blog index page
   */
  generateBlogIndex(posts) {
    const indexSlug = this.config.get('blog.index_slug');
    const postsPerPage = this.config.get('blog.posts_per_page');
    const layout = this.config.get('blog.index_layout');
    const visiblePosts = posts.slice(0, postsPerPage);

    // Create virtual YAML data for blog index. The post list is provided as
    // body_html so it renders through the standard data-bind="body_html"
    // region that the default layouts already expose.
    const indexData = {
      type: 'page',
      layout: layout,
      title: 'Blog',
      slug: indexSlug,
      posts: visiblePosts,
      total_posts: posts.length,
      body_html: this.generatePostListHtml(visiblePosts),
      _meta: {
        filePath: 'virtual:blog-index',
        relativePath: indexSlug,
        filename: indexSlug
      }
    };

    return this.renderer.render(indexData);
  }

  /**
   * Generate HTML for a list of posts
   */
  generatePostListHtml(posts) {
    return posts.map(post => {
      const postDate = toDate(post.date);
      const summary = post.description || post.excerpt;
      const tags = post.tags
        .map(tag => `<a class="tag" href="${tagPath(tag)}">${escapeHtml(tag)}</a>`)
        .join(' ');
      return `
      <article class="post-preview">
        <h2><a href="${escapeHtml(this.getPostPath(post))}">${escapeHtml(post.title)}</a></h2>
        <div class="post-meta">
          ${postDate ? `<time datetime="${postDate.toISOString()}">${formatDate(postDate)}</time>` : ''}
          ${tags ? `<span class="tags">${tags}</span>` : ''}
        </div>
        ${summary ? `<p class="excerpt">${escapeHtml(summary)}</p>` : ''}
      </article>
    `;
    }).join('\n');
  }

  /**
   * Generate tag pages
   */
  generateTagPages(posts) {
    const tagPages = [];
    const tagMap = new Map();

    // Group posts by tag
    posts.forEach(post => {
      post.tags.forEach(tag => {
        if (!tagMap.has(tag)) {
          tagMap.set(tag, []);
        }
        tagMap.get(tag).push(post);
      });
    });

    // Generate a page for each tag
    tagMap.forEach((tagPosts, tag) => {
      const tagData = {
        type: 'page',
        layout: this.config.get('blog.index_layout'),
        title: `Tag: ${tag}`,
        slug: `tags/${tag}`,
        posts: tagPosts,
        tag: tag,
        description: `Posts tagged ${tag}`,
        noindex: !this.shouldIndexTag(tagPosts.length),
        body_html: this.generatePostListHtml(tagPosts),
        _meta: {
          filePath: `virtual:tag-${tag}`,
          relativePath: `tags/${tag}`,
          filename: tag
        }
      };

      const result = this.renderer.render(tagData);
      tagPages.push(result);
    });

    return tagPages;
  }

  /**
   * Generate RSS feed
   */
  generateRSS(posts) {
    const siteName = this.config.get('site.name');
    const siteUrl = this.config.get('site.url');
    const recentPosts = posts.slice(0, 20);

    const rssItems = recentPosts.map(post => {
      const postDate = toDate(post.date);
      const categories = post.tags
        .map(tag => `\n      <category>${this.escapeXml(tag)}</category>`)
        .join('');
      return `
    <item>
      <title>${this.escapeXml(post.title)}</title>
      <link>${this.getPostUrl(post)}</link>
      <guid>${this.getPostUrl(post)}</guid>
      ${postDate ? `<pubDate>${postDate.toUTCString()}</pubDate>` : ''}
      <description>${this.escapeXml(post.description || post.excerpt || '')}</description>${categories}
    </item>
    `;
    }).join('\n');

    const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${this.escapeXml(siteName)}</title>
    <link>${siteUrl}</link>
    <description>Latest posts from ${this.escapeXml(siteName)}</description>
    <language>${this.config.get('site.language')}</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${rssItems}
  </channel>
</rss>`;

    this.renderer.writeOutput(
      this.renderer.distPath + '/rss.xml',
      rss
    );

    return { success: true, path: '/rss.xml' };
  }

  /**
   * Generate search.json, a small index for client-side search over all posts
   */
  generateSearchIndex(posts) {
    const index = posts.map(post => ({
      title: post.title,
      url: this.getPostPath(post),
      date: toDate(post.date)?.toISOString().split('T')[0] ?? null,
      tags: post.tags,
      excerpt: post.description || post.excerpt || '',
      headings: (post.headings || []).map(heading => heading.text)
    }));

    this.renderer.writeOutput(
      this.renderer.distPath + '/search.json',
      JSON.stringify(index)
    );

    return { success: true, path: '/search.json' };
  }

  /**
   * Generate sitemap.xml
   */
  generateSitemap(posts, pages) {
    const siteUrl = this.config.get('site.url');
    // Content without a date of its own gets no lastmod; it would otherwise
    // claim to have changed on every build
    const lastChanged = item =>
      toDate(item.updated) || (item._meta?.hasDate === false ? null : toDate(item.date));
    const newest = items => items.map(lastChanged).filter(Boolean).sort((a, b) => b - a)[0];
    const indexedTags = [...this.countTags(posts)]
      .filter(([, count]) => this.shouldIndexTag(count))
      .map(([tag]) => tag);

    const entries = [
      ...posts.filter(post => !post.noindex).map(post => ({
        url: this.getPostUrl(post),
        date: lastChanged(post),
        isPost: true
      })),
      ...pages.filter(page => !page.noindex && !page.draft).map(page => ({
        url: this.renderer.getPublicUrl(page),
        date: lastChanged(page)
      })),
      {
        url: new URL(this.config.get('blog.index_slug'), siteUrl).toString(),
        date: newest(posts)
      },
      ...indexedTags.map(tag => ({
        // Same form as the canonical URL on the tag page
        url: new URL(tagPath(tag).slice(0, -1), siteUrl).toString(),
        date: newest(posts.filter(post => post.tags.includes(tag)))
      }))
    ];

    const urls = entries.map(({ url, date, isPost }) => `
  <url>
    <loc>${this.escapeXml(url)}</loc>${date ? `
    <lastmod>${date.toISOString().split('T')[0]}</lastmod>` : ''}
    <changefreq>${isPost ? 'monthly' : 'weekly'}</changefreq>
    <priority>${isPost ? '0.8' : '0.9'}</priority>
  </url>
    `).join('\n');

    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`;

    this.renderer.writeOutput(
      this.renderer.distPath + '/sitemap.xml',
      sitemap
    );

    return { success: true, path: '/sitemap.xml' };
  }

  /**
   * Get URL for a post
   */
  getPostUrl(post) {
    return this.renderer.getPublicUrl(post);
  }

  /**
   * Get root-relative path for a post, so links also work on localhost
   */
  getPostPath(post) {
    return new URL(this.getPostUrl(post)).pathname;
  }

  /**
   * Tags with only a post or two make near-empty pages; keep the pages but
   * let sites leave them out of search engines
   */
  shouldIndexTag(postCount) {
    return postCount >= (this.config.get('blog.min_posts_to_index_tag') ?? 1);
  }

  /**
   * Escape XML special characters
   */
  escapeXml(text) {
    const map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&apos;'
    };

    return String(text).replace(/[&<>"']/g, char => map[char]);
  }
}
