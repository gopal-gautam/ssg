import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { Builder } from '../src/Builder.js';
import { ConfigLoader } from '../src/ConfigLoader.js';
import { LinkChecker } from '../src/LinkChecker.js';

// End-to-end builds of a small site in a temp directory

const root = mkdtempSync(join(tmpdir(), 'ssg-build-'));
const configPath = join(root, 'config.yml');
const dist = join(root, 'dist');
const read = path => readFileSync(join(dist, path), 'utf-8');

function write(path, content) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function writePost(slug, date, tags, body, extra = '') {
  write(`source/public/blog/${slug}.yml`,
    `type: post\nlayout: post\ntitle: "${slug} & co"\ndate: ${date}\ntags: [${tags}]\n${extra}\n` +
    `body:\n  format: markdown\n  content: |\n${body.split('\n').map(l => '    ' + l).join('\n')}\n`);
}

async function build(options = {}) {
  const result = await new Builder({ config: configPath, ...options }).build();
  assert.ok(result.success, result.error);
}

function check() {
  const config = new ConfigLoader(configPath);
  config.load();
  return new LinkChecker(config).check().problems;
}

describe('Build', () => {
  before(async () => {
    const slash = path => join(root, path).replace(/\\/g, '/');
    write('config.yml', `site:
  name: Test Site
  url: https://www.example.com
paths:
  template: ${slash('template')}
  source: ${slash('source/public')}
  dist: ${slash('dist')}
blog:
  min_posts_to_index_tag: 2
markdown:
  drop_leading_h1: true
`);
    write('template/layouts/page.html', '<html><head><title data-bind="title"></title></head><body><main data-bind="body_html"></main></body></html>');
    write('template/layouts/post.html', `<html><head><title data-bind="title"></title></head><body>
<h1 data-bind="title"></h1>
<img class="hero" data-if="image" data-bind-attr="src:image">
<nav data-if="toc" data-loop="item in toc"><a data-bind="item.text" data-bind-attr="href:item.url"></a></nav>
<div class="tags" data-loop="tag in tag_links"><a data-bind="tag.name" data-bind-attr="href:tag.url"></a></div>
<main data-bind="body_html"></main>
<a class="older" data-if="prev_post" data-bind="prev_post.title" data-bind-attr="href:prev_post.url"></a>
<a class="newer" data-if="next_post" data-bind="next_post.title" data-bind-attr="href:next_post.url"></a>
<ul data-if="related_posts" data-loop="p in related_posts"><li><a data-bind="p.title" data-bind-attr="href:p.url"></a></li></ul>
</body></html>`);
    write('template/assets/a.png', 'png');
    write('source/public/index.yml', 'title: Home\nbody:\n  format: markdown\n  content: Welcome\n');
    write('source/public/404.yml', 'title: Not found\npermalink: /404.html\nnoindex: true\n');
    // Alphabetical order deliberately disagrees with date order
    writePost('alpha', '2026-01-01', 'common, rare', '# Repeated title\n\nIt\'s the "first" <b>para</b>.\n\n## One\n\n## Two\n\n## Two');
    writePost('beta', '2026-03-01', 'common, rare', 'Beta text', 'image: /assets/a.png');
    writePost('gamma', '2026-02-01', 'common', '```bash\necho "hi" # there\n```\n\nGamma text');
    writePost('hidden', '2026-04-01', 'common', 'Secret draft', 'draft: true');
    await build();
  });

  after(() => rmSync(root, { recursive: true, force: true }));

  it('does not publish drafts unless asked', async () => {
    assert.ok(!existsSync(join(dist, 'blog/hidden')));
    await build({ drafts: true });
    assert.ok(existsSync(join(dist, 'blog/hidden/index.html')));
    assert.ok(!read('blog/index.html').includes('hidden'));
    await build();
    assert.ok(!existsSync(join(dist, 'blog/hidden')));
  });

  it('lists posts newest first with excerpts and root-relative links', () => {
    const html = read('blog/index.html');
    const order = [...html.matchAll(/<h2><a href="\/blog\/(\w+)"/g)].map(m => m[1]);
    assert.deepEqual(order, ['beta', 'gamma', 'alpha']);
    assert.match(html, /class="excerpt">It's the "first" para\.</);
  });

  it('writes excerpts and tags to RSS without double-escaping', () => {
    const rss = read('rss.xml');
    assert.match(rss, /<description>It&apos;s the &quot;first&quot; para\.<\/description>/);
    assert.match(rss, /<category>rare<\/category>/);
  });

  it('writes every published post to search.json', () => {
    const index = JSON.parse(read('search.json'));
    assert.deepEqual(index.map(p => p.url), ['/blog/beta', '/blog/gamma', '/blog/alpha']);
    assert.deepEqual(index[2].headings, ['One', 'Two', 'Two']);
  });

  it('adds heading ids, table of contents and drops a repeated h1', () => {
    const html = read('blog/alpha/index.html');
    assert.equal(html.match(/<h1/g).length, 1);
    assert.match(html, /<h2 id="two-1">/);
    assert.match(html, /<a href="#two-1">Two<\/a>/);
    assert.ok(!read('blog/beta/index.html').includes('<nav'));
  });

  it('removes data-if elements without a value', () => {
    assert.ok(!read('blog/alpha/index.html').includes('class="hero"'));
    assert.match(read('blog/beta/index.html'), /<img class="hero" src="\/assets\/a.png">/);
  });

  it('links older, newer and related posts', () => {
    const html = read('blog/gamma/index.html');
    assert.match(html, /class="older"[^>]* href="\/blog\/alpha"/);
    assert.match(html, /class="newer"[^>]* href="\/blog\/beta"/);
    // alpha shares the rare tag with beta, so it ranks first
    assert.match(read('blog/beta/index.html'), /<ul><li><a href="\/blog\/alpha">/);
  });

  it('highlights code at build time', () => {
    assert.match(read('blog/gamma/index.html'), /<code class="hljs language-bash"><span class="hljs-/);
  });

  it('adds SEO tags', () => {
    const html = read('blog/beta/index.html');
    assert.match(html, /<link rel="canonical" href="https:\/\/www\.example\.com\/blog\/beta">/);
    assert.match(html, /<meta name="description" content="Beta text">/);
    assert.match(html, /<meta property="og:image" content="https:\/\/www\.example\.com\/assets\/a\.png">/);
    const ld = JSON.parse(html.match(/ld\+json">(.*?)<\/script>/s)[1]);
    assert.equal(ld.headline, 'beta & co');
  });

  it('keeps thin tags and noindex pages out of search engines', () => {
    const sitemap = read('sitemap.xml');
    assert.match(read('404.html'), /content="noindex, follow"/);
    assert.ok(!sitemap.includes('404'));
    assert.match(sitemap, /<loc>https:\/\/www\.example\.com\/tags\/common<\/loc>/);
    // index.yml has no date, so it must not claim one
    assert.match(sitemap, /<loc>https:\/\/www\.example\.com\/<\/loc>\s*<changefreq>/);
  });

  it('check passes on a good site and reports broken references', async () => {
    assert.deepEqual(check(), []);
    writePost('zeta', '2025-01-01', 'common',
      '[a](/nope) [b](/blog/alpha#missing) [c](https://example.com/gone) [ok](/blog/alpha#one) [ext](https://other.test/x)',
      'image: /assets/missing.png');
    await build();
    const found = check().filter(p => p.page === '/blog/zeta/').map(p => p.ref).sort();
    assert.deepEqual(found, [
      '/assets/missing.png', '/blog/alpha#missing', '/nope', 'https://example.com/gone',
      'https://www.example.com/assets/missing.png'
    ]);
  });
});
