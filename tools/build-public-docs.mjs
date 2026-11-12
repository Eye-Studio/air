import { readFile, mkdir, writeFile, access } from 'node:fs/promises';
import { resolve, join, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const escape = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export async function renderPublicDocs(markdown, { root, revision = 'unpublished', validateSources = true }) {
  const sections = [], sources = new Set(), ids = new Set(['content']), fragments = new Set();
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  let title = '', body = '', list = false, code = null, codeLines = [];
  const closeList = () => { if (list) { body += '</ul>'; list = false; } };
  async function inline(text) {
    let html = '', at = 0;
    for (const match of text.matchAll(/`([^`]+)`|\[([^\]]+)\]\(([^\s)]+)\)/g)) {
      html += escape(text.slice(at, match.index));
      if (match[1]) html += `<code>${escape(match[1])}</code>`;
      else {
        const target = match[3];
        let href = target;
        if (target.startsWith('#')) fragments.add(target.slice(1));
        if (!/^https:\/\//.test(target) && !/^#[a-z][a-z0-9-]*$/.test(target)) {
          if (!/^[a-zA-Z0-9_.\/-]+$/.test(target) || target.startsWith('/') || target.split('/').includes('..'))
            throw Error(`Unsafe documentation source link: ${target}`);
          const full = resolve(root, target);
          if (!full.startsWith(resolve(root) + sep)) throw Error('Documentation source escapes repository');
          if (validateSources) await access(full);
          sources.add(target);
          href = `https://github.com/Eye-Studio/air/blob/${encodeURIComponent(revision)}/${target}`;
        } else if (target.startsWith('https://')) {
          const url = new URL(target);
          if (url.username || url.password) throw Error('Credentials in documentation URL');
        }
        html += `<a href="${escape(href)}">${escape(match[2])}</a>`;
      }
      at = match.index + match[0].length;
    }
    return html + escape(text.slice(at));
  }
  for (const line of lines) {
    if (line.startsWith('```')) {
      closeList();
      if (code !== null) { body += `<pre><code>${escape(codeLines.join('\n'))}</code></pre>`; code = null; codeLines = []; }
      else code = line.slice(3);
      continue;
    }
    if (code !== null) { codeLines.push(line); continue; }
    if (!line.trim()) { closeList(); continue; }
    if (line.startsWith('# ')) {
      if (title) throw Error('Documentation needs exactly one title');
      title = line.slice(2); continue;
    }
    const heading = /^## (.+) \{#([a-z][a-z0-9-]*)\}$/.exec(line);
    if (heading) {
      closeList();
      if (ids.has(heading[2])) throw Error(`Duplicate documentation anchor: ${heading[2]}`);
      ids.add(heading[2]); sections.push({ title: heading[1], id: heading[2] });
      body += `<h2 id="${heading[2]}">${escape(heading[1])}</h2>`; continue;
    }
    if (line.startsWith('## ')) throw Error('Every mechanism heading requires an explicit ASCII anchor');
    if (line.startsWith('- ')) {
      if (!list) { body += '<ul>'; list = true; }
      body += `<li>${await inline(line.slice(2))}</li>`;
    } else {
      closeList(); body += line.startsWith('### ') ? `<h3>${await inline(line.slice(4))}</h3>` : `<p>${await inline(line)}</p>`;
    }
  }
  closeList();
  if (!title || !sections.length || code !== null) throw Error('Incomplete public documentation');
  for (const fragment of fragments) if (!ids.has(fragment)) throw Error(`Missing documentation anchor: ${fragment}`);
  const nav = sections.map(s => `<a href="#${s.id}">${escape(s.title)}</a>`).join('');
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Устройство Air Engine: настройки, алгоритмы, стоимость и ограничения механизмов."><title>${escape(title)}</title><link rel="stylesheet" href="/docs/styles.css"></head><body>
<a class="skip" href="#content">К содержимому</a><header><a class="brand" href="/">air <span>ENGINE</span></a><nav aria-label="Сайт"><a href="/ground/">GROUND</a><a href="/">На главную</a></nav></header>
<div class="layout"><aside><p class="eyebrow">ENGINE MANUAL / RU</p><nav aria-label="Механизмы">${nav}</nav></aside><main id="content"><p class="eyebrow">АРХИТЕКТУРА · НАСТРОЙКИ · ОГРАНИЧЕНИЯ</p><h1>${escape(title)}</h1><p class="intro">Документация по коду. Наличие настройки не означает, что функция уже одинаково работает на всех платформах.</p>${body}<footer>Версия исходников: <a href="https://github.com/Eye-Studio/air/tree/${encodeURIComponent(revision)}">${escape(revision)}</a>. Эксперименты не считаются опубликованными возможностями.</footer></main></div></body></html>`;
  return { html, sections, sources: [...sources].sort() };
}

export async function buildPublicDocs({ root, destination, revision, validateSources = true }) {
  const markdown = (await readFile(join(root, 'website/docs/mechanisms.md'), 'utf8')).replaceAll('\r\n', '\n');
  const result = await renderPublicDocs(markdown, { root, revision, validateSources });
  const directory = join(destination, 'docs');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'index.html'), result.html);
  await writeFile(join(directory, 'styles.css'), (await readFile(join(root, 'website/docs/styles.css'), 'utf8')).replaceAll('\r\n', '\n'));
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({ revision,
    contentSha256: createHash('sha256').update(markdown).digest('hex'), sections: result.sections, sources: result.sources }, null, 2));
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [destination, revision = 'unpublished'] = process.argv.slice(2);
  if (!destination) throw Error('Supply an isolated output directory');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const result = await buildPublicDocs({ root, destination: resolve(destination), revision });
  console.log(JSON.stringify({ sections: result.sections.length, sources: result.sources.length }));
}
