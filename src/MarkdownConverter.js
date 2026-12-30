import { Marked } from 'marked';
import hljs from 'highlight.js';
import { escapeHtml, htmlToText, slugify } from './utils.js';

// Fence names people use that highlight.js doesn't know
const LANGUAGE_ALIASES = { env: 'ini', dotenv: 'ini' };

export class MarkdownConverter {
  constructor(options = {}) {
    this.highlight = options.highlight ?? true;
    this.headingIds = options.headingIds ?? true;
    this.toc = [];
    this.usedIds = new Set();

    const self = this;
    this.marked = new Marked({
      gfm: true, // GitHub Flavored Markdown
      breaks: false,
      pedantic: false,
      renderer: {
        heading({ tokens, depth }) {
          return self.renderHeading(this.parser.parseInline(tokens), depth);
        },
        code({ text, lang }) {
          return self.renderCode(text, lang);
        }
      }
    });
  }

  /**
   * Convert markdown to HTML
   */
  convert(markdown) {
    return this.convertWithToc(markdown).html;
  }

  /**
   * Convert markdown to HTML and collect its headings.
   * Returns { html, toc: [{ level, id, text, url }] }
   */
  convertWithToc(markdown, { dropLeadingH1 = false } = {}) {
    if (!markdown) {
      return { html: '', toc: [] };
    }

    this.toc = [];
    this.usedIds = new Set();

    try {
      const tokens = this.marked.lexer(markdown);

      if (dropLeadingH1) {
        const first = tokens.findIndex(token => token.type !== 'space');
        if (tokens[first]?.type === 'heading' && tokens[first].depth === 1) {
          tokens.splice(first, 1);
        }
      }

      return { html: this.marked.parser(tokens), toc: this.toc };
    } catch (error) {
      throw new Error(`Markdown conversion failed: ${error.message}`);
    }
  }

  renderHeading(html, level) {
    if (!this.headingIds) {
      return `<h${level}>${html}</h${level}>\n`;
    }

    const text = htmlToText(html);
    const base = slugify(text) || 'section';
    let id = base;
    for (let n = 1; this.usedIds.has(id); n++) {
      id = `${base}-${n}`;
    }
    this.usedIds.add(id);
    this.toc.push({ level, id, text, url: `#${id}` });

    return `<h${level} id="${id}">${html}</h${level}>\n`;
  }

  renderCode(text, lang) {
    const name = (lang || '').match(/^\S*/)[0];
    const code = text.replace(/\n$/, '') + '\n';

    if (!name) {
      return `<pre><code>${escapeHtml(code)}</code></pre>\n`;
    }

    const language = LANGUAGE_ALIASES[name.toLowerCase()] || name;
    const canHighlight = this.highlight && hljs.getLanguage(language);
    const body = canHighlight
      ? hljs.highlight(code, { language, ignoreIllegals: true }).value
      : escapeHtml(code);

    return `<pre><code class="${canHighlight ? 'hljs ' : ''}language-${escapeHtml(name)}">${body}</code></pre>\n`;
  }

  /**
   * Generate a plain-text excerpt from the first paragraph of the markdown
   */
  generateExcerpt(markdown, length = 200) {
    if (!markdown) {
      return '';
    }

    const paragraph = this.marked.lexer(markdown)
      .filter(token => token.type === 'paragraph')
      .map(token => htmlToText(this.marked.parser([token])))
      .find(Boolean);
    const text = paragraph || htmlToText(this.convert(markdown));

    if (text.length <= length) {
      return text;
    }

    // Truncate at word boundary
    const truncated = text.substring(0, length);
    const lastSpace = truncated.lastIndexOf(' ');

    return truncated.substring(0, lastSpace > 0 ? lastSpace : length) + '...';
  }

  /**
   * Estimate reading time in minutes
   */
  estimateReadingTime(markdown) {
    if (!markdown) {
      return 0;
    }

    const wordsPerMinute = 200;
    const words = markdown.split(/\s+/).length;
    const minutes = Math.ceil(words / wordsPerMinute);

    return minutes;
  }
}
