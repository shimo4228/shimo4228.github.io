// Builds the site into dist/: /, /about/, /ja/, /ja/about/, /404.html, robots.txt, sitemap.xml, icons.
// Content: content/site.{en,ja}.json. Design values: DESIGN.md (via site/tokens.mjs).
// The Cloudflare Web Analytics beacon is the only script on the site. The token is public (it ships in every page);
// CF_BEACON_TOKEN overrides it, and an empty value builds without the beacon.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import subsetFont from 'subset-font';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDefaultJapaneseParser } from 'budoux';
import { readDesign, tokensCss } from './tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dist = join(root, 'dist');
const ORIGIN = 'https://shimo4228.github.io';
const ORCID = 'https://orcid.org/0009-0002-6168-4162';
const HUB = 'https://shimo4228.github.io/shimo4228/';
const INDEXNOW_KEY = '565d70d4e0464749a4c2984b43cfed7e';
const BEACON = process.env.CF_BEACON_TOKEN ?? '2776a8f67e47403f8604a10e2dce848a';

const design = readDesign(join(root, 'DESIGN.md'));
const tokens = tokensCss(design);
const content = {
  en: JSON.parse(readFileSync(join(root, 'content/site.en.json'), 'utf8')),
  ja: JSON.parse(readFileSync(join(root, 'content/site.ja.json'), 'utf8')),
};
// Articles and essays, from the writing repo's docs/publications.json (copied in by `npm run sync`).
// Scheduled items (published_at in the future, JST) stay hidden until their time.
const publications = JSON.parse(readFileSync(join(root, 'content/publications.json'), 'utf8'));
const NOW_JST = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const published = publications.items.filter((i) => i.published_at <= NOW_JST);
const budoux = loadDefaultJapaneseParser();

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Text for display. Japanese gets BudouX phrase breaks; English gets non-breaking spaces where a line must not end.
// In Japanese every space is tied: lines break only at BudouX phrase boundaries (<wbr>), so neither "AI" nor
// "Claude Code" is split or left alone at a line end.
// A break point never starts a line with the space: <wbr> moves to after it. Where a line may break there, the space
// is an ordinary one, so at a line end it hangs instead of keeping its width and the link's underline (a no-break
// space is not white space to the line breaker).
// Only a space between Latin and Japanese is tied ("AI エージェント"); a space between two Latin words
// ("Tatsuya Shimomoto") stays an ordinary break point.
const CJK = '\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef';
const tieMixed = (h) => h
  .replace(new RegExp(` (?=(?:<wbr>)?[${CJK}])|(?<=[${CJK}](?:<wbr>)?) `, 'gu'), '&nbsp;')
  .replace(/<wbr>&nbsp;/g, '&nbsp;<wbr>')
  .replace(/&nbsp;<wbr>/g, ' <wbr>');

function txt(s, lang) {
  // Brackets stay with their words: no line ends on （ or starts with ）, and none starts with （ either, since the
  // bracket's built-in half space would read as an indent (a word joiner holds it to the word before).
  if (lang === 'ja') return tieMixed(budoux.parse(s).map(esc).join('<wbr>')).replace(/<wbr>([（「『【〔])/g, '$1').replace(/([^\s>;])([（「『【〔])/g, '$1\u2060$2').replace(/([（「『【〔])<wbr>/g, '$1').replace(/<wbr>([）」』】〕、。])/g, '$1')
    // A closing bracket holds the particle after it (「価値」は): the line breaks at the phrase boundary, not after 」.
    .replace(/([）」』】〕)])(?=[^\s<、。—\u2060&])/g, '$1\u2060');
  return esc(s);
}

// A Japanese title turns over at its own joints when it does not fit, not at the last phrase that fits
// (「…尽きたあと、／ひとつだけ…」, not 「…尽きた／あと、…」): after 、 and 。, and before a dash, which starts the
// next clause. Each clause is an inline-block; one longer than the line still breaks inside at its BudouX phrases.
// Latin words in a title stay together ("LLM judge", "memory RAG").
// A name or title that may wrap carries its underline on inline spans (.u), so the line drawn in on hover follows
// every line of it.
const underlined = (h) => (h.includes('class="u"') ? h : `<span class="u">${h}</span>`);

