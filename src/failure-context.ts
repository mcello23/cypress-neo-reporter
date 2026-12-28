/// <reference types="cypress" preserve="true" />
import type { FailureContext } from './types';

export interface CommandLogAttributes {
  instrument?: string;
  name?: string;
  displayName?: string;
  message?: unknown;
  state?: string;
  renderProps?: { message?: string } | (() => { message?: string });
  $el?: { is?: (selector: string) => boolean };
}

const DOM_LIMIT = 100_000;
const DATA_URL_LIMIT = 100;
const OUTLINE_LIMIT = 150;
const ENTRY_LIMIT = 500;
const PROBE_MATCHES = 5;
const SIMILAR_LIMIT = 8;
const COLLAPSE_AT = 12;
const KEEP_CHILDREN = 8;
const OVERLAY_SELECTOR = 'dialog, [role=dialog], [role=alertdialog], [aria-modal=true], [popover], [role=menu], [role=listbox], .cdk-overlay-container';
const OUTLINE_SELECTOR = 'a[href], button, input, select, textarea, summary, h1, h2, h3, h4, h5, h6, dialog, [role], [aria-label]';
const SECRET_INPUTS = 'input[type=password], input[type=hidden]';
const VALUE_COMMANDS = /^(?:type|realType|invoke|assert)$/;
const FRAMEWORK_ATTRIBUTE = /^(?:_ng(?:content|host)-|ng-reflect-|data-v-[0-9a-f]{8}$)/;
const SKIPPED_ROLES = new Set(['presentation', 'none', 'generic', 'row', 'rowgroup', 'cell', 'gridcell']);
const COMMON_TOKENS = new Set(['app', 'cdk', 'mat', 'mdc', 'mui', 'ant']);
const IMPLICIT_ROLES: Record<string, string> = {
  a: 'link',
  button: 'button',
  summary: 'button',
  select: 'combobox',
  textarea: 'textbox',
  dialog: 'dialog',
  h1: 'heading 1',
  h2: 'heading 2',
  h3: 'heading 3',
  h4: 'heading 4',
  h5: 'heading 5',
  h6: 'heading 6'
};
const INPUT_ROLES: Record<string, string> = {
  checkbox: 'checkbox',
  radio: 'radio',
  range: 'slider',
  button: 'button',
  submit: 'button',
  reset: 'button'
};

export function describeCommand({ name, displayName, message, state, renderProps, $el }: CommandLogAttributes): string {
  const rendered = typeof renderProps === 'function' ? renderProps() : renderProps;
  const secret = VALUE_COMMANDS.test(name ?? '') && $el?.is?.('input[type=password]');
  const text = secret ? '[password field]' : rendered?.message || message || '';
  return `${state === 'failed' ? '✘ ' : ''}${displayName || name} ${text}`.trim().slice(0, ENTRY_LIMIT);
}

export function describeCommands(commands: CommandLogAttributes[]): string[] | undefined {
  try {
    return commands.map(describeCommand);
  } catch {
    return undefined;
  }
}

export function captureFailureContext(error: Error | undefined, includeDom: boolean): FailureContext | undefined {
  try {
    const doc = window.top?.document.querySelector<HTMLIFrameElement>('iframe.aut-iframe')?.contentDocument;
    if (!doc?.body || doc.location.href === 'about:blank') return undefined;
    return {
      url: doc.location.href,
      title: doc.title,
      probe: probeFailedQuery(doc, error?.message ?? ''),
      outline: outlineVisibleUi(doc),
      dom: includeDom ? snapshotDom(doc) : undefined
    };
  } catch {
    return undefined;
  }
}

function collapseSpaces(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

function failedQuery(message: string): { selector?: string; content?: string } | null {
  const element = message.match(/Expected to find element: `([^`]+)`, but never found it/);
  if (element) return { selector: element[1] };
  const content = message.match(/Expected to find content: '([\s\S]*?)' (?:within the |but never did)/);
  if (!content) return null;
  return { content: content[1], selector: message.match(/with(?:in)? the selector: '([\s\S]*?)' but never did/)?.[1] };
}

function queryAll(doc: Document, selector: string): Element[] | null {
  try {
    return Cypress.$(selector, doc as unknown as HTMLElement).toArray();
  } catch {
    return null;
  }
}

function isDisabled(el: Element): boolean {
  return (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';
}

function inertCopy<T extends Element>(el: T, deep: boolean): T {
  const copy = el.ownerDocument.implementation.createHTMLDocument('').importNode(el, deep);
  for (const input of [copy, ...Array.from(copy.querySelectorAll(SECRET_INPUTS))]) {
    if (input.matches(SECRET_INPUTS) && input.hasAttribute('value')) input.setAttribute('value', '[redacted]');
  }
  return copy;
}

function describeElement(el: Element): string {
  const tag = inertCopy(el, false).outerHTML.replace(/<\/[\w-]+>$/, '').slice(0, 200);
  const text = collapseSpaces(el.textContent).slice(0, 80);
  const flags = [Cypress.dom.isVisible(el as HTMLElement) ? 'visible' : 'hidden', isDisabled(el) && 'disabled'].filter(Boolean);
  return `${tag}${text ? ` "${text}"` : ''} (${flags.join(', ')})`;
}

function probeFailedQuery(doc: Document, message: string): string[] | undefined {
  const query = failedQuery(message);
  if (!query) return undefined;
  const lines: string[] = [];
  if (query.selector) {
    const matches = queryAll(doc, query.selector);
    if (!matches) {
      lines.push(`Selector \`${query.selector}\` could not be evaluated against the page`);
    } else {
      lines.push(`Selector \`${query.selector}\`: ${matches.length} match${matches.length === 1 ? '' : 'es'} in the whole page`);
      matches.slice(0, PROBE_MATCHES).forEach(el => lines.push(`  ${describeElement(el)}`));
      if (matches.length === 0) lines.push(...brokenSelectorPart(doc, query.selector));
    }
  }
  if (query.content) lines.push(...probeText(doc, query.content, query.selector));
  return lines;
}

