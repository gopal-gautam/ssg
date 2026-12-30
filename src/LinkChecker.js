import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import { JSDOM } from 'jsdom';

/**
 * Checks that internal links, images and #anchors in the built site resolve.
 * External URLs are not requested.
 */
export class LinkChecker {
  constructor(config) {
    this.distPath = config.resolvePath('dist');
    this.siteHost = new URL(config.get('site.url')).host.replace(/^www\./, '');
    this.anchors = new Map();
  }

  check() {
    if (!existsSync(this.distPath)) {
      throw new Error(`Nothing to check: ${this.distPath} does not exist. Run a build first.`);
    }

    const problems = [];
    const files = this.htmlFiles(this.distPath);

    for (const file of files) {
      const document = new JSDOM(readFileSync(file, 'utf-8')).window.document;
      const page = '/' + relative(this.distPath, file).split(sep).join('/').replace(/index\.html$/, '');

      for (const ref of new Set(this.references(document))) {
        const reason = this.problemWith(ref, page);
        if (reason) problems.push({ page, ref, reason });
      }
    }

    return { pages: files.length, problems };
  }

  htmlFiles(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return this.htmlFiles(path);
      return entry.name.endsWith('.html') ? [path] : [];
    });
  }

  references(document) {
    const refs = [];
    for (const [selector, attribute] of [
      ['[href]', 'href'],
      ['[src]', 'src'],
      ['meta[property="og:image"]', 'content']
    ]) {
      for (const el of document.querySelectorAll(selector)) {
        refs.push(el.getAttribute(attribute).trim());
      }
    }
    return refs;
  }

  problemWith(ref, page) {
    if (ref === '' || ref === '#') return 'empty link';

    let url;
    try {
      url = new URL(ref, `https://${this.siteHost}${page}`);
    } catch {
      return 'invalid URL';
    }

    if (!/^https?:$/.test(url.protocol)) return null;
    if (url.host.replace(/^www\./, '') !== this.siteHost) return null;

    let path, hash;
    try {
      path = decodeURIComponent(url.pathname);
      hash = decodeURIComponent(url.hash.slice(1));
    } catch {
      return 'invalid URL encoding';
    }

    const target = this.resolveFile(path);
    if (!target) return 'not found';

    if (hash && target.endsWith('.html') && !this.anchorsIn(target).has(hash)) {
      return 'anchor not found';
    }
    return null;
  }

  resolveFile(path) {
    const base = join(this.distPath, path);
    return [base, join(base, 'index.html'), `${base}.html`]
      .find(file => existsSync(file) && statSync(file).isFile());
  }

  anchorsIn(file) {
    if (!this.anchors.has(file)) {
      const document = new JSDOM(readFileSync(file, 'utf-8')).window.document;
      const ids = Array.from(document.querySelectorAll('[id], a[name]'))
        .map(el => el.id || el.getAttribute('name'));
      this.anchors.set(file, new Set(ids));
    }
    return this.anchors.get(file);
  }
}
