import { toDate } from './utils.js';

/**
 * Adds description, canonical, Open Graph, Twitter and JSON-LD tags to <head>.
 * Anything the layout already defines is left alone.
 */
export class SeoInjector {
  constructor(config) {
    this.config = config;
  }

  apply(document, data, url) {
    const head = document.head;
    if (!head || this.config.get('seo.enabled') === false) return;

    const isPost = data.type === 'post';
    const siteName = this.config.get('site.name');
    const description = data.description || data.excerpt || this.config.get('site.description');
    const image = data.image || this.config.get('seo.default_image');
    const imageUrl = image ? new URL(image, this.config.get('site.url')).toString() : null;
    const published = isPost ? toDate(data.date) : null;
    const updated = isPost ? toDate(data.updated) : null;

    this.addMeta(document, 'name', 'description', description);

    if (data.noindex) {
      this.addMeta(document, 'name', 'robots', 'noindex, follow');
      return;
    }

    if (!head.querySelector('link[rel="canonical"]')) {
      const link = document.createElement('link');
      link.setAttribute('rel', 'canonical');
      link.setAttribute('href', url);
      head.appendChild(link);
    }

    this.addMeta(document, 'property', 'og:type', isPost ? 'article' : 'website');
    this.addMeta(document, 'property', 'og:site_name', siteName);
    this.addMeta(document, 'property', 'og:title', data.title);
    this.addMeta(document, 'property', 'og:description', description);
    this.addMeta(document, 'property', 'og:url', url);
    this.addMeta(document, 'property', 'og:image', imageUrl);
    this.addMeta(document, 'property', 'article:published_time', published?.toISOString());
    this.addMeta(document, 'property', 'article:modified_time', updated?.toISOString());
    this.addMeta(document, 'name', 'twitter:card', data.image ? 'summary_large_image' : 'summary');

    if (isPost && !head.querySelector('script[type="application/ld+json"]')) {
      const script = document.createElement('script');
      script.setAttribute('type', 'application/ld+json');
      // Escape "<" so content can never close the script element
      script.textContent = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'BlogPosting',
        headline: data.title,
        description,
        url,
        image: imageUrl || undefined,
        datePublished: published?.toISOString(),
        dateModified: (updated || published)?.toISOString(),
        keywords: data.tags?.length ? data.tags.join(', ') : undefined,
        author: { '@type': 'Person', name: data.author || this.config.get('site.author') || siteName }
      }).replace(/</g, '\\u003c');
      head.appendChild(script);
    }
  }

  addMeta(document, attribute, name, content) {
    if (!content || document.head.querySelector(`meta[${attribute}="${name}"]`)) return;
    const meta = document.createElement('meta');
    meta.setAttribute(attribute, name);
    meta.setAttribute('content', String(content));
    document.head.appendChild(meta);
  }
}