function splitTopLevel(selector: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = '';
  let current = '';
  for (const char of selector) {
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '[' || char === '(') {
      depth++;
    } else if (char === ']' || char === ')') {
      depth--;
    } else if (/\s/.test(char) && depth === 0) {
      if (current) parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current) parts.push(current);
  return parts;
}

function brokenSelectorPart(doc: Document, selector: string): string[] {
  const parts = splitTopLevel(selector);
  let matched = 0;
  let count = 0;
  for (let size = 1; size < parts.length; size++) {
    if (/^[>+~]$/.test(parts[size - 1])) continue;
    const found = queryAll(doc, parts.slice(0, size).join(' '))?.length ?? 0;
    if (found === 0) break;
    matched = size;
    count = found;
  }
  const breaking = parts.slice(matched).find(part => !/^[>+~]$/.test(part)) ?? selector;
  const position =
    matched > 0
      ? `  Matches up to \`${parts.slice(0, matched).join(' ')}\` (${count}), breaks at \`${breaking}\``
      : `  Nothing matches \`${breaking}\``;
  return [position, ...similarNames(doc, breaking)];
}

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(token => token.length >= 3 && !COMMON_TOKENS.has(token));
}

function similar(target: string, candidates: string[]): string[] {
  const wanted = tokens(target);
  const lower = target.toLowerCase();
  return [...new Set(candidates)]
    .map(candidate => {
      const value = candidate.toLowerCase();
      const shared = tokens(candidate).filter(token => wanted.includes(token)).length;
      const contains = value.length >= 3 && (value.includes(lower) || lower.includes(value));
      return { candidate, score: shared + (contains ? 1 : 0) };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, SIMILAR_LIMIT)
    .map(({ candidate }) => candidate);
}

function similarLine(missing: string, value: string, candidates: string[]): string {
  const found = similar(value, candidates);
  return `  No element has ${missing}; ${found.length ? `similar in the page: ${found.join(', ')}` : 'nothing similar in the page'}`;
}

function similarNames(doc: Document, compound: string): string[] {
  const lines: string[] = [];
  const all = (selector: string) => Array.from(doc.querySelectorAll(selector));
  for (const [part, attribute, value] of compound.matchAll(/\[([\w-]+)\s*[~|^$*]?=\s*["']?([^"'\]]*)["']?\s*\]/g)) {
    if (queryAll(doc, part)?.length) continue;
    lines.push(similarLine(part, value, all(`[${attribute}]`).map(el => el.getAttribute(attribute) ?? '')));
  }
  const bare = compound.replace(/\[[^\]]*\]|\([^)]*\)/g, '');
  for (const [, className] of bare.matchAll(/\.([\w-]+)/g)) {
    if (doc.getElementsByClassName(className).length > 0) continue;
    lines.push(similarLine(`class "${className}"`, className, all('[class]').flatMap(el => Array.from(el.classList))));
  }
  for (const [, id] of bare.matchAll(/#([\w-]+)/g)) {
    if (doc.getElementById(id)) continue;
    lines.push(similarLine(`id "${id}"`, id, all('[id]').map(el => el.id)));
  }
  const tag = bare.match(/^[a-z]\w*-[\w-]+/i)?.[0];
  if (tag && doc.getElementsByTagName(tag).length === 0) {
    lines.push(similarLine(`tag <${tag}>`, tag, all('body *').map(el => el.localName).filter(name => name.includes('-'))));
  }
  return lines;
}

function textMatcher(content: string): (text: string) => boolean {
  const pattern = content.match(/^\/([\s\S]+)\/([a-z]*)$/);
  if (pattern) {
    const regex = new RegExp(pattern[1], [...new Set(`${pattern[2].replace(/[gy]/g, '')}i`)].join(''));
    return text => regex.test(text);
  }
  const wanted = collapseSpaces(content).toLowerCase();
  return text => text.toLowerCase().includes(wanted);
}

