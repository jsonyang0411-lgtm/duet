// A hand-written document model for the page driver's tests: just enough of the DOM (a small HTML parser, a CSS selector engine,
// computed style, a block layout that gives every element a rectangle, elementFromPoint with stacking, open shadow roots, focus,
// events and the default actions of a click) to run the driver's REAL in-page source (PAGE_SOURCE, what is shipped to the tab) in a vm against it.
// It is test infrastructure, not a browser: tools/driver-e2e.mjs is where the same source meets a real Chrome.
//
// Not a test file (no ".test." in the name). Everything here is made up.

import vm from 'node:vm';
import { PAGE_SOURCE } from '../src/page-driver-page.mjs';

const VOID = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source', 'wbr', 'base']);
const BLOCK = new Set(['div', 'p', 'table', 'thead', 'tbody', 'tfoot', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'form', 'section', 'article', 'nav',
    'header', 'footer', 'main', 'aside', 'fieldset', 'dialog', 'body', 'html', 'pre', 'blockquote', 'hr', 'details', 'summary', 'figure', 'caption', 'colgroup']);
const INLINE = new Set(['span', 'a', 'b', 'i', 'em', 'strong', 'label', 'small', 'code', 'u', 's', 'sub', 'sup', 'font', 'br', 'abbr']);
const INLINE_BLOCK = new Set(['button', 'input', 'select', 'textarea', 'img', 'svg', 'canvas', 'video']);
const NONE = new Set(['head', 'script', 'style', 'template', 'title', 'meta', 'link', 'base', 'noscript', 'datalist', 'option', 'optgroup']);
const FOCUSABLE = new Set(['input', 'textarea', 'select', 'button']);
const ENTITIES = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&nbsp;': ' ', '&#160;': ' ', '&#39;': "'" };
const decode = (s) => s.replace(/&(?:lt|gt|amp|quot|nbsp|#160|#39);/g, (m) => ENTITIES[m]);

function syntaxError(message) {
    const e = new Error(message);
    e.name = 'SyntaxError';
    return e;
}

// ------------------------------------------------------------------------------------------------ selectors
function parseSelectorList(text) {
    let i = 0;
    const s = String(text);
    const peek = () => s[i];
    const skipWs = () => { while (i < s.length && /\s/.test(s[i])) i += 1; };
    const ident = () => {
        const m = /^-?[_a-zA-Z -￿][\w -￿-]*/.exec(s.slice(i));
        if (!m) throw syntaxError(`'${s}' is not a valid selector`);
        i += m[0].length;
        return m[0];
    };
    const parseCompound = () => {
        const c = { type: null, ids: [], classes: [], attrs: [], pseudos: [] };
        let any = false;
        if (peek() === '*') { i += 1; any = true; } else if (/[_a-zA-Z -￿-]/.test(peek() ?? '')) { c.type = ident().toLowerCase(); any = true; }
        for (;;) {
            const ch = peek();
            if (ch === '#') { i += 1; c.ids.push(ident()); any = true; }
            else if (ch === '.') { i += 1; c.classes.push(ident()); any = true; }
            else if (ch === '[') {
                i += 1;
                skipWs();
                const name = ident();
                skipWs();
                let op = null;
                let value = null;
                let flag = false;
                if (peek() !== ']') {
                    const m = /^(=|~=|\|=|\^=|\$=|\*=)/.exec(s.slice(i));
                    if (!m) throw syntaxError(`'${s}' is not a valid selector`);
                    op = m[1];
                    i += op.length;
                    skipWs();
                    if (peek() === '"' || peek() === "'") {
                        const q = peek();
                        const end = s.indexOf(q, i + 1);
                        if (end < 0) throw syntaxError(`'${s}' is not a valid selector`);
                        value = s.slice(i + 1, end);
                        i = end + 1;
                    } else value = ident();
                    skipWs();
                    if (/[iI]/.test(peek() ?? '')) { flag = true; i += 1; skipWs(); }
                }
                if (peek() !== ']') throw syntaxError(`'${s}' is not a valid selector`);
                i += 1;
                c.attrs.push({ name: name.toLowerCase(), op, value, flag });
                any = true;
            } else if (ch === ':') {
                i += 1;
                if (peek() === ':') throw syntaxError(`'${s}' is not a valid selector`);
                const name = ident().toLowerCase();
                let arg = null;
                if (peek() === '(') {
                    let depth = 1;
                    const start = i + 1;
                    i += 1;
                    while (i < s.length && depth > 0) { if (s[i] === '(') depth += 1; else if (s[i] === ')') depth -= 1; i += 1; }
                    if (depth !== 0) throw syntaxError(`'${s}' is not a valid selector`);
                    arg = s.slice(start, i - 1);
                }
                if (!['not', 'is', 'where', 'has', 'first-child', 'last-child', 'nth-child', 'disabled', 'enabled', 'checked', 'empty', 'root', 'first-of-type', 'only-child'].includes(name)) {
                    throw syntaxError(`'${s}' is not a valid selector`);
                }
                c.pseudos.push({ name, arg: ['not', 'is', 'where', 'has'].includes(name) ? parseSelectorList(arg) : arg });
                any = true;
            } else break;
        }
        if (!any) throw syntaxError(`'${s}' is not a valid selector`);
        return c;
    };
    const parseComplex = () => {
        const parts = [parseCompound()];
        const combs = [];
        for (;;) {
            const before = i;
            skipWs();
            const ch = peek();
            if (ch === undefined || ch === ',') break;
            let comb = ' ';
            if (ch === '>' || ch === '+' || ch === '~') { comb = ch; i += 1; skipWs(); } else if (i === before) break;
            combs.push(comb);
            parts.push(parseCompound());
        }
        return { parts, combs };
    };
    const list = [];
    skipWs();
    for (;;) {
        list.push(parseComplex());
        skipWs();
        if (peek() === ',') { i += 1; skipWs(); continue; }
        break;
    }
    if (i < s.length) throw syntaxError(`'${s}' is not a valid selector`);
    return list;
}

function matchCompound(el, c) {
    if (c.type && el.localName !== c.type) return false;
    if (c.ids.length && !c.ids.every((id) => el.getAttribute('id') === id)) return false;
    if (c.classes.length) {
        const tokens = (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
        if (!c.classes.every((k) => tokens.includes(k))) return false;
    }
    for (const a of c.attrs) {
        const raw = el.getAttribute(a.name);
        if (raw === null) return false;
        if (a.op === null) continue;
        const v = a.flag ? raw.toLowerCase() : raw;
        const want = a.flag ? a.value.toLowerCase() : a.value;
        if (a.op === '=' && v !== want) return false;
        if (a.op === '~=' && !v.split(/\s+/).includes(want)) return false;
        if (a.op === '|=' && !(v === want || v.startsWith(`${want}-`))) return false;
        if (a.op === '^=' && !(want && v.startsWith(want))) return false;
        if (a.op === '$=' && !(want && v.endsWith(want))) return false;
        if (a.op === '*=' && !(want && v.includes(want))) return false;
    }
    for (const p of c.pseudos) {
        const sibs = el.parentNode ? el.parentNode.children : [el];
        if (p.name === 'not') { if (matchList(el, p.arg)) return false; } else if (p.name === 'is' || p.name === 'where') { if (!matchList(el, p.arg)) return false; } else if (p.name === 'has') {
            if (!el.descendants().some((d) => matchList(d, p.arg))) return false;
        } else if (p.name === 'first-child') { if (sibs[0] !== el) return false; } else if (p.name === 'last-child') { if (sibs[sibs.length - 1] !== el) return false; } else if (p.name === 'only-child') { if (sibs.length !== 1) return false; } else if (p.name === 'first-of-type') { if (sibs.find((x) => x.localName === el.localName) !== el) return false; } else if (p.name === 'nth-child') {
            const n = sibs.indexOf(el) + 1;
            const arg = p.arg.trim().toLowerCase();
            if (arg === 'odd') { if (n % 2 !== 1) return false; } else if (arg === 'even') { if (n % 2 !== 0) return false; } else if (/^\d+$/.test(arg)) { if (n !== Number(arg)) return false; } else throw syntaxError('unsupported nth-child in the stub');
        } else if (p.name === 'disabled') { if (!el.isDisabledControl()) return false; } else if (p.name === 'enabled') { if (!FOCUSABLE.has(el.localName) || el.isDisabledControl()) return false; } else if (p.name === 'checked') { if (!el.checked) return false; } else if (p.name === 'empty') { if (el.childNodes.length) return false; } else if (p.name === 'root') { if (el.localName !== 'html') return false; }
    }
    return true;
}
function matchComplexAt(el, cx, idx) {
    if (!matchCompound(el, cx.parts[idx])) return false;
    if (idx === 0) return true;
    const comb = cx.combs[idx - 1];
    if (comb === '>') return el.parentNode?.nodeType === 1 && matchComplexAt(el.parentNode, cx, idx - 1);
    if (comb === ' ') {
        for (let p = el.parentNode; p && p.nodeType === 1; p = p.parentNode) if (matchComplexAt(p, cx, idx - 1)) return true;
        return false;
    }
    const sibs = el.parentNode ? el.parentNode.children : [];
    const at = sibs.indexOf(el);
    if (comb === '+') return at > 0 && matchComplexAt(sibs[at - 1], cx, idx - 1);
    for (let k = at - 1; k >= 0; k -= 1) if (matchComplexAt(sibs[k], cx, idx - 1)) return true;
    return false;
}
function matchList(el, list) {
    return list.some((cx) => matchComplexAt(el, cx, cx.parts.length - 1));
}

// ------------------------------------------------------------------------------------------------ nodes
let nextOrder = 1;
class Node_ {
    constructor(doc) {
        this.ownerDocument = doc;
        this.parentNode = null;
        this.childNodes = [];
        this.order = nextOrder++;
    }

    get firstChild() { return this.childNodes[0] ?? null; }
    get nextSibling() {
        if (!this.parentNode) return null;
        const at = this.parentNode.childNodes.indexOf(this);
        return this.parentNode.childNodes[at + 1] ?? null;
    }

    get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
    get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
    get isConnected() {
        let cur = this;
        while (cur.parentNode) cur = cur.parentNode;
        if (cur.nodeType === 11) return cur.host.isConnected;
        return cur === this.ownerDocument;
    }

    getRootNode() {
        let cur = this;
        while (cur.parentNode) cur = cur.parentNode;
        return cur;
    }

    contains(other) {
        for (let cur = other; cur; cur = cur.parentNode) if (cur === this) return true;
        return false;
    }

    appendChild(n) {
        if (n.parentNode) n.parentNode.removeChild(n);
        n.parentNode = this;
        this.childNodes.push(n);
        this.ownerDocument?.touch();
        return n;
    }

    insertBefore(n, ref) {
        if (n.parentNode) n.parentNode.removeChild(n);
        n.parentNode = this;
        const at = ref ? this.childNodes.indexOf(ref) : -1;
        if (at < 0) this.childNodes.push(n); else this.childNodes.splice(at, 0, n);
        this.ownerDocument?.touch();
        return n;
    }

    removeChild(n) {
        const at = this.childNodes.indexOf(n);
        if (at >= 0) this.childNodes.splice(at, 1);
        n.parentNode = null;
        this.ownerDocument?.touch();
        return n;
    }

    remove() { this.parentNode?.removeChild(this); }
    descendants() {
        const out = [];
        const walk = (n) => { for (const c of n.childNodes) { if (c.nodeType === 1) { out.push(c); walk(c); } } };
        walk(this);
        return out;
    }

    querySelectorAll(sel) {
        const list = parseSelectorList(sel);
        return this.descendants().filter((e) => matchList(e, list));
    }

    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    getElementById(id) { return this.descendants().find((e) => e.getAttribute('id') === id) ?? null; }
}

class TextNode extends Node_ {
    constructor(doc, data) { super(doc); this.nodeType = 3; this.data = data; }
    get textContent() { return this.data; }
}

class ShadowRoot_ extends Node_ {
    constructor(doc, host) { super(doc); this.nodeType = 11; this.host = host; this.parentNode = null; }
    get textContent() { return this.childNodes.map((c) => c.textContent ?? '').join(''); }
    elementFromPoint(x, y) { return this.ownerDocument.hit(x, y, this); }
    get activeElement() { return this.ownerDocument.activeInShadow(this); }
    get isConnected() { return this.host.isConnected; }
}

class Element_ extends Node_ {
    constructor(doc, tag) {
        super(doc);
        this.nodeType = 1;
        this.localName = tag.toLowerCase();
        this.tagName = tag.toUpperCase();
        this.attrs = new Map();
        this.listeners = new Map();
        this.shadowRoot = null;
        this._value = null;
        this._checked = null;
        this.indeterminate = false;
        this.frameDoc = null;
    }

    getAttribute(n) { return this.attrs.has(n.toLowerCase()) ? this.attrs.get(n.toLowerCase()) : null; }
    hasAttribute(n) { return this.attrs.has(n.toLowerCase()); }
    setAttribute(n, v) { this.attrs.set(n.toLowerCase(), String(v)); this.ownerDocument?.touch(); }
    removeAttribute(n) { this.attrs.delete(n.toLowerCase()); this.ownerDocument?.touch(); }
    get id() { return this.getAttribute('id') ?? ''; }
    get textContent() { return this.childNodes.map((c) => c.textContent ?? '').join(''); }
    set textContent(v) { this.childNodes = []; this.appendChild(new TextNode(this.ownerDocument, String(v))); }
    set innerHTML(html) { this.childNodes = []; parseInto(this.ownerDocument, this, html); this.ownerDocument.touch(); }
    get value() {
        if (this._value !== null) return this._value;
        if (this.localName === 'textarea') return this.textContent;
        return this.getAttribute('value') ?? '';
    }

    set value(v) { this._value = String(v); }
    get checked() { return this._checked !== null ? this._checked : this.hasAttribute('checked'); }
    set checked(v) { this._checked = Boolean(v); }
    get disabled() { return this.isDisabledControl(); }
    get readOnly() { return this.hasAttribute('readonly'); }
    get href() { const h = this.getAttribute('href'); return h === null ? '' : new URL(h, this.ownerDocument.location.href).href; }
    get isContentEditable() {
        for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentNode) {
            const v = cur.getAttribute('contenteditable');
            if (v !== null) return v === '' || v === 'true' || v === 'plaintext-only';
        }
        return false;
    }

    get contentDocument() { return this.frameDoc; }
    get labels() {
        if (!['input', 'textarea', 'select', 'button'].includes(this.localName)) return null;
        const out = [];
        const root = this.getRootNode();
        const all = root.nodeType === 9 ? root.descendants() : root.descendants();
        for (const l of all) {
            if (l.localName !== 'label') continue;
            const f = l.getAttribute('for');
            if (f !== null ? f === this.id && this.id !== '' : l.contains(this)) out.push(l);
        }
        return out;
    }

    isDisabledControl() {
        if (!['button', 'input', 'select', 'textarea', 'fieldset', 'option', 'optgroup'].includes(this.localName)) return false;
        if (this.hasAttribute('disabled')) return true;
        for (let p = this.parentNode; p && p.nodeType === 1; p = p.parentNode) if (p.localName === 'fieldset' && p.hasAttribute('disabled')) return true;
        return false;
    }

    matches(sel) { return matchList(this, parseSelectorList(sel)); }
    closest(sel) {
        const list = parseSelectorList(sel);
        for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentNode) if (matchList(cur, list)) return cur;
        return null;
    }

    /** an open root is `shadowRoot`; a closed one is rendered but invisible to scripts (`shadowRoot` stays null) */
    attachShadow({ mode = 'open' } = {}) {
        const root = new ShadowRoot_(this.ownerDocument, this);
        if (mode === 'closed') this.closedRoot = root; else this.shadowRoot = root;
        return root;
    }
    focus() { this.ownerDocument.focusElement(this); }
    blur() { if (this.ownerDocument.active === this) this.ownerDocument.active = null; }
    select() { this.selected = true; }
    click() { this.ownerDocument.clickElement(this, { synthetic: true }); }
    scrollIntoView() { this.ownerDocument.scrollElementIntoView(this); }
    getBoundingClientRect() { return this.ownerDocument.rectOf(this) ?? { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
    getClientRects() { const r = this.ownerDocument.rectOf(this); return r ? [r] : []; }
    /** the animations and transitions that run on the element: a test puts what it wants into `animations` ({ playState, effect: { getComputedTiming() } }) */
    getAnimations() { return this.animations ?? []; }
    addEventListener(type, fn) { (this.listeners.get(type) ?? this.listeners.set(type, []).get(type)).push(fn); }
    removeEventListener(type, fn) { const l = this.listeners.get(type); if (l) l.splice(l.indexOf(fn), 1); }
    dispatchEvent(ev) { return this.ownerDocument.dispatch(this, ev); }
}

// ------------------------------------------------------------------------------------------------ parser
function parseInto(doc, parent, html) {
    let i = 0;
    const stack = [parent];
    const top = () => stack[stack.length - 1];
    const text = (s) => { if (s) top().appendChild(new TextNode(doc, decode(s))); };
    while (i < html.length) {
        if (html.startsWith('<!--', i)) { const end = html.indexOf('-->', i); i = end < 0 ? html.length : end + 3; continue; }
        if (html[i] === '<' && html[i + 1] === '/') {
            const end = html.indexOf('>', i);
            const name = html.slice(i + 2, end).trim().toLowerCase();
            for (let k = stack.length - 1; k > 0; k -= 1) if (stack[k].localName === name) { stack.length = k; break; }
            i = end + 1;
            continue;
        }
        if (html[i] === '<' && /[a-zA-Z!]/.test(html[i + 1] ?? '')) {
            const m = /^<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/.exec(html.slice(i));
            if (!m) { text(html[i]); i += 1; continue; }
            const el = new Element_(doc, m[1]);
            for (const am of m[2].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
                el.attrs.set(am[1].toLowerCase(), decode(am[2] ?? am[3] ?? am[4] ?? ''));
            }
            top().appendChild(el);
            i += m[0].length;
            if (VOID.has(el.localName) || m[3] === '/') continue;
            if (el.localName === 'script' || el.localName === 'style') {
                const end = html.toLowerCase().indexOf(`</${el.localName}>`, i);
                const body = html.slice(i, end < 0 ? html.length : end);
                el.appendChild(new TextNode(doc, body));
                i = end < 0 ? html.length : end + el.localName.length + 3;
                continue;
            }
            stack.push(el);
            continue;
        }
        const next = html.indexOf('<', i + 1);
        const end = next < 0 ? html.length : next;
        text(html.slice(i, end));
        i = end;
    }
}

function parseCss(css) {
    const rules = [];
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const decls = {};
        for (const d of m[2].split(';')) {
            const k = d.indexOf(':');
            if (k > 0) decls[d.slice(0, k).trim().toLowerCase()] = d.slice(k + 1).trim();
        }
        for (const part of m[1].split(',')) {
            const sel = part.trim();
            if (sel) rules.push({ list: parseSelectorList(sel), decls });
        }
    }
    return rules;
}

// ------------------------------------------------------------------------------------------------ document
export class StubDocument {
    /**
     * @param {string} html       the page (a <style> in it is applied)
     * @param {object} [o]
     * @param {string} [o.url]    location.href
     * @param {number} [o.width]  viewport width
     * @param {number} [o.height] viewport height
     */
    constructor(html = '', { url = 'https://fxg.jinritemai.com/ffa/mshop/homepage/index', width = 1000, height = 600 } = {}) {
        this.nodeType = 9;
        this.ownerDocument = null;
        this.location = new URL(url);
        this.baseURI = url;
        this.innerWidth = width;
        this.innerHeight = height;
        this.scrollX = 0;
        this.scrollY = 0;
        this.active = null;
        this.readyState = 'complete';
        this.visibilityState = 'visible';
        this.focusedWindow = true;
        this.version = 0;
        this.layoutVersion = -1;
        this.boxes = new Map();
        this.rules = [];
        this.rulesVersion = -1;
        this.events = []; // {type, tag, id} of the events that reached an element listener-less page
        this.clicks = []; // every click the default action saw: { el, trusted }
        this.hoverEl = null;
        this.pressed = null;
        this.onNavigate = null;
        this.onScroll = [];
        this.windowListeners = new Map(); // type -> [{ fn, capture }]: what window.addEventListener registered
        this.selection = { selectAllChildren(el) { el.selected = true; } };
        const root = new Element_(this, 'html');
        root.ownerDocument = this;
        this.documentElement = root;
        root.parentNode = this;
        this.childNodes = [root];
        const head = new Element_(this, 'head');
        this.body = new Element_(this, 'body');
        root.appendChild(head);
        root.appendChild(this.body);
        parseInto(this, this.body, html);
        this.touch();
    }

    get children() { return [this.documentElement]; }
    get textContent() { return null; }
    get parentNode() { return null; }
    set parentNode(_) { /* the document has none */ }
    hasFocus() { return this.focusedWindow; }
    descendants() { return [this.documentElement, ...this.documentElement.descendants()]; }
    querySelectorAll(sel) { const list = parseSelectorList(sel); return this.descendants().filter((e) => matchList(e, list)); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    getElementById(id) { return this.descendants().find((e) => e.getAttribute('id') === id) ?? null; }
    get activeElement() { return this.active && this.active.getRootNode().nodeType === 9 ? this.active : this.body; }
    activeInShadow(root) { return this.active && this.active.getRootNode() === root ? this.active : null; }
    createElement(tag) { return new Element_(this, tag); }
    touch() { this.version += 1; }
    add(parent, html) { parseInto(this, parent, html); this.touch(); }

    // ---- style
    rulesNow() {
        if (this.rulesVersion !== this.version) {
            this.rules = this.descendants().filter((e) => e.localName === 'style').flatMap((s) => parseCss(s.textContent));
            this.rulesVersion = this.version;
        }
        return this.rules;
    }

    declared(el) {
        const out = {};
        for (const r of this.rulesNow()) if (matchList(el, r.list)) Object.assign(out, r.decls);
        const inline = el.getAttribute('style');
        if (inline) {
            for (const d of inline.split(';')) {
                const k = d.indexOf(':');
                if (k > 0) out[d.slice(0, k).trim().toLowerCase()] = d.slice(k + 1).trim();
            }
        }
        return out;
    }

    displayOf(el) {
        const d = this.declared(el).display;
        if (d) return d;
        if (el.hasAttribute('hidden')) return 'none';
        if (el.localName === 'dialog') return el.hasAttribute('open') ? 'block' : 'none';
        if (el.localName === 'input' && (el.getAttribute('type') ?? '').toLowerCase() === 'hidden') return 'none';
        if (NONE.has(el.localName)) return 'none';
        if (el.localName === 'tr') return 'table-row';
        if (el.localName === 'td' || el.localName === 'th') return 'table-cell';
        if (INLINE_BLOCK.has(el.localName)) return 'inline-block';
        if (INLINE.has(el.localName)) return 'inline';
        return 'block';
    }

    computed(el) {
        const decl = this.declared(el);
        const parent = el.parentNode?.nodeType === 1 ? this.computed(el.parentNode) : el.parentNode?.host ? this.computed(el.parentNode.host) : null;
        const inherit = (k, dflt) => decl[k] ?? parent?.[k] ?? dflt;
        const link = el.localName === 'a' && el.hasAttribute('href');
        return {
            display: this.displayOf(el),
            visibility: inherit('visibility', 'visible'),
            opacity: decl.opacity ?? '1',
            position: decl.position ?? 'static',
            zIndex: decl['z-index'] ?? 'auto',
            cursor: decl.cursor ?? (link ? 'pointer' : parent?.cursor ?? 'auto'),
            pointerEvents: decl['pointer-events'] ?? parent?.pointerEvents ?? 'auto',
            overflow: decl.overflow ?? 'visible',
        };
    }

    // ---- layout: every element a rectangle (document coordinates; fixed ones are in viewport coordinates)
    layoutNow() {
        if (this.layoutVersion === this.version) return;
        this.layoutVersion = this.version;
        this.boxes = new Map();
        const textW = (s) => Math.ceil(s.replace(/\s+/g, ' ').trim().length * 10);
        const kids = (n) => ((n.shadowRoot ?? n.closedRoot) ? (n.shadowRoot ?? n.closedRoot).childNodes : n.childNodes);
        const explicit = (el) => {
            const r = el.getAttribute('data-rect');
            if (!r) return null;
            const [x, y, w, h] = r.split(',').map(Number);
            return { x, y, w, h };
        };
        const intrinsic = (n) => {
            if (n.nodeType === 3) return textW(n.data);
            const disp = this.displayOf(n);
            if (disp === 'none') return 0;
            const ex = explicit(n);
            if (ex) return ex.w;
            if (n.localName === 'input') return ['checkbox', 'radio'].includes((n.getAttribute('type') ?? '').toLowerCase()) ? 16 : 120;
            if (n.localName === 'img') return 32;
            const parts = kids(n).map(intrinsic);
            const isInline = disp === 'inline' || disp === 'inline-block';
            const w = isInline ? parts.reduce((a, b) => a + b, 0) : Math.max(0, ...parts);
            return Math.max(w + (n.localName === 'button' ? 24 : 0), n.localName === 'button' ? 40 : 0);
        };
        const flow = (parent, x, y, w) => {
            let cx = x;
            let cy = y;
            let lineH = 0;
            const closeLine = () => { if (lineH > 0 || cx > x) { cy += lineH || 0; } cx = x; lineH = 0; };
            for (const n of kids(parent)) {
                if (n.nodeType === 3) {
                    if (!n.data.trim()) continue;
                    const tw = Math.min(w, textW(n.data));
                    if (cx + tw > x + w && cx > x) closeLine();
                    cx += tw;
                    lineH = Math.max(lineH, 24);
                    continue;
                }
                if (n.nodeType !== 1) continue;
                const disp = this.displayOf(n);
                if (disp === 'none') { this.boxes.set(n, null); continue; }
                const pos = this.declared(n).position ?? 'static';
                const ex = explicit(n);
                if (pos === 'fixed' || pos === 'absolute') {
                    const box = ex ?? { x: pos === 'fixed' ? 0 : x, y: pos === 'fixed' ? 0 : y, w: pos === 'fixed' ? this.innerWidth : w, h: pos === 'fixed' ? this.innerHeight : 24 };
                    this.boxes.set(n, { ...box, fixed: pos === 'fixed' });
                    flow(n, box.x, box.y, box.w);
                    continue;
                }
                if (disp === 'block' || disp === 'table' || disp === 'list-item' || disp === 'flex' || disp === 'table-row' || disp === 'table-cell') {
                    closeLine();
                    if (disp === 'table-row') {
                        const cells = kids(n).filter((c) => c.nodeType === 1 && this.displayOf(c) !== 'none');
                        const cw = cells.length ? Math.floor(w / cells.length) : w;
                        let rowH = 0;
                        cells.forEach((c, k) => {
                            const cex = explicit(c);
                            const cbox = cex ?? { x: x + k * cw, y: cy, w: cw, h: 0 };
                            const ch = Math.max(flow(c, cbox.x, cbox.y, cbox.w) - cbox.y, cex ? cex.h : 0);
                            this.boxes.set(c, { x: cbox.x, y: cbox.y, w: cbox.w, h: cex ? cex.h : ch, fixed: false });
                            rowH = Math.max(rowH, cex ? cex.h : ch);
                        });
                        rowH = Math.max(rowH, 30);
                        for (const c of cells) { const b = this.boxes.get(c); if (b && !explicit(c)) b.h = rowH; }
                        this.boxes.set(n, ex ? { ...ex, fixed: false } : { x, y: cy, w, h: rowH, fixed: false });
                        cy += ex ? ex.h : rowH;
                        continue;
                    }
                    const bx = ex ? ex.x : x;
                    const by = ex ? ex.y : cy;
                    const bw = ex ? ex.w : w;
                    let bottom;
                    if (disp === 'flex') {
                        let fx = bx;
                        let fh = 0;
                        for (const c of kids(n)) {
                            if (c.nodeType !== 1 || this.displayOf(c) === 'none') continue;
                            const cw = Math.max(intrinsic(c), 10);
                            const ch = Math.max(flow(c, fx, by, cw) - by, 24);
                            this.boxes.set(c, { x: fx, y: by, w: cw, h: ch, fixed: false });
                            fx += cw;
                            fh = Math.max(fh, ch);
                        }
                        bottom = by + fh;
                    } else bottom = flow(n, bx, by, bw);
                    const h = ex ? ex.h : Math.max(0, bottom - by);
                    this.boxes.set(n, { x: bx, y: by, w: bw, h, fixed: false });
                    if (!ex || ex.y === undefined) cy = by + h; else cy = Math.max(cy, by + h);
                    if (ex) cy = Math.max(cy, by + h);
                    continue;
                }
                // inline / inline-block
                const iw = ex ? ex.w : Math.max(intrinsic(n), 8);
                if (cx + iw > x + w && cx > x) closeLine();
                const ix = ex ? ex.x : cx;
                const iy = ex ? ex.y : cy;
                const inner = flow(n, ix, iy, iw);
                const ih = ex ? ex.h : Math.max(inner - iy, 24);
                this.boxes.set(n, { x: ix, y: iy, w: iw, h: ih, fixed: false });
                if (!ex) { cx += iw; lineH = Math.max(lineH, ih); }
            }
            closeLine();
            return cy;
        };
        const docH = flow(this.body, 0, 0, this.innerWidth);
        this.docHeight = docH;
        this.boxes.set(this.body, { x: 0, y: 0, w: this.innerWidth, h: Math.max(docH, this.innerHeight), fixed: false });
        this.boxes.set(this.documentElement, { x: 0, y: 0, w: this.innerWidth, h: Math.max(docH, this.innerHeight), fixed: false });
    }

    rectOf(el) {
        this.layoutNow();
        const b = this.boxes.get(el);
        if (!b) return null;
        const dx = b.fixed ? 0 : this.scrollX;
        const dy = b.fixed ? 0 : this.scrollY;
        const left = b.x - dx;
        const top = b.y - dy;
        return { x: left, y: top, left, top, right: left + b.w, bottom: top + b.h, width: b.w, height: b.h };
    }

    scrollElementIntoView(el) {
        this.layoutNow();
        const b = this.boxes.get(el);
        if (!b || b.fixed) return;
        this.scrollTo(Math.min(Math.max(0, this.docHeight - this.innerHeight), Math.max(0, b.y + b.h / 2 - this.innerHeight / 2)));
    }

    /** a scroll event fires only when the position changed, as in a browser */
    scrollTo(y) {
        if (y === this.scrollY) return;
        this.scrollY = y;
        this.touch();
        this.fireScroll();
    }

    scrollBy(dy) {
        this.layoutNow();
        this.scrollTo(Math.min(Math.max(0, this.docHeight - this.innerHeight), Math.max(0, this.scrollY + dy)));
    }

    fireScroll() { for (const fn of [...this.onScroll]) fn(this.scrollY); }

    // ---- hit testing
    allDeep(root = this) {
        const out = [];
        const walk = (r) => {
            for (const e of r.descendants()) { out.push(e); if (e.shadowRoot ?? e.closedRoot) walk(e.shadowRoot ?? e.closedRoot); }
        };
        walk(root);
        out.forEach((e, i) => { e.docIndex = i; });
        return out;
    }

    hit(x, y, scope) {
        this.layoutNow();
        const candidates = [];
        const all = this.allDeep(this);
        for (const e of all) {
            const b = this.boxes.get(e);
            if (!b || b.w <= 0 || b.h <= 0) continue;
            const px = b.fixed ? x : x + this.scrollX;
            const py = b.fixed ? y : y + this.scrollY;
            if (px < b.x || px >= b.x + b.w || py < b.y || py >= b.y + b.h) continue;
            const cs = this.computed(e);
            if (cs.visibility !== 'visible' || cs.pointerEvents === 'none') continue;
            let z = 0;
            let positioned = 0;
            for (let cur = e; cur && cur.nodeType === 1; cur = cur.parentNode?.nodeType === 11 ? cur.parentNode.host : cur.parentNode) {
                const cc = this.computed(cur);
                if (cc.position !== 'static') { positioned = 1; if (cc.zIndex !== 'auto') { z = Number(cc.zIndex); break; } }
            }
            candidates.push({ e, key: [z, positioned, e.docIndex] });
        }
        candidates.sort((p, q) => p.key[0] - q.key[0] || p.key[1] - q.key[1] || p.key[2] - q.key[2]);
        let top = candidates.length ? candidates[candidates.length - 1].e : null;
        if (scope === 'deep') return top;
        const want = scope ?? this;
        while (top && top.getRootNode() !== want && top.getRootNode().nodeType === 11) top = top.getRootNode().host;
        if (top && top.getRootNode() !== want && want !== this) return null;
        return top;
    }

    elementFromPoint(x, y) { return this.hit(x, y, this); }
    /** what a real pointer event is dispatched to: the deepest element, shadow trees included (elementFromPoint retargets to the host) */
    deepElementFromPoint(x, y) { return this.hit(x, y, 'deep'); }

    // ---- focus, events, the default actions of a click
    focusElement(el) {
        const focusable = FOCUSABLE.has(el.localName) || (el.localName === 'a' && el.hasAttribute('href')) || el.hasAttribute('tabindex') || el.isContentEditable;
        if (!focusable || el.isDisabledControl()) return;
        const prev = this.active;
        this.active = el;
        if (prev && prev !== el) this.dispatch(prev, { type: 'blur', bubbles: false });
        if (this.focusedWindow) this.dispatch(el, { type: 'focus', bubbles: false });
    }

    addWindowListener(type, fn, options) {
        const capture = options === true || Boolean(options && options.capture);
        if (!this.windowListeners.has(type)) this.windowListeners.set(type, []);
        this.windowListeners.get(type).push({ fn, capture });
    }

    removeWindowListener(type, fn, options) {
        const capture = options === true || Boolean(options && options.capture);
        const list = this.windowListeners.get(type);
        const at = list ? list.findIndex((l) => l.fn === fn && l.capture === capture) : -1;
        if (at >= 0) list.splice(at, 1);
    }

    /** the elements an event to `target` passes, deepest first (a shadow root continues at its host), then the document */
    pathOf(target) {
        const path = [];
        for (let cur = target; cur; cur = cur.parentNode?.nodeType === 11 ? cur.parentNode.host : cur.parentNode) {
            if (cur.nodeType !== 1) break;
            path.push(cur);
        }
        path.push(this);
        return path;
    }

    /**
     * An event as a browser runs it: the capture listeners of the window first (in the order they were added), then the target and its ancestors (bubbling; the
     * stub has no capture phase below the window), then the bubble listeners of the window. `isTrusted` is true for what the browser itself makes (a pointer, a key,
     * inserted text) and false for what a script makes (element.click()). Returns whether the default action may go on.
     */
    dispatch(target, ev) {
        const path = this.pathOf(target);
        const e = {
            ...ev, target, currentTarget: null, defaultPrevented: false, isTrusted: ev.isTrusted === true, cancelable: ev.cancelable !== false,
            preventDefault() { if (this.cancelable) this.defaultPrevented = true; },
            stopPropagation() { this.stopped = true; },
            stopImmediatePropagation() { this.stopped = true; this.immediate = true; },
            composedPath: () => [...path],
        };
        for (const l of [...(this.windowListeners.get(ev.type) ?? [])]) {
            if (!l.capture) continue;
            e.currentTarget = 'window';
            l.fn(e);
            if (e.immediate) return !e.defaultPrevented;
        }
        if (e.stopped) return !e.defaultPrevented;
        for (const cur of path) {
            if (cur.nodeType !== 1) break;
            e.currentTarget = cur;
            for (const fn of [...(cur.listeners.get(ev.type) ?? [])]) { fn(e); if (e.immediate) break; }
            if (e.stopped || ev.bubbles === false) return !e.defaultPrevented;
        }
        for (const l of [...(this.windowListeners.get(ev.type) ?? [])]) {
            if (l.capture) continue;
            e.currentTarget = 'window';
            l.fn(e);
            if (e.immediate) break;
        }
        return !e.defaultPrevented;
    }

    clickElement(el, { synthetic = false } = {}) {
        this.clicks.push({ el, trusted: !synthetic });
        const proceed = this.dispatch(el, { type: 'click', bubbles: true, cancelable: true, isTrusted: !synthetic });
        if (!proceed) return;
        let target = el;
        const label = el.closest('label');
        if (label && !['input', 'textarea', 'select', 'button'].includes(el.localName)) {
            const f = label.getAttribute('for');
            const control = f ? this.getElementById(f) : label.querySelector('input,textarea,select,button');
            if (control) target = control;
        }
        if (target.localName === 'input' && ['checkbox', 'radio'].includes((target.getAttribute('type') ?? '').toLowerCase()) && !target.isDisabledControl()) {
            target.checked = target.getAttribute('type').toLowerCase() === 'radio' ? true : !target.checked;
            this.dispatch(target, { type: 'input', bubbles: true });
            this.dispatch(target, { type: 'change', bubbles: true });
            if (target !== el) this.dispatch(target, { type: 'click', bubbles: true });
        }
        const a = el.closest('a');
        if (a && a.hasAttribute('href') && !/^javascript:/i.test(a.getAttribute('href')) && this.onNavigate) this.onNavigate(a);
        // a submit control sends its form: the page goes to the form's action (or the control's formaction); the stub does not model the body
        const submitter = el.closest('button,input');
        if (submitter && this.isSubmit(submitter) && !submitter.isDisabledControl() && this.onNavigate) {
            const form = this.formOf(submitter);
            const action = submitter.hasAttribute('formaction') ? submitter.getAttribute('formaction') : form?.getAttribute('action') ?? '';
            if (form && !/^javascript:/i.test(action)) this.onNavigate({ href: new URL(action, this.baseURI).href, submit: true });
        }
        if (target.localName !== 'a') this.focusElement(target);
    }

    isSubmit(el) {
        const type = (el.getAttribute('type') ?? '').toLowerCase();
        if (el.localName === 'button') return type !== 'button' && type !== 'reset';
        return el.localName === 'input' && (type === 'submit' || type === 'image');
    }

    formOf(el) {
        const id = el.getAttribute('form');
        return (id ? this.getElementById(id) : null) ?? el.closest('form');
    }

    mouse(type, x, y) {
        const el = this.deepElementFromPoint(x, y);
        if (type === 'mouseMoved') {
            if (el !== this.hoverEl) {
                if (this.hoverEl) this.dispatch(this.hoverEl, { type: 'mouseleave', bubbles: false });
                this.hoverEl = el;
                if (el) {
                    this.dispatch(el, { type: 'mouseover', bubbles: true });
                    this.dispatch(el, { type: 'mouseenter', bubbles: false });
                }
            }
            return el;
        }
        if (type === 'mousePressed') {
            this.pressed = el;
            this.pointerDownCancelled = false;
            if (el) {
                const go = this.dispatch(el, { type: 'pointerdown', bubbles: true, cancelable: true, isTrusted: true });
                this.pointerDownCancelled = !go;
                if (go) this.dispatch(el, { type: 'mousedown', bubbles: true, cancelable: true, isTrusted: true });
            }
            return el;
        }
        if (type === 'mouseReleased') {
            if (el) {
                this.dispatch(el, { type: 'pointerup', bubbles: true, cancelable: true, isTrusted: true });
                if (!this.pointerDownCancelled) this.dispatch(el, { type: 'mouseup', bubbles: true, cancelable: true, isTrusted: true });
            }
            if (el && this.pressed === el) this.clickElement(el);
            this.pressed = null;
            return el;
        }
        return el;
    }

    /** Input.insertText: the browser asks the page (beforeinput, cancelable) and then changes the focused field */
    insertText(text) {
        const el = this.active;
        if (!el) return false;
        const field = el.localName === 'input' || el.localName === 'textarea';
        if (field && el.readOnly) return false;
        if (!field && !el.isContentEditable) return false;
        if (!this.dispatch(el, { type: 'beforeinput', inputType: 'insertText', data: text, bubbles: true, cancelable: true, isTrusted: true })) return false;
        if (field) el.value = el.selected ? text : el.value + text;
        else if (el.selected) el.textContent = text;
        else el.appendChild(new TextNode(this, text)); // (typing into an editing host does not rebuild what is inside it)
        el.selected = false;
        this.dispatch(el, { type: 'input', bubbles: true });
        return true;
    }

    /**
     * A key that goes down on the focused element: keydown (cancelable), then what the key does when nobody cancelled it — Backspace deletes (after a cancelable
     * beforeinput), Enter on a button, a link or a button-like input is a click. `type` is the protocol's: keyDown / rawKeyDown / keyUp.
     */
    pressKey(key, type = 'keyDown') {
        const el = this.active;
        if (!el) return;
        if (type === 'keyUp') { this.dispatch(el, { type: 'keyup', key, bubbles: true, cancelable: true, isTrusted: true }); return; }
        if (!this.dispatch(el, { type: 'keydown', key, bubbles: true, cancelable: true, isTrusted: true })) return;
        if (key === 'Backspace' && (el.localName === 'input' || el.localName === 'textarea')) {
            if (!this.dispatch(el, { type: 'beforeinput', inputType: 'deleteContentBackward', bubbles: true, cancelable: true, isTrusted: true })) return;
            el.value = el.selected ? '' : el.value.slice(0, -1);
            el.selected = false;
            this.dispatch(el, { type: 'input', bubbles: true });
        } else if (key === 'Enter') {
            const itype = (el.getAttribute('type') ?? '').toLowerCase();
            const activates = el.localName === 'button' || (el.localName === 'a' && el.hasAttribute('href')) || (el.localName === 'input' && ['button', 'submit', 'reset', 'image'].includes(itype));
            if (activates && !el.isDisabledControl()) this.clickElement(el);
        }
    }
}

// ------------------------------------------------------------------------------------------------ running the in-page source
/**
 * Compile the driver's real in-page function into a vm context whose globals are the stub document, and return a caller:
 * `call(op, args)` runs `(${PAGE_SOURCE})(op, args)` and hands back the JSON the way CDP's returnByValue does.
 */
export function pageOver(doc) {
    const sandbox = {
        document: doc,
        URL,
        getSelection: () => doc.selection,
        getComputedStyle: (el) => doc.computed(el),
        addEventListener: (type, fn, options) => doc.addWindowListener(type, fn, options),
        removeEventListener: (type, fn, options) => doc.removeWindowListener(type, fn, options),
        // real timers, but they never keep the test process alive
        setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; },
        clearTimeout: (t) => clearTimeout(t),
    };
    sandbox.window = sandbox;
    Object.defineProperty(sandbox, 'innerWidth', { get: () => doc.innerWidth });
    Object.defineProperty(sandbox, 'innerHeight', { get: () => doc.innerHeight });
    Object.defineProperty(sandbox, 'location', { get: () => doc.location });
    Object.defineProperty(doc.documentElement, 'clientWidth', { get: () => doc.innerWidth, configurable: true });
    Object.defineProperty(doc.documentElement, 'clientHeight', { get: () => doc.innerHeight, configurable: true });
    doc.baseURI = doc.location.href;
    const ctx = vm.createContext(sandbox);
    return {
        ctx,
        sandbox,
        source: PAGE_SOURCE,
        /** evaluate an expression the way Runtime.evaluate does; the value crosses as JSON */
        evaluate(expression) {
            const value = vm.runInContext(expression, ctx);
            return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
        },
        call(op, args) {
            return this.evaluate(`(${PAGE_SOURCE})(${JSON.stringify(op)}, ${JSON.stringify(args ?? {})})`);
        },
    };
}