function clauses(h, lang) {
  if (lang !== 'ja') return h;
  const tied = h
    .replace(/(?<=[A-Za-z0-9.+#-]) (?:<wbr>)?(?=[A-Za-z0-9])/g, '&nbsp;')
    .replace(/—(?:&nbsp;| )/g, '—&nbsp;');
  const parts = tied
    .split(/(?<=[、。])(?:<wbr>)?|(?<=&nbsp;| )(?:<wbr>)?(?<!—)(?=—)|(?<![\s;—])(?:<wbr>)?(?=—)/)
    .filter(Boolean);
  if (parts.length < 2) return tied;
  // The 、 and 。 stay outside the underline, as in the root sentence, so a line ending on one has no underlined blank half.
  return parts
    .map((x) => {
      // A space before a dash ends the clause outside the underline, so it falls away at a line end.
      const m = x.match(/^(.*?)([、。]?)((?:&nbsp;| )?)$/s);
      return `<span class="clause"><span class="u">${m[1]}</span>${m[2]}</span>${m[3] ? ' ' : ''}`;
    })
    .join('<wbr>');
}

// Running text in English: no paragraph ends on a short last line.
function prose(s, lang) {
  // In Japanese running text a Latin run is a name ("Tatsuya Shimomoto", "M1 Mac", "Claude Code"), so it stays on
  // one line; a bracket after it may then start the next line, so a long name and its gloss never overflow a phone.
  if (lang === 'ja') {
    const h = txt(s, lang)
      .replace(/(?<=[A-Za-z0-9.+#-]) (?:<wbr>)?(?=[A-Za-z0-9])/g, '&nbsp;')
      .replace(/(?<=[A-Za-z0-9])\u2060(?=[（「『【〔])/g, '<wbr>');
    // Tie the last phrases until the tail holds at least 5 characters, so no line ends a paragraph on 「せる。」 alone.
    const parts = h.split('<wbr>');
    const shown = (x) => x.replace(/<[^>]*>|&[a-z]+;|\u2060/g, '').length;
    let n = 1;
    while (n < Math.min(3, parts.length) && shown(parts.slice(-n).join('')) < 5) n++;
    return n > 1 || parts.length > 1 ? [...parts.slice(0, -n), `<span class="tie">${parts.slice(-n).join('<wbr>')}</span>`].join('<wbr>') : h;
  }
  // Tie words onto the last one until the tail is at least 8 letters, so it never stands as a short last line.
  const w = esc(s).split(' ');
  let n = 1;
  while (n < Math.min(4, w.length) && w.slice(-n).join('').length < 8) n++;
  // A nowrap span, not &nbsp;: Charter draws its no-break space (U+00A0) twice as wide as a space (1139 vs 569 units).
  return n > 1 ? [...w.slice(0, -n), `<span class="tie">${w.slice(-n).join(' ')}</span>`].join(' ') : w.join(' ');
}

const paths = {
  en: { home: '/', about: '/about/', writing: '/writing/' },
  ja: { home: '/ja/', about: '/ja/about/', writing: '/ja/writing/' },
};
const other = (lang) => (lang === 'en' ? 'ja' : 'en');
const ogLocale = { en: 'en_US', ja: 'ja_JP' };

// ---------- Sentence ----------
// The root text with its phrases linked. The plain text must equal the bio (EN) exactly.
function sentence(c, base = '') {
  // English: a line may turn over only between the phrases of `phrasing` ("|"); every other space is tied.
  // [ ... ] marks phrases kept together on one line when they fit (an inline-block), like the Japanese "keep".
  let breakAt = null;
  const opens = new Set();
  const closes = new Set();
  if (c.phrasing) {
    if (c.phrasing.replace(/[[\]]/g, '').replaceAll('|', ' ') !== c.bio) throw new Error(`phrasing drift:\n${c.phrasing}\n${c.bio}`);
    breakAt = new Set();
    let i = 0;
    for (const ch of c.phrasing) {
      if (ch === '[') opens.add(i);
      else if (ch === ']') closes.add(i);
      else { if (ch === '|') breakAt.add(i); i++; }
    }
  }
  let offset = 0;
  const parts = c.sentence.map((p) => {
    let t;
    let lead = ''; // a group that opens where this part starts, kept outside its link
    if (breakAt) {
      const chars = [...p.text];
      if (p.link && chars.some((_, k) => (k > 0 && opens.has(offset + k)) || closes.has(offset + k))) throw new Error(`phrasing group splits the link "${p.text}"`);
      t = chars.map((ch, k) => (k > 0 && opens.has(offset + k) ? '\uE000keep\uE002' : '') + (closes.has(offset + k) ? '\uE001' : '') + (ch === ' ' && !breakAt.has(offset + k) ? '&nbsp;' : esc(ch))).join('');
      if (opens.has(offset)) lead = '\uE000keep\uE002';
      offset += chars.length;
      if (closes.has(offset) && offset === c.bio.length) t += '\uE001';
    } else {
      // A linked phrase never breaks inside (no <wbr>), so its underline stays on one line.
      t = p.link ? (c.lang === 'ja' ? tieMixed(esc(p.text)) : esc(p.text)) : txt(p.text, c.lang);
    }
    // Japanese: a phrase may break after 、 even when the next phrase is a link (BudouX sees each part alone).
    if (c.lang === 'ja' && !p.link) t = t.replace(/、$/, '、<wbr>');
    t = lead + (p.link ? `<a href="${base}${p.link}">${t}</a>` : t);
    // Optional groups (Japanese): "keep" moves to the next line whole; "tail" always takes its own line.
    if (p.open) t = `\uE000${p.open}\uE002${t}`;
    if (p.close) t = t.endsWith('<wbr>') ? `${t.slice(0, -5)}\uE001<wbr>` : `${t}\uE001`;
    return t;
  });
  // Each sentence starts its own line, in both languages.
  let html = parts.join('');
  if (c.lang === 'en') {
    const ss = html.split(/\. (?=[A-Z])/);
    html = ss.map((x, i) => `<span class="line">${x}${i < ss.length - 1 ? '.' : ''}</span>`).join(' ');
  }
  if (c.lang === 'ja') html = html.split(/(?<=。)(?!\uE001)|(?<=。\uE001)/).filter((x) => x.replace(/<wbr>/g, '')).map((x) => `<span class="line">${x.replace(/^<wbr>/, '')}</span>`).join('');
  html = html.replace(/\uE000(\w+)\uE002/g, '<span class="$1">').replace(/\uE001/g, '</span>');
  const plain = c.sentence.map((p) => p.text).join('');
  if (c.lang === 'en' && plain !== c.bio) throw new Error(`bio drift:\n${plain}\n${c.bio}`);
  return { html, plain };
}

// ---------- Pieces ----------
function head(c, page, { title, description, path, jsonLd }) {
  const lang = c.lang;
  const alt = paths[other(lang)][page];
  const og = `${ORIGIN}/og/${lang}.png`;
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="author" content="${esc(c.name)}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="${tokens.light.background}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${tokens.dark.background}" media="(prefers-color-scheme: dark)">
<link rel="canonical" href="${ORIGIN}${path}">
<link rel="alternate" hreflang="${lang}" href="${ORIGIN}${path}">
<link rel="alternate" hreflang="${other(lang)}" href="${ORIGIN}${alt}">
<link rel="alternate" hreflang="x-default" href="${ORIGIN}${paths.en[page]}">
<link rel="alternate" type="application/atom+xml" title="${esc(c.writing.feedTitle)}" href="${ORIGIN}${paths[lang].home}feed.xml">
<meta property="og:type" content="${page === 'home' ? 'profile' : 'website'}">
<meta property="og:site_name" content="${esc(c.name)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${ORIGIN}${path}">
<meta property="og:image" content="${og}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(c.name)}: ${esc(sentence(c).plain)}">
<meta property="og:locale" content="${ogLocale[lang]}">
<meta property="og:locale:alternate" content="${ogLocale[other(lang)]}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@shimo4228">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/fonts/${design.typography.display.file}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/site.css">
<script>${REVEAL}</script>
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>\n` : ''}</head>
<body>
<a class="skip-link" href="#main">${esc(c.skip)}</a>
`;
}

// Reveal on scroll (竜也, 2026-10-18, after hiraoku.dev/blog): each item fades up once, over 0.8s, when it comes
// into view. What is already on screen when the page opens is left alone, so nothing blinks out at load. The only script besides the analytics beacon. It hides nothing until it runs, and does nothing where
// motion is reduced or IntersectionObserver is missing, so without it every item is simply there.
const REVEAL = `(()=>{if(!matchMedia('(prefers-reduced-motion: no-preference)').matches||!('IntersectionObserver'in window))return;const d=document.documentElement;d.classList.add('reveal');addEventListener('DOMContentLoaded',()=>{const io=new IntersectionObserver(es=>{let i=0;for(const e of es){if(!e.isIntersecting)continue;e.target.style.transitionDelay=Math.min(i++,5)*90+'ms';e.target.classList.add('in');io.unobserve(e.target)}},{rootMargin:'0px 0px -8% 0px'});const h=innerHeight;document.querySelectorAll('.work,.section-intro,.gloss>.section-title,.entrance-group,.piece,.fact,.year-label,.about-next').forEach(el=>{if(el.getBoundingClientRect().top<h)return;el.classList.add('pending');io.observe(el)})})})()`;

function nav(c, page) {
  const p = paths[c.lang];
  const o = other(c.lang);
  const items = [];
  const here = (k) => (page === k ? ' aria-current="page"' : '');
  items.push(`<li><a href="${p.home}"${here('home')}>${txt(c.nav.home, c.lang)}</a></li>`);
  items.push(`<li><a href="${p.writing}"${here('writing')}>${txt(c.nav.writing, c.lang)}</a></li>`);
  items.push(`<li><a href="${p.about}"${here('about')}>${txt(c.nav.about, c.lang)}</a></li>`);
  items.push(`<li><a href="${paths[o][page] || paths[o].home}" hreflang="${o}" lang="${o}">${esc(c.nav.lang)}</a></li>`);
  const label = c.lang === 'ja' ? 'サイト' : 'Site';
  return `<header class="site-head center"><nav class="site-nav" aria-label="${label}">
  <ul role="list" class="cluster">${items.join('')}</ul>
</nav></header>`;
}

function footer(c) {
  const f = c.footer;
  const scriptTag = BEACON
    ? `\n<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='${JSON.stringify({ token: BEACON })}'></script>`
    : '';
  // Code, records and X: the profiles that are the same person, on every page and marked rel="me".
  const me = c.entrances.groups
    .filter((g) => g.place === 'footer')
    .flatMap((g) => g.items)
    .map((i) => {
      const what = i.what && /Sakamaki/.test(i.what) ? (c.lang === 'ja' ? '（Sakamaki）' : ' (Sakamaki)') : '';
      return `<li><a href="${esc(i.href)}" rel="me"${hreflangAttr(i.hreflang)}>${esc(i.name)}${txt(what, c.lang)}</a></li>`;
    })
    .join('');
  return `<footer class="site-foot center">
  <ul role="list" class="cluster">
    ${me}
    <li><a href="${f.hubHref}">${txt(f.hub, c.lang)}</a></li>
    <li><a href="${f.sourceHref}">${txt(f.source, c.lang)}</a></li>
  </ul>
</footer>${scriptTag}
</body>
</html>
`;
}

const hreflangAttr = (h) => (h ? ` hreflang="${h}"` : '');

function entrances(c) {
  const e = c.entrances;
  const label = esc(e.label);
  return `<nav class="entrances" aria-labelledby="entrances-h">
  <h2 id="entrances-h" class="visually-hidden">${label}</h2>
  <dl class="entrance-groups">
    ${e.groups
      .filter((g) => g.place === 'writing')
      .map(
        (g) => `<div class="entrance-group">
      <dt>${txt(g.label, c.lang)}</dt>
      ${g.items
        .map(
          (i) =>
            `<dd><a href="${esc(i.href)}" class="entrance"${i.type ? ` type="${i.type}"` : ' rel="me"'}${hreflangAttr(i.hreflang)}>${esc(i.name)}</a>${i.what ? `<span class="entrance-what">${txt(i.what, c.lang)}</span>` : ''}</dd>`,
        )
        .join('\n      ')}
    </div>`,
      )
      .join('\n    ')}
  </dl>
</nav>`;
}

function work(w, c) {
  const forName = c.lang === 'ja' ? (n) => `（${esc(n)}）` : (n) => ` for ${esc(n)}`;
  const links = w.links
    .map((l) => `<li><a href="${esc(l.href)}">${txt(l.label, c.lang)}<span class="visually-hidden">${forName(w.name)}</span></a></li>`)
    .join('');
  return `<li class="work stack" id="${w.id}">
  <h3 class="work-name"><a href="${esc(w.links[0].href)}">${underlined(clauses(txt(w.name, c.lang), c.lang))}</a></h3>
  <p class="work-line">${prose(w.line, c.lang)}</p>
  <ul role="list" class="work-links cluster">${links}</ul>
</li>`;
}

function section(s, c) {
  return `<section class="gloss" id="${s.id}" aria-labelledby="${s.id}-h">
  <h2 id="${s.id}-h" class="section-title">${s.heading ? txt(s.heading, c.lang) : [].concat(s.quote).map((q) => `<q>${txt(q, c.lang)}</q>`).join('')}</h2>
  ${s.intro ? `<p class="section-intro">${prose(s.intro, c.lang)}</p>\n  ` : ''}<ul role="list" class="works stack">
    ${s.works.map((w) => work(w, c)).join('\n    ')}
  </ul>
</section>`;
}

// ---------- Pages ----------
function personLd(c) {
  const en = content.en;
  return {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    '@id': `${ORIGIN}${paths[c.lang].home}#page`,
    url: `${ORIGIN}${paths[c.lang].home}`,
    inLanguage: c.lang,
    mainEntity: {
      '@type': 'Person',
      '@id': ORCID,
      name: en.name,
      alternateName: en.handle,
      description: en.bio,
      url: `${ORIGIN}/`,
      sameAs: [
        'https://github.com/shimo4228',
        ORCID,
        'https://scholar.google.com/citations?user=56_p8vEAAAAJ',
        'https://openalex.org/A5130593171',
        'https://huggingface.co/Shimo4228',
        'https://dev.to/shimo4228',
        'https://note.com/shimo4228',
        'https://shimo4228.substack.com',
        'https://x.com/shimo4228',
        'https://note.com/sakamaki4228',
        'https://x.com/sakamakiuzutaro',
        HUB,
      ],
    },
  };
}

function home(c) {
  const s = sentence(c);
  const description = c.lang === 'en' ? c.bio : s.plain;
  return `${head(c, 'home', { title: c.name, description, path: paths[c.lang].home, jsonLd: personLd(c) })}${nav(c, 'home')}
<main id="main" class="center page">
  <section class="intro" aria-labelledby="name">
    <h1 id="name" class="name">${esc(c.name)}</h1>
    <p class="sentence">${s.html}</p>
  </section>
  ${c.sections.map((x) => section(x, c)).join('\n  ')}
</main>
${footer(c)}`;
}

function about(c) {
  const a = c.about;
  const title = c.lang === "ja" ? `${c.name} について` : `About ${c.name}`;
  // A fact links only its noun (linkText), not the whole sentence.
  const value = (f) =>
    f.linkText
      ? `${txt(f.before, c.lang)}<a href="${esc(f.href)}">${c.lang === 'ja' ? tieMixed(esc(f.linkText)) : (f.linkText.includes(' ') ? `<span class="tie">${esc(f.linkText)}</span>` : esc(f.linkText))}</a>${prose(f.after, c.lang)}`
      : f.href
        ? `<a href="${esc(f.href)}">${esc(f.value)}</a>`
        : f.lang && f.lang !== c.lang ? esc(f.value) : prose(f.value, c.lang);
  const facts = a.facts
    .map((f) => `<div class="fact"><dt>${txt(f.label, c.lang)}</dt><dd${f.lang && f.lang !== c.lang ? ` lang="${f.lang}"` : ''}>${value(f)}</dd></div>`)
    .join('\n    ');
  return `${head(c, 'about', { title, description: a.paragraphs[0], path: paths[c.lang].about })}${nav(c, 'about')}
<main id="main" class="center page">
  <section class="gloss about writing-head" aria-labelledby="about-h">
    <p class="section-title"><a href="${paths[c.lang].home}">${esc(c.name)}</a></p>
    <div class="about-body">
      <h1 id="about-h" class="writing-title">${txt(a.title, c.lang)}</h1>
      ${a.paragraphs.map((p) => `<p class="section-intro">${prose(p, c.lang)}</p>`).join('\n      ')}
      <ul role="list" class="about-next cluster">${a.next.map((n) => `<li><a href="${n.href}">${txt(n.text, c.lang)}</a></li>`).join('')}</ul>
    </div>
  </section>
  <dl class="facts">
    ${facts}
  </dl>
</main>
${footer(c)}`;
}

// The writing list: one year per row of the rail, each piece a link that leaves (date, title, platform).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (d, lang) => (lang === 'ja' ? `${+d.slice(5, 7)}月${+d.slice(8, 10)}日` : `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`);
// The Japanese technical articles are labelled by what they are, not by where they are hosted; each still links out.
const where = (e, lang) => {
  if (e.platform === 'note' && e.url.includes('/sakamaki4228/')) return lang === 'ja' ? 'note（Sakamaki 名義）' : 'note (as Sakamaki)';
  if (e.platform === 'Zenn') return lang === 'ja' ? '技術記事' : 'article';
  return e.platform;
};

// Feed titles are the author's words as published; only apostrophes and quotes are set typographically, as on the
// rest of the site. A quote at the start or after a space or opening bracket opens; any other closes.
const typographic = (s) =>
  s
    .replace(/([\p{L}\p{N}])'([\p{L}\p{N}])/gu, '$1’$2')
    .replace(/(^|[\s(\[「（])"/gu, '$1“')
    .replace(/"/g, '”')
    .replace(/(^|[\s(\[「（])'/gu, '$1‘')
    .replace(/'/g, '’');

// English article titles: a spaced dash stays with the word before it, a short number or a one-letter word with the
// word after it, and "Claude Code" stays whole. Ties are nowrap spans, since Charter draws U+00A0 twice as wide.
// A word is a run without spaces or tags, or a tie already made, so a later rule never cuts into a tag.
const WORD = '(?:<span class="tie">[^<]*</span>|[^\\s<>]+)';
const tieTitle = (h) =>
  h
    .replace(/Claude Code/g, '<span class="tie">Claude Code</span>')
    .replace(new RegExp(`(${WORD} —)`, 'g'), '<span class="tie">$1</span>')
    .replace(new RegExp(`(?<![\\w’>])(\\d{1,3}|a|A|I) (${WORD})`, 'g'), '<span class="tie">$1 $2</span>')
    // The last two words stay together, so no title ends on one word (Safari does not balance these titles).
    .replace(new RegExp(`(${WORD}) (${WORD})$`), '<span class="tie">$1 $2</span>');

function writing(c) {
  const w = c.writing;
  const lang = c.lang;
  const items = published.filter((i) => i[lang]);
  const years = [...new Set(items.map((i) => i.date.slice(0, 4)))];
  const row = (i) => {
    const e = i[lang];
    const title = typographic(e.title);
    // A title that opens with a quotation mark hangs it, as the section titles do.
    const hang = lang !== 'ja' && /^[“‘]/.test(title) ? ' hang' : '';
    // The hung mark is its own span, set exactly its own width into the margin.
    const english = (h) => (hang ? h.replace(/^([“‘])/, '<span class="hang-mark">$1</span>') : h);
    return `<li class="piece"><a class="piece-title${hang}" href="${esc(e.url)}">${underlined(lang === 'ja' ? clauses(txt(title, lang), lang) : english(tieTitle(esc(title))))}</a><time class="piece-date" datetime="${i.date}">${shortDate(i.date, lang)}</time><span class="piece-where">${txt(where(e, lang), lang)}</span></li>`;
  };
  const groups = years
    .map(
      (y) => `<section class="year" aria-labelledby="y${y}">
    <h2 id="y${y}" class="year-label">${y}</h2>
    <ul role="list" class="pieces">
      ${items.filter((i) => i.date.startsWith(y)).map(row).join('\n      ')}
    </ul>
  </section>`,
    )
    .join('\n  ');
  const o = other(lang);
  return `${head(c, 'writing', { title: lang === 'ja' ? `${c.name} が書いたもの` : `Writing by ${c.name}`, description: w.intro, path: paths[lang].writing })}${nav(c, 'writing')}
<main id="main" class="center page">
  <section class="gloss about writing-head" aria-labelledby="writing-h">
    <p class="section-title"><a href="${paths[lang].home}">${esc(c.name)}</a></p>
    <div class="about-body">
      <h1 id="writing-h" class="writing-title">${txt(w.title, lang)}</h1>
      <p class="section-intro">${prose(w.intro, lang)}</p>
    </div>
  </section>
  ${entrances(c)}
  <div class="years">
  ${groups}
  </div>
  <ul role="list" class="writing-more cluster">
    <li><a href="${paths[o].writing}" hreflang="${o}">${txt(w.other, lang)}</a></li>
    <li><a href="${esc(w.fullHref)}">${txt(w.full, lang)}</a></li>
  </ul>
</main>
${footer(c)}`;
}

function notFound() {
  const en = content.en;
  const ja = content.ja;
  return `${head(en, 'home', { title: en.notFound.title, description: en.notFound.body, path: '/404.html' })
    .replace(/<link rel="canonical"[^>]*>\n/, '')
    .replace(/<link rel="alternate"[^>]*>\n/g, '')
    .replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="robots" content="noindex">')}${nav(en, 'notfound')}
<main id="main" class="center page">
  <section class="lost" aria-labelledby="lost-en">
    <h1 id="lost-en" class="lost-title">${esc(en.notFound.title)}</h1>
    <p>${esc(en.notFound.body)}</p>
    <p class="sentence sentence--small">${sentence(en, '/').html}</p>
  </section>
  <section class="lost" lang="ja" aria-labelledby="lost-ja">
    <h2 id="lost-ja" class="lost-title">${txt(ja.notFound.title, 'ja')}</h2>
    <p>${txt(ja.notFound.body, 'ja')}</p>
    <p class="sentence sentence--small">${sentence(ja, '/ja/').html}</p>
  </section>
</main>
${footer(en)}`;
}

// ---------- Icons ----------
// Newsreader's opening quotation mark (U+201C), drawn from the font's outline, on the accent.
const QUOTE_PATH =
  'M392 1300Q295 1259 258.5 1217.5Q222 1176 222 1131Q222 1102 242.5 1081.5Q263 1061 289.5 1045.5Q316 1030 336.5 1016.5Q357 1003 357 988Q357 934 322.0 899.5Q287 865 228 865Q169 865 129.0 906.0Q89 947 89 1023Q89 1100 114.5 1160.0Q140 1220 199.5 1270.5Q259 1321 359 1367ZM742 1300Q645 1259 608.5 1217.5Q572 1176 572 1131Q572 1102 592.5 1081.5Q613 1061 639.5 1045.5Q666 1030 686.5 1016.5Q707 1003 707 988Q707 934 672.0 899.5Q637 865 578 865Q519 865 479.0 906.0Q439 947 439 1023Q439 1100 464.5 1160.0Q490 1220 549.5 1270.5Q609 1321 709 1367Z';

function favicon() {
  const s = 26 / 653;
  const path = `<path transform="translate(16 15.5) scale(${s.toFixed(5)} -${s.toFixed(5)}) translate(-415.5 -1116)" d="${QUOTE_PATH}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><style>rect{fill:${tokens.light.background}}path{fill:${tokens.light.accent}}@media (prefers-color-scheme:dark){rect{fill:${tokens.dark.background}}path{fill:${tokens.dark.accent}}}</style><rect width="32" height="32" rx="7"/>${path}</svg>\n`;
}

// ---------- Write ----------
rmSync(dist, { recursive: true, force: true });
const out = (p, s) => {
  mkdirSync(dirname(join(dist, p)), { recursive: true });
  writeFileSync(join(dist, p), s);
};

const pages = new Map();
for (const lang of ['en', 'ja']) {
  pages.set(`${paths[lang].home.slice(1)}index.html`, home(content[lang]));
  pages.set(`${paths[lang].about.slice(1)}index.html`, about(content[lang]));
  pages.set(`${paths[lang].writing.slice(1)}index.html`, writing(content[lang]));
}
pages.set('404.html', notFound());

// The Japanese display face, cut down to the kanji, kana and punctuation the display roles use.
const DISPLAY_ROLES = ['name', 'sentence', 'section-title', 'lost-title', 'writing-title'];
function displayText(html) {
  let text = '';
  const open = /<([a-z0-9]+)\b[^>]*\bclass="([^"]*)"[^>]*>/g;
  let m;
  while ((m = open.exec(html))) {
    if (!m[2].split(/\s+/).some((c) => DISPLAY_ROLES.includes(c))) continue;
    const tag = new RegExp(`<(/?)${m[1]}\\b[^>]*>`, 'g');
    tag.lastIndex = open.lastIndex;
    let depth = 1;
    let t;
    while (depth && (t = tag.exec(html))) depth += t[1] ? -1 : 1;
    text += html.slice(open.lastIndex, t ? t.index : html.length).replace(/<[^>]*>/g, '');
    open.lastIndex = tag.lastIndex;
  }
  return text;
}
const ja = design.typography.displayJa;
// 「」『』 come from <q> generated content, which the page text never shows, so they are added by hand.
const jaChars = [...new Set([...[...pages.values()].map(displayText).join('') + '「」『』'].filter((ch) => ch.codePointAt(0) >= 0x2e80))].sort();
const jaFont = await subsetFont(readFileSync(join(root, ja.source)), jaChars.join(''), { targetFormat: 'woff2' });
const jaFile = `shippori-mincho-display.${createHash('sha256').update(jaFont).digest('hex').slice(0, 10)}.woff2`;
const jaRange = jaChars.map((ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase()}`).join(', ');
const jaFace = `/* ${jaChars.length} characters from the display roles, subset from ${ja.source} (SIL OFL 1.1, fonts/OFL.txt). */
@font-face {
  font-family: "${ja.family}";
  src: url("/fonts/${jaFile}") format("woff2");
  font-weight: ${ja.weight};
  font-style: normal;
  font-display: swap;
  unicode-range: ${jaRange};
}
`;

const css = tokens.css + jaFace + '\n' + readFileSync(join(here, 'site.css'), 'utf8');
out('site.css', css);
// The stylesheet URL carries a hash of its content, so a publish reaches visitors at once instead of after the
// browser's cached copy (GitHub Pages: 10 minutes) runs out.
const cssHash = createHash('sha256').update(css).digest('hex').slice(0, 10);
mkdirSync(join(dist, 'fonts'), { recursive: true });
copyFileSync(join(root, 'node_modules/@fontsource/newsreader/files', design.typography.display.file), join(dist, 'fonts', design.typography.display.file));
writeFileSync(join(dist, 'fonts', jaFile), jaFont);
copyFileSync(join(root, 'site/fonts/ShipporiMincho-OFL.txt'), join(dist, 'fonts', 'OFL.txt'));
for (const [p, html] of pages) out(p, html.replace('href="/site.css"', `href="/site.css?v=${cssHash}"`));
out('favicon.svg', favicon());
out(
  'robots.txt',
  `# The user site's robots.txt also covers the hub at /shimo4228/. Nothing is blocked.
User-agent: *
Allow: /

Sitemap: ${ORIGIN}/sitemap.xml
Sitemap: ${ORIGIN}/shimo4228/sitemap.xml
`,
);
const urlEntry = (page) => ['en', 'ja']
  .map(
    (lang) => `  <url>
    <loc>${ORIGIN}${paths[lang][page]}</loc>
    <xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}${paths.en[page]}"/>
    <xhtml:link rel="alternate" hreflang="ja" href="${ORIGIN}${paths.ja[page]}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}${paths.en[page]}"/>
  </url>`,
  )
  .join('\n');
out(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urlEntry('home')}
${urlEntry('about')}
${urlEntry('writing')}
</urlset>
`,
);
// Atom feeds of the writing list, one per language (/feed.xml, /ja/feed.xml), so a reader can follow every new piece
// on every platform in one place. Entries link out to the piece; the summary says where it was published.
const xml = (s) => esc(s).replace(/'/g, '&apos;');
const iso = (pa) => `${pa.replace(' ', 'T')}:00+09:00`;
for (const lang of ['en', 'ja']) {
  const c = content[lang];
  const items = published.filter((i) => i[lang]).slice(0, 50);
  const self = `${ORIGIN}${paths[lang].home}feed.xml`;
  const entries = items
    .map((i) => {
      const e = i[lang];
      return `  <entry>
    <title>${xml(e.title)}</title>
    <link rel="alternate" href="${xml(e.url)}"/>
    <id>${xml(e.url)}</id>
    <published>${iso(i.published_at)}</published>
    <updated>${iso(i.published_at)}</updated>
    <summary>${xml(where(e, lang))}</summary>
  </entry>`;
    })
    .join('\n');
  out(
    `${paths[lang].home.slice(1)}feed.xml`,
    `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${lang}">
  <title>${xml(c.writing.feedTitle)}</title>
  <link rel="self" href="${self}"/>
  <link rel="alternate" type="text/html" href="${ORIGIN}${paths[lang].writing}"/>
  <id>${self}</id>
  <updated>${items.length ? iso(items[0].published_at) : new Date().toISOString()}</updated>
  <author><name>${xml(c.name)}</name><uri>${ORIGIN}/</uri></author>
${entries}
</feed>
`,
  );
}
out('.nojekyll', '');
// Google Search Console ownership file for the https://shimo4228.github.io/ property (2026-10-18). Keep it:
// deleting it un-verifies the property. Google's file content is this exact line.
out('googleb056734478b4d8a5.html', 'google-site-verification: googleb056734478b4d8a5.html');
// IndexNow key (the same key as the hub's file at /shimo4228/). A key file covers only the URLs under its own
// directory, so the root copy is what lets the deploy workflow announce the site's pages to Bing and Yandex.
out(`${INDEXNOW_KEY}.txt`, INDEXNOW_KEY);
console.log(`built dist/ (Japanese display face: ${jaChars.length} characters, ${(jaFont.length / 1024).toFixed(1)} KB)`);