function probeText(doc: Document, content: string, scope?: string): string[] {
  const matches = textMatcher(content);
  const holders = new Set<Element>();
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent && !parent.closest('script, style, noscript') && matches(collapseSpaces(node.textContent))) holders.add(parent);
  }
  const scoped = scope ? queryAll(doc, scope) : null;
  return [
    `Text '${content}': ${holders.size} element${holders.size === 1 ? '' : 's'} with it, ignoring case`,
    ...Array.from(holders)
      .slice(0, PROBE_MATCHES)
      .map(el => `  ${describeElement(el)}${scoped ? `, ${scoped.some(root => root.contains(el)) ? 'inside' : 'outside'} the selector` : ''}`)
  ];
}

function roleOf(el: Element): string {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit.split(/\s+/)[0];
  if (el.localName === 'input') return INPUT_ROLES[(el as HTMLInputElement).type] ?? 'textbox';
  return IMPLICIT_ROLES[el.localName] ?? el.localName;
}

function accessibleName(el: Element): string {
  const labelledBy = el
    .getAttribute('aria-labelledby')
    ?.split(/\s+/)
    .map(id => el.ownerDocument.getElementById(id)?.textContent ?? '')
    .join(' ');
  const name =
    el.getAttribute('aria-label') ||
    labelledBy ||
    (el as HTMLInputElement).labels?.[0]?.textContent ||
    el.getAttribute('placeholder') ||
    el.getAttribute('title') ||
    (el.localName === 'select' ? '' : el.textContent);
  return collapseSpaces(name).slice(0, 80);
}

function uiState(el: Element): string[] {
  const input = el as HTMLInputElement;
  const holdsText = ['textarea', 'select'].includes(el.localName) || (el.localName === 'input' && input.type !== 'password');
  const value = holdsText ? input.value : '';
  return [
    isDisabled(el) && 'disabled',
    el.getAttribute('aria-expanded') && `expanded=${el.getAttribute('aria-expanded')}`,
    el.getAttribute('aria-selected') === 'true' && 'selected',
    (input.checked === true || el.getAttribute('aria-checked') === 'true') && 'checked',
    value && `value="${value.slice(0, 40)}"`
  ].filter((flag): flag is string => Boolean(flag));
}

function outlineVisibleUi(doc: Document): string[] {
  const visible = Array.from(doc.body.querySelectorAll(OUTLINE_SELECTOR)).filter(
    el => !SKIPPED_ROLES.has(roleOf(el)) && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  );
  const isOverlay = (el: Element) => el.closest(OVERLAY_SELECTOR) !== null;
  const ordered = [...visible.filter(isOverlay), ...visible.filter(el => !isOverlay(el))];
  const lines = ordered.slice(0, OUTLINE_LIMIT).map(el => {
    const name = accessibleName(el);
    const state = uiState(el);
    return `${isOverlay(el) ? '[overlay] ' : ''}${roleOf(el)}${name ? ` "${name}"` : ''}${state.length ? ` [${state.join(', ')}]` : ''}`;
  });
  return ordered.length > OUTLINE_LIMIT ? [...lines, `… ${ordered.length - OUTLINE_LIMIT} more`] : lines;
}

function snapshotDom(doc: Document): string {
  const body = inertCopy(doc.body, true);
  body.querySelectorAll('script, style, link, noscript, template, canvas').forEach(el => el.remove());
  body.querySelectorAll('svg').forEach(svg => svg.replaceChildren());
  for (const el of [body, ...Array.from(body.querySelectorAll('*'))]) {
    for (const { name, value } of Array.from(el.attributes)) {
      if (FRAMEWORK_ATTRIBUTE.test(name)) el.removeAttribute(name);
      else if (value.startsWith('data:') && value.length > DATA_URL_LIMIT) el.setAttribute(name, `${value.slice(0, value.search(/[;,]/))}…`);
    }
    const children = Array.from(el.children);
    for (const tag of new Set(children.map(child => child.localName))) {
      const repeated = children.filter(child => child.localName === tag);
      if (el === body || repeated.length <= COLLAPSE_AT) continue;
      repeated[KEEP_CHILDREN].before(body.ownerDocument.createComment(` ${repeated.length - KEEP_CHILDREN} more <${tag}> `));
      repeated.slice(KEEP_CHILDREN).forEach(child => child.remove());
    }
  }
  if (body.outerHTML.length <= DOM_LIMIT) return body.outerHTML;
  const smallestFirst = Array.from(body.children)
    .map(child => child.outerHTML)
    .sort((a, b) => a.length - b.length)
    .join('\n');
  const end = Math.max(smallestFirst.lastIndexOf('<', DOM_LIMIT), 0);
  return `<!-- children of body, smallest first -->\n${smallestFirst.slice(0, end)}\n<!-- cut: ${smallestFirst.length - end} more characters -->`;
}
