import { dirname, join, basename, extname } from 'path';
import { mkdirSync, writeFileSync } from 'fs';
import { formatDate, tagPath } from './utils.js';

// A table of contents shorter than this is just noise
const MIN_TOC_ENTRIES = 3;

export class Renderer {
  constructor(config, templateResolver, injector, markdownConverter, yamlParser) {
    this.config = config;
    this.templateResolver = templateResolver;
    this.injector = injector;
    this.markdownConverter = markdownConverter;
    this.yamlParser = yamlParser;
    this.distPath = config.resolvePath('dist');
  }

  /**
   * Render a single page from YAML data
   */
  render(data) {
    try {
      // Process body content
      const processedData = this.processBodyContent(data);

      // Load and resolve template
      const templateHtml = this.templateResolver.resolve(data.layout);

      // Inject content using selectors
      const finalHtml = this.injector.inject(templateHtml, processedData, this.getPublicUrl(data));

      // Determine output path
      const outputPath = this.getOutputPath(data);

      // Write to disk
      this.writeOutput(outputPath, finalHtml);

      return {
        success: true,
        outputPath,
        data: processedData
      };
    } catch (error) {
      throw new Error(`Rendering failed for ${data._meta.filePath}: ${error.message}`);
    }
  }

  /**
   * Process body content based on format. Safe to call on data that has
   * already been processed.
   */
  processBodyContent(data) {
    if (data._meta?.processed) {
      return data;
    }

    const processed = { ...data, _meta: { ...data._meta, processed: true } };

    if (data.type === 'post') {
      processed.date_formatted = formatDate(data.date);
      processed.tag_links = (data.tags || []).map(tag => ({ name: tag, url: tagPath(tag) }));
    }

    if (data.body && data.body.content) {
      const { format, content } = data.body;

      switch (format) {
        case 'markdown': {
          const { html, toc } = this.markdownConverter.convertWithToc(content, {
            dropLeadingH1: data.type === 'post' && this.config.get('markdown.drop_leading_h1')
          });
          processed.body_html = html;
          processed.headings = toc;
          processed.toc = this.buildToc(toc, data.toc);
          processed.excerpt = processed.excerpt || this.markdownConverter.generateExcerpt(content);
          processed.reading_time = this.markdownConverter.estimateReadingTime(content);
          break;
        }

        case 'html':
          processed.body_html = content;
          break;

        case 'text':
        default:
          processed.body_html = this.escapeHtml(content);
          break;
      }
    }

    return processed;
  }

  /**
   * Pick the headings shown in the table of contents. `toc: false` in a
   * content file turns it off.
   */
  buildToc(headings, setting) {
    if (setting === false) return [];
    const maxLevel = this.config.get('markdown.toc_max_level') ?? 3;
    const entries = headings.filter(h => h.level >= 2 && h.level <= maxLevel);
    return entries.length >= MIN_TOC_ENTRIES ? entries : [];
  }

  /**
   * Determine output file path
   */
  getOutputPath(data) {
    const prettyUrls = this.config.get('build.pretty_urls');

    // Use custom permalink if specified
    if (data.permalink) {
      const path = join(this.distPath, data.permalink);
      return path.endsWith('.html') ? path : join(path, 'index.html');
    }

    // Build path from relative path
    const { relativePath } = data._meta;
    const dir = dirname(relativePath);
    const filename = basename(relativePath, extname(relativePath));

    if (prettyUrls) {
      // /about.yml -> /about/index.html
      if (filename === 'index') {
        return join(this.distPath, dir, 'index.html');
      }
      return join(this.distPath, dir, filename, 'index.html');
    } else {
      // /about.yml -> /about.html
      return join(this.distPath, dir, `${filename}.html`);
    }
  }

  /**
   * Write output file to disk
   */
  writeOutput(outputPath, content) {
    const dir = dirname(outputPath);

    // Ensure directory exists
    mkdirSync(dir, { recursive: true });

    // Write file
    writeFileSync(outputPath, content, 'utf-8');
  }

  /**
   * Escape HTML special characters
   */
  escapeHtml(text) {
    const map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };

    return text.replace(/[&<>"']/g, char => map[char]);
  }

  /**
   * Get public URL for a page
   */
  getPublicUrl(data) {
    const baseUrl = this.config.get('site.url');
    const prettyUrls = this.config.get('build.pretty_urls');

    if (data.permalink) {
      return new URL(data.permalink, baseUrl).toString();
    }

    const { relativePath } = data._meta;
    const dir = dirname(relativePath);
    const filename = basename(relativePath, extname(relativePath));

    let path;
    if (prettyUrls) {
      path = filename === 'index' ? dir : join(dir, filename);
    } else {
      path = join(dir, `${filename}.html`);
    }

    return new URL(path.replace(/\\/g, '/'), baseUrl).toString();
  }
}
