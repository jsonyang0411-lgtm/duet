// The part of the page driver that runs INSIDE the page: resolving a target to exactly one element, checking that
// a real click would land on it, describing the page without leaking what it says.
//
// `inPage` is shipped to the tab as source text (`(${inPage.toString()})(op, args)`, the way transport.mjs ships
// pageRequest), evaluated once per call: nothing is left behind — but for the guard of a press (see "the guard of a press" below), which stays for the few
// milliseconds between the last look and the release and takes itself off. So it must stay ONE self-contained function: no imports, no reference to anything
// outside it, only browser globals.
// Every value it returns is plain JSON, and every string in it is either a fixed code, a count, a tag / role /
// class token that passed `token()`, or a label that passed `safeLabel()` (at most 12 characters and at least one
// letter). It never returns page text beyond that, an input's value, a URL or an attribute value. (What leaves the DRIVER is narrower still: the driver says a label
// only when it is the script's own word or a generic word of the page's chrome — page-driver-labels.mjs.)
//
// Targeting rules (they are the safety of the driver, see docs in page-driver.mjs):
//  * a target is exactly ONE visible element; more than one match without `nth` is AMBIGUOUS, never "the first";
//  * text matches the element's own normalised label (whitespace collapsed, nbsp and full-width space as space,
//    one space between two Han characters ignored, exact unless `contains`);
//  * `row` narrows to the smallest table row containing a text — as a WHOLE number or word where the text begins or ends with an ASCII letter or digit (123 is not in
//    1234 or ¥1123.50); none or several rows is an error;
//  * a click point must be hit by the element itself or a descendant (document.elementFromPoint), else COVERED; something that still animates on the way (a dialog
//    fading in or out) is UNSTABLE, and the press waits;
//  * a link or a form that would leave the origin, open a window (its own target, or <base target>), download or reach a logout page is refused before the click (and
//    before Enter); so is a control that says log out, or sits inside one;
//  * a click point over a frame (iframe, frame, object, embed) is refused: the click would go into a document that nothing here can read;
//  * Enter goes to a text field or to the element the step named (KEY_TARGET otherwise);
//  * a press, a text and an Enter are checked again at the instant the browser's own event arrives (the guard): the gesture that reaches anything but what the step
//    named then is cancelled in the page.

export function inPage(op, a) {
    'use strict';
    const win = window;
    const doc = document;
    const MAX_SCAN = 120000;
    const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;
    const SPACES = /[\s\u00a0\u3000]+/g;
    const LOOSE = /[\s\u00a0\u3000\u200b-\u200d\u2060\ufeff]+/g;
    const HAN_GAP = /(\p{Script=Han}) (?=\p{Script=Han})/gu;
    const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'textarea', 'select', 'option', 'optgroup', 'svg', 'canvas', 'head', 'title', 'meta', 'link', 'iframe', 'object', 'embed']);
    const SEM_ROLES = new Set(['button', 'link', 'switch', 'checkbox', 'radio', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'treeitem']);
    const FIELD_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton', 'slider']);
    const HINT_PREFIX = /^(?:ovui|arco|byted|ant|auxo|semi)-/;
    const HINT_TAIL = /(?:^|-)(?:btn|button|link|tab|item|option|switch|checkbox|radio|trigger|tag|action|title)(?:-(?:wrapper|inner|text|content|label|btn))?$/;
    const ROW_CLASS = /(?:^|[^a-z])row(?:[^a-z]|$)|[a-z]Row(?:[^a-z]|$)/;
    const TABLE_CLASS = /(?:^|[^a-z])(?:table|grid|list)(?:[^a-z]|$)|[a-z](?:Table|Grid|List)(?:[^a-z]|$)/;
    const DIALOG_CLASS = /^(?:[a-z0-9]+-)?(?:modal|dialog|popover|popconfirm|drawer)(?:-(?:wrap|root|container|content|inner|box))?$/;
    const DIALOG_ROLE_SELECTOR = '[role="dialog"],[role="alertdialog"],[aria-modal="true"],dialog[open]';
    const DIALOG_CLASS_SELECTOR = '[class*="modal" i],[class*="dialog" i],[class*="popover" i],[class*="popconfirm" i],[class*="drawer" i]';

    // ---------------------------------------------------------------------------------------------- text
    function norm(s) {
        return String(s == null ? '' : s).replace(ZERO_WIDTH, '').replace(SPACES, ' ').trim().replace(HAN_GAP, '$1');
    }
    /** A label that may leave the page: short, with a letter in it, without a long number (an id or a price). */
    function safeLabel(s) {
        const t = norm(s);
        if (!t || Array.from(t).length > 12) return undefined;
        if (!/\p{L}/u.test(t)) return undefined;
        if (/\d{4,}|\d\.\d/.test(t)) return undefined;
        return t;
    }
    function token(s) {
        return typeof s === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(s) ? s : undefined;
    }

    // ---------------------------------------------------------------------------------------------- elements
    const tagOf = (el) => String(el.tagName || '').toLowerCase();
    const attr = (el, n) => {
        const v = el.getAttribute ? el.getAttribute(n) : null;
        return v == null ? '' : String(v);
    };
    const classTokens = (el) => {
        const c = attr(el, 'class');
        return c ? c.split(/\s+/).filter(Boolean) : [];
    };
    const parentOf = (el) => el.parentElement || (el.parentNode && el.parentNode.host) || null;
    const styleOf = (el) => {
        try { return win.getComputedStyle(el); } catch (e) { return null; }
    };
    function roleOf(el) {
        const explicit = attr(el, 'role').trim().toLowerCase().split(/\s+/)[0];
        if (explicit) return explicit;
        const tag = tagOf(el);
        if (tag === 'button' || tag === 'summary') return 'button';
        if (tag === 'a') return el.hasAttribute('href') ? 'link' : '';
        if (tag === 'select') return 'combobox';
        if (tag === 'textarea') return 'textbox';
        if (tag === 'input') {
            const t = (attr(el, 'type') || 'text').toLowerCase();
            if (t === 'checkbox' || t === 'radio') return t;
            if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image') return 'button';
            if (t === 'range') return 'slider';
            if (t === 'search') return 'searchbox';
            if (t === 'hidden') return '';
            return 'textbox';
        }
        return '';
    }

    /** Every element under root in document order, open shadow roots included (their content follows the host). */
    function allElements(root) {
        const out = [];
        const walk = (r) => {
            const list = r.querySelectorAll('*');
            for (let i = 0; i < list.length; i += 1) {
                out.push(list[i]);
                if (out.length > MAX_SCAN) throw new Error('SCAN_LIMIT');
                if (list[i].shadowRoot) walk(list[i].shadowRoot);
            }
        };
        if (root.nodeType === 1 && root.shadowRoot) walk(root.shadowRoot);
        walk(root);
        return out;
    }
    /** querySelectorAll that also looks inside open shadow roots. An invalid selector throws SyntaxError. */
    function deepQueryAll(root, selector) {
        const out = [];
        const seen = new Set();
        const walk = (r) => {
            const list = r.querySelectorAll(selector);
            for (let i = 0; i < list.length; i += 1) {
                if (!seen.has(list[i])) { seen.add(list[i]); out.push(list[i]); }
            }
            const hosts = r.querySelectorAll('*');
            for (let i = 0; i < hosts.length; i += 1) if (hosts[i].shadowRoot) walk(hosts[i].shadowRoot);
        };
        if (root.nodeType === 1 && root.shadowRoot) walk(root.shadowRoot);
        walk(root);
        return out;
    }

    // ---------------------------------------------------------------------------------------------- visibility, state
    const hiddenMemo = new Map();
    /** Is the element or an ancestor display:none / opacity:0 (memoised per call)? */
    function hiddenByAncestors(el) {
        if (!el || el.nodeType !== 1) return false;
        if (hiddenMemo.has(el)) return hiddenMemo.get(el);
        const cs = styleOf(el);
        let hidden = !cs || cs.display === 'none' || (cs.opacity !== '' && Number(cs.opacity) === 0);
        if (!hidden) hidden = hiddenByAncestors(parentOf(el));
        hiddenMemo.set(el, hidden);
        return hidden;
    }
    function visible(el) {
        if (!el || !el.isConnected) return false;
        if (hiddenByAncestors(el)) return false;
        const cs = styleOf(el);
        if (cs && (cs.visibility === 'hidden' || cs.visibility === 'collapse')) return false;
        const rects = el.getClientRects();
        if (!rects || rects.length === 0) return false;
        for (let i = 0; i < rects.length; i += 1) if (rects[i].width > 0 && rects[i].height > 0) return true;
        return false;
    }
    // What a page writes when it marks a control disabled, besides the attributes the browser knows: a class that ends in "disabled" (ant-btn-disabled, is-disabled,
    // a CSS module's Btn_disabled__2xYz, a camelCase btnDisabled), data-disabled (Radix and Headless UI write it bare), aria-disabled. A class that only mentions the word
    // (disabled-look, btn-disabled-icon, disabledText) or says it is not (not-disabled) is no mark.
    const DISABLED_CLASS = /(?:^|[-_]|[a-z])[Dd]isabled(?:__?[A-Za-z0-9]{3,})?$/;
    const NOT_DISABLED_CLASS = /(?:^|[-_])(?:not|non|un)[-_]?disabled/i;
    const disabledClass = (t) => !NOT_DISABLED_CLASS.test(t) && DISABLED_CLASS.test(t);
    function isDisabled(el) {
        let cur = el;
        for (let depth = 0; cur && cur.nodeType === 1 && depth < 6; depth += 1) {
            if (attr(cur, 'aria-disabled') === 'true') return true;
            if (cur.hasAttribute('data-disabled') && ['', 'true', 'disabled'].indexOf(attr(cur, 'data-disabled').trim().toLowerCase()) >= 0) return true;
            if (depth < 4 && classTokens(cur).some(disabledClass)) return true;
            cur = parentOf(cur);
        }
        try { if (el.matches(':disabled')) return true; } catch (e) { /* no such pseudo-class */ }
        const cs = styleOf(el);
        return Boolean(cs && cs.pointerEvents === 'none');
    }
    /**
     * Is something on its way to the element: it or an ancestor runs a finite CSS animation or transition (or a script's) right now? A dialog that fades in or out is not
     * what a person sees "there" — the one that is fading out can still be hit while the next one is about to open. The press waits until what animates has stopped. One
     * that never ends (a spinner) does not count, nor does a finished or paused one.
     */
    function unsettled(el) {
        for (let cur = el, d = 0; cur && cur.nodeType === 1 && d < 40; cur = parentOf(cur), d += 1) {
            let list = [];
            try { list = typeof cur.getAnimations === 'function' ? cur.getAnimations() : []; } catch (e) { list = []; }
            for (let i = 0; i < list.length; i += 1) {
                if (list[i].playState !== 'running') continue;
                let timing = null;
                try { timing = list[i].effect && typeof list[i].effect.getComputedTiming === 'function' ? list[i].effect.getComputedTiming() : null; } catch (e) { timing = null; }
                if (timing && timing.iterations !== Infinity && timing.endTime !== Infinity) return true;
            }
        }
        return false;
    }
    function isPointerRoot(el) {
        const cs = styleOf(el);
        if (!cs || cs.cursor !== 'pointer') return false;
        const p = parentOf(el);
        const ps = p ? styleOf(p) : null;
        return !ps || ps.cursor !== 'pointer';
    }

    // ---------------------------------------------------------------------------------------------- text of elements
    /** The rendered text of an element, normalised: hidden subtrees and form-control values left out, a space between elements. */
    function textOf(el) {
        const parts = [];
        let budget = 30000;
        const walk = (node) => {
            if (budget <= 0) return;
            if (node.nodeType === 3) {
                const d = node.data || '';
                parts.push(d);
                budget -= d.length;
                return;
            }
            if (node.nodeType !== 1) return;
            if (SKIP_TAGS.has(tagOf(node))) return;
            if (node !== el) {
                const cs = styleOf(node);
                if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return;
                parts.push(' ');
            }
            if (node.shadowRoot) for (let c = node.shadowRoot.firstChild; c; c = c.nextSibling) walk(c);
            for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
            if (node !== el) parts.push(' ');
        };
        walk(el);
        return norm(parts.join(''));
    }
    function labelOf(el) {
        const tag = tagOf(el);
        if (tag === 'input') {
            const t = (attr(el, 'type') || 'text').toLowerCase();
            if (t === 'button' || t === 'submit' || t === 'reset') return norm(attr(el, 'value'));
            return norm(attr(el, 'aria-label'));
        }
        return textOf(el) || norm(attr(el, 'aria-label')) || norm(attr(el, 'title'));
    }
    const matches = (label, needle, contains) => (contains ? label.indexOf(needle) >= 0 : label === needle);

    // ---------------------------------------------------------------------------------------------- what is clickable
    function rankOf(el) {
        const tag = tagOf(el);
        if (tag === 'button' || tag === 'a' || tag === 'summary') return 2;
        if (tag === 'input') {
            const t = (attr(el, 'type') || 'text').toLowerCase();
            return t === 'button' || t === 'submit' || t === 'reset' ? 2 : 0;
        }
        if (SEM_ROLES.has(attr(el, 'role').trim().toLowerCase().split(/\s+/)[0])) return 2;
        if (tag === 'label') return 1;
        const tokens = classTokens(el);
        for (let i = 0; i < tokens.length; i += 1) if (HINT_PREFIX.test(tokens[i]) && HINT_TAIL.test(tokens[i])) return 1;
        if (el.hasAttribute('onclick')) return 1;
        const ti = attr(el, 'tabindex').trim();
        if (ti !== '' && Number.isFinite(Number(ti)) && Number(ti) >= 0) return 1;
        return 0;
    }
    /** Of two candidates with the same label, one inside the other: which one to drop (decoration inside a control, or a wrapper around one). */
    function dropped(outer, inner) {
        if (outer.rank > inner.rank) return inner;
        if (outer.rank < inner.rank) return outer;
        return outer.rank === 2 ? outer : inner;
    }
    // An element with more than RAW_MAX characters of text is a container, not a control: it is skipped before any work (every ancestor of everything holds a
    // whole page of text, and this is a per-poll cost paid inside the page). Below that, what is hidden inside a control does not count against it: the label
    // is the visible text (labelOf), and a substring match (contains) is refused on a label longer than MAX_CONTAINS_LABEL — it would be a giant wrapper.
    const RAW_MAX = 2000;
    const MAX_CONTAINS_LABEL = 400;
    function actionMatches(root, text, contains) {
        const needle = norm(text);
        if (!needle) return [];
        const loose = needle.replace(/ /g, '');
        const cands = [];
        const els = allElements(root);
        for (let i = 0; i < els.length; i += 1) {
            const el = els[i];
            const tag = tagOf(el);
            if (SKIP_TAGS.has(tag) || tag === 'html' || tag === 'body') continue;
            const isInput = tag === 'input';
            if (!isInput) {
                const raw = el.textContent || '';
                if (raw.length > RAW_MAX) continue;
                if (raw.replace(LOOSE, '').indexOf(loose) < 0 && !attr(el, 'aria-label') && !attr(el, 'title')) continue;
            }
            let rank = rankOf(el);
            if (rank === 0 && !isInput && isPointerRoot(el)) rank = 1;
            if (rank === 0) continue;
            const label = labelOf(el);
            if (contains && label.length > MAX_CONTAINS_LABEL) continue;
            if (matches(label, needle, contains)) cands.push({ el, rank, label });
        }
        const out = cands.filter((c) => !cands.some((o) => {
            if (o === c || o.label !== c.label) return false;
            if (o.el.contains(c.el)) return dropped(o, c) === c;
            if (c.el.contains(o.el)) return dropped(c, o) === c;
            return false;
        }));
        return out.map((c) => c.el);
    }
    /** Text on the page, any element: the innermost elements whose rendered text is (or with `contains`, holds) the text. */
    function anyTextMatches(root, text, contains) {
        const needle = norm(text);
        if (!needle) return [];
        const loose = needle.replace(/ /g, '');
        const hits = [];
        const els = allElements(root);
        for (let i = 0; i < els.length; i += 1) {
            const el = els[i];
            const tag = tagOf(el);
            if (SKIP_TAGS.has(tag) || tag === 'html' || tag === 'body') continue;
            const raw = el.textContent || '';
            if (!raw || raw.length > RAW_MAX) continue;
            if (raw.replace(LOOSE, '').indexOf(loose) < 0) continue;
            if (matches(textOf(el), needle, contains)) hits.push(el);
        }
        return hits.filter((h) => !hits.some((o) => o !== h && h.contains(o)));
    }

    // ---------------------------------------------------------------------------------------------- fields
    function fieldKind(el) {
        const tag = tagOf(el);
        if (tag === 'textarea') return 'textarea';
        if (tag === 'input') {
            const t = (attr(el, 'type') || 'text').toLowerCase();
            return ['text', 'search', 'tel', 'url', 'email', 'number', 'password'].indexOf(t) >= 0 ? 'input' : null;
        }
        const ce = el.hasAttribute('contenteditable') ? attr(el, 'contenteditable').toLowerCase() : null;
        if (ce === '' || ce === 'true' || ce === 'plaintext-only') return 'contenteditable';
        if (attr(el, 'role') === 'textbox' && tag !== 'input') return el.isContentEditable ? 'contenteditable' : null;
        return null;
    }
    const isSecret = (el) => {
        const t = (attr(el, 'type') || '').toLowerCase();
        const ac = attr(el, 'autocomplete').toLowerCase();
        return t === 'password' || /password|one-time-code|cc-number|cc-csc|cc-exp/.test(ac);
    };
    function fieldTexts(el) {
        const out = [];
        const aria = norm(attr(el, 'aria-label'));
        if (aria) out.push(aria);
        const by = attr(el, 'aria-labelledby').trim();
        if (by) {
            by.split(/\s+/).forEach((id) => {
                const n = doc.getElementById(id);
                if (n) out.push(textOf(n));
            });
        }
        const labels = el.labels;
        if (labels) for (let i = 0; i < labels.length; i += 1) out.push(textOf(labels[i]));
        const ph = norm(attr(el, 'placeholder'));
        if (ph) out.push(ph);
        return out.map((s) => norm(s.replace(/^[*＊]\s*/, '').replace(/\s*[:：]\s*$/, ''))).filter(Boolean);
    }
    function fieldsByLabel(root, label, contains) {
        const needle = norm(label);
        if (!needle) return [];
        const list = deepQueryAll(root, 'input,textarea,[contenteditable],[role="textbox"]');
        return list.filter((el) => fieldKind(el) && fieldTexts(el).some((t) => matches(t, needle, contains)));
    }
    const deepActive = () => {
        let cur = doc.activeElement;
        for (let i = 0; i < 20 && cur && cur.shadowRoot && cur.shadowRoot.activeElement; i += 1) cur = cur.shadowRoot.activeElement;
        return cur;
    };
    const fieldLength = (el) => (fieldKind(el) === 'contenteditable' ? (el.textContent || '').length : String(el.value == null ? '' : el.value).length);

    // ---------------------------------------------------------------------------------------------- rows, dialogs
    function isRowEl(el) {
        if (tagOf(el) === 'tr' || attr(el, 'role') === 'row') return true;
        if (!classTokens(el).some((t) => ROW_CLASS.test(t))) return false;
        let p = parentOf(el);
        for (let d = 0; p && p.nodeType === 1 && d < 12; d += 1, p = parentOf(p)) {
            const pt = tagOf(p);
            const pr = attr(p, 'role');
            if (pt === 'table' || pr === 'table' || pr === 'grid' || pr === 'treegrid' || pr === 'rowgroup') return true;
            if (classTokens(p).some((t) => TABLE_CLASS.test(t))) return true;
        }
        return false;
    }
    const ROW_SELECTOR = 'tr,[role="row"],[class*="row" i]';
    const WORDISH = /[A-Za-z0-9_]/;
    const ALNUM = /[A-Za-z0-9]/;
    /**
     * Is `needle` in `text` as a whole? A needle that begins or ends with an ASCII letter or digit must not be a piece of a longer word or number at that edge: 123 is
     * not in 1234, 20251234, a123, sku_123, 123a, 123.50 or ¥1123.50 — when the row of 123 is gone (deleted, on another page, a script run twice) the row of 1234 must
     * not be taken for it. An edge that is anything else (Han text, a space, punctuation) is a plain substring edge.
     */
    function containsWhole(text, needle) {
        const first = needle.charAt(0);
        const last = needle.charAt(needle.length - 1);
        for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
            const end = at + needle.length;
            if (ALNUM.test(first)) {
                const before = text.charAt(at - 1);
                if (before && WORDISH.test(before)) continue;
                if (/\d/.test(first) && (before === '.' || before === ',') && /\d/.test(text.charAt(at - 2))) continue;
            }
            if (ALNUM.test(last)) {
                const after = text.charAt(end);
                if (after && WORDISH.test(after)) continue;
                if (/\d/.test(last) && (after === '.' || after === ',') && /\d/.test(text.charAt(end + 1))) continue;
            }
            return true;
        }
        return false;
    }
    function findRow(root, containing) {
        const needle = norm(containing);
        if (!needle) return { ok: false, code: 'ROW_NOT_FOUND', retry: true };
        const loose = needle.replace(/ /g, '');
        const rows = deepQueryAll(root, ROW_SELECTOR).filter(isRowEl);
        const hit = [];
        for (let i = 0; i < rows.length; i += 1) {
            const raw = rows[i].textContent || '';
            if (raw.replace(LOOSE, '').indexOf(loose) < 0) continue;
            if (!visible(rows[i])) continue;
            if (containsWhole(textOf(rows[i]), needle)) hit.push(rows[i]);
        }
        const smallest = hit.filter((h) => !hit.some((o) => o !== h && h.contains(o)));
        if (smallest.length === 0) return { ok: false, code: 'ROW_NOT_FOUND', retry: true, rows: rows.length };
        if (smallest.length > 1) return { ok: false, code: 'ROW_AMBIGUOUS', n: smallest.length, retry: false };
        return { ok: true, el: smallest[0] };
    }
    function dialogRoots() {
        let list = deepQueryAll(doc, DIALOG_ROLE_SELECTOR).filter(visible);
        if (list.length === 0) {
            list = deepQueryAll(doc, DIALOG_CLASS_SELECTOR).filter((el) => classTokens(el).some((t) => DIALOG_CLASS.test(t))).filter(visible);
        }
        return list.filter((c) => !list.some((o) => o !== c && o.contains(c)));
    }
    function zOf(el) {
        for (let cur = el, d = 0; cur && cur.nodeType === 1 && d < 30; cur = parentOf(cur), d += 1) {
            const cs = styleOf(cur);
            const z = cs ? Number(cs.zIndex) : NaN;
            if (Number.isFinite(z) && cs.position !== 'static') return z;
        }
        return 0;
    }
    function topmostOf(roots) {
        if (roots.length === 1) return roots[0];
        const onTop = roots.filter((r) => {
            const p = pointOf(r, false);
            if (!p) return false;
            const t = hitAt(r, p.x, p.y);
            return t && (t === r || r.contains(t));
        });
        const pool = onTop.length ? onTop : roots;
        let best = pool[0];
        let bestZ = zOf(best);
        for (let i = 1; i < pool.length; i += 1) {
            const z = zOf(pool[i]);
            if (z >= bestZ) { best = pool[i]; bestZ = z; }
        }
        return best;
    }
    function findWithin(w) {
        if (w.dialog) {
            const roots = dialogRoots();
            if (roots.length === 0) return { ok: false, code: 'WITHIN_NOT_FOUND', retry: true };
            return { ok: true, el: topmostOf(roots) };
        }
        let list;
        try {
            list = deepQueryAll(doc, w.selector).filter(visible);
        } catch (e) {
            return { ok: false, code: 'INVALID_SELECTOR', retry: false };
        }
        if (w.nth != null) {
            if (w.nth >= list.length) return { ok: false, code: 'WITHIN_NOT_FOUND', retry: true, n: list.length };
            return { ok: true, el: list[w.nth] };
        }
        if (list.length === 0) return { ok: false, code: 'WITHIN_NOT_FOUND', retry: true };
        if (list.length > 1) return { ok: false, code: 'WITHIN_AMBIGUOUS', n: list.length, retry: false };
        return { ok: true, el: list[0] };
    }
    function scopeOf(q) {
        let root = doc;
        if (q.within) {
            const w = findWithin(q.within);
            if (!w.ok) return { fail: w };
            root = w.el;
        }
        if (q.row) {
            const r = findRow(root, q.row.containing);
            if (!r.ok) return { fail: r };
            root = r.el;
        }
        return { root };
    }

    // ---------------------------------------------------------------------------------------------- resolving a query
    function findAll(q, root) {
        try {
            if (q.selector != null) return { list: deepQueryAll(root, q.selector) };
            if (q.label != null) return { list: fieldsByLabel(root, q.label, q.contains) };
            return { list: q.kind === 'any' ? anyTextMatches(root, q.text, q.contains) : actionMatches(root, q.text, q.contains) };
        } catch (err) {
            if (err && err.name === 'SyntaxError') return { error: { ok: false, code: 'INVALID_SELECTOR', retry: false } };
            throw err;
        }
    }
    function outOfScope(q) {
        // Best effort: iframes are out of scope. Say so when the target exists only inside one that can be read.
        const frames = doc.querySelectorAll('iframe,frame');
        if (frames.length === 0) return {};
        let readable = 0;
        let inFrame = 0;
        for (let i = 0; i < frames.length; i += 1) {
            let d = null;
            try { d = frames[i].contentDocument; } catch (e) { d = null; }
            if (!d || !d.body) continue;
            readable += 1;
            try {
                if (q.selector != null) inFrame += d.querySelectorAll(q.selector).length;
                else {
                    const needle = norm(q.text != null ? q.text : q.label);
                    if (needle && norm(d.body.textContent).indexOf(needle) >= 0) inFrame += 1;
                }
            } catch (e) { /* not searchable */ }
        }
        return { frames: frames.length, crossOrigin: frames.length - readable, inFrame };
    }
    const countIn = (list, fn) => list.reduce((n, el) => n + (fn(el) ? 1 : 0), 0);
    let dialogSet = null;
    const dialogSetOf = () => (dialogSet || (dialogSet = new Set(dialogRoots())));
    function inDialogOf(el) {
        const set = dialogSetOf();
        if (set.size === 0) return false;
        for (let cur = el, d = 0; cur && d < 60; cur = parentOf(cur), d += 1) if (set.has(cur)) return true;
        return false;
    }
    function inRowOf(el) {
        for (let cur = parentOf(el), d = 0; cur && cur.nodeType === 1 && d < 40; cur = parentOf(cur), d += 1) if (isRowEl(cur)) return true;
        return false;
    }
    /** Resolve q to exactly one visible element, or say why not. */
    function resolveOne(q) {
        const sc = scopeOf(q);
        if (sc.fail) return sc.fail;
        // A scope with no target of its own (a scroll step): the container or the row is the target.
        if (q.selector == null && q.text == null && q.label == null) {
            return sc.root === doc ? { ok: false, code: 'NOT_FOUND', total: 0, retry: true } : { ok: true, el: sc.root, n: 1 };
        }
        const found = findAll(q, sc.root);
        if (found.error) return found.error;
        const vis = found.list.filter(visible);
        if (vis.length === 0) {
            const oos = outOfScope(q);
            const base = found.list.length > 0 ? { ok: false, code: 'HIDDEN', total: found.list.length, retry: true } : { ok: false, code: 'NOT_FOUND', total: 0, retry: true };
            if (oos.inFrame > 0) return { ...base, code: 'OUT_OF_SCOPE', ...oos, retry: false };
            return Object.assign(base, oos.frames ? { frames: oos.frames, crossOrigin: oos.crossOrigin } : {});
        }
        if (q.nth != null) {
            if (q.nth >= vis.length) return { ok: false, code: 'NTH_OUT_OF_RANGE', n: vis.length, retry: true };
            return { ok: true, el: vis[q.nth], n: vis.length };
        }
        if (vis.length > 1) {
            return {
                ok: false, code: 'AMBIGUOUS', n: vis.length, retry: false,
                inDialog: countIn(vis, inDialogOf), inRow: countIn(vis, inRowOf), disabled: countIn(vis, isDisabled),
            };
        }
        return { ok: true, el: vis[0], n: 1 };
    }

    // ---------------------------------------------------------------------------------------------- geometry
    /** Scroll el into view (when asked) and return a point inside its visible part, or null. */
    function pointOf(el, scroll) {
        if (scroll) {
            try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (e) { try { el.scrollIntoView(); } catch (e2) { /* ignore */ } }
        }
        const vw = win.innerWidth || doc.documentElement.clientWidth;
        const vh = win.innerHeight || doc.documentElement.clientHeight;
        const rects = el.getClientRects();
        for (let i = 0; i < rects.length; i += 1) {
            const r = rects[i];
            const x0 = Math.max(r.left, 0);
            const y0 = Math.max(r.top, 0);
            const x1 = Math.min(r.right, vw);
            const y1 = Math.min(r.bottom, vh);
            if (x1 - x0 >= 1 && y1 - y0 >= 1) return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
        }
        return null;
    }
    function hitAt(el, x, y) {
        const root = el.getRootNode ? el.getRootNode() : doc;
        const finder = root && root.elementFromPoint ? root : doc;
        return finder.elementFromPoint(x, y);
    }
    const covers = (el, top) => Boolean(top) && (top === el || el.contains(top));
    /**
     * A point over a frame (iframe, frame, object, embed) belongs to what is inside it, and nothing in this page can see that (elementFromPoint stops at the frame's
     * boundary): a click there would press something unknown, in a document the driver cannot read. Never clicked — whether the frame is the target or sits inside it.
     */
    function overFrame(top) {
        const t = tagOf(top);
        return t === 'iframe' || t === 'frame' || t === 'object' || t === 'embed';
    }
    /**
     * A native <select> (elementFromPoint answers the select itself, never one of its options) and a colour input open a popup of the browser's own that nothing over
     * CDP can see or answer and that, in a headed Chrome, may stay on the operator's screen (on macOS a select is a native menu). Custom, div-based selects are not affected.
     */
    function opensNativePopup(top) {
        const sel = top.closest ? top.closest('select') : null;
        return Boolean(sel) || (tagOf(top) === 'input' && (attr(top, 'type') || '').toLowerCase() === 'color');
    }
    function describeTop(top) {
        if (!top) return { by: 'nothing' };
        const tag = token(tagOf(top)) || 'element';
        const cls = classTokens(top).map(token).filter(Boolean)[0];
        return { by: cls ? `${tag}.${cls}` : tag };
    }
    function describe(el) {
        const d = { tag: token(tagOf(el)) || 'element' };
        const role = token(roleOf(el));
        if (role) d.role = role;
        const raw = fieldKind(el) ? fieldTexts(el)[0] || '' : labelOf(el);
        const label = safeLabel(raw);
        if (label) d.label = label;
        if (raw) d.labelChars = Math.min(Array.from(raw).length, 999); // (a number: what the driver says of a label it may not show)
        d.inRow = inRowOf(el);
        d.inDialog = inDialogOf(el);
        return d;
    }
    /** Where a link or a form goes when it says nothing itself: <base target>. (A target attribute of its own wins, even an empty one: that is "this window".) */
    function targetOf(el) {
        if (el.hasAttribute('target')) return attr(el, 'target');
        const b = doc.querySelector('base[target]');
        return b ? attr(b, 'target') : '';
    }
    /** Why a click that follows this address is not allowed: it leaves the site, opens a window, downloads, is not a page, or logs the session out. */
    function whyNot(hrefText, targetText, download) {
        const href = String(hrefText || '').trim();
        if (/^javascript:/i.test(href)) return null;
        const target = String(targetText || '').trim().toLowerCase();
        if (target && target !== '_self' && target !== '_parent' && target !== '_top') return { why: 'new-window' };
        if (download) return { why: 'download' };
        let u;
        try { u = new URL(href, doc.baseURI); } catch (e) { return { why: 'bad-href' }; }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return { why: 'protocol' };
        if (u.origin !== win.location.origin) return { why: 'other-origin' };
        if (/logout/i.test(u.pathname)) return { why: 'logout' };
        const list = Array.isArray(a && a.logout) ? a.logout : [];
        for (let i = 0; i < list.length; i += 1) {
            if (u.pathname === list[i].path || u.pathname.indexOf(`${list[i].path}/`) === 0) return { why: 'logout-page', label: list[i].label };
        }
        return null;
    }
    function ownerForm(el) {
        const id = attr(el, 'form').trim();
        if (id) {
            const f = doc.getElementById(id);
            if (f && tagOf(f) === 'form') return f;
        }
        return el.closest ? el.closest('form') : null;
    }
    function isSubmitControl(el) {
        const tag = tagOf(el);
        if (tag === 'button') {
            const t = (attr(el, 'type') || 'submit').toLowerCase();
            return t !== 'button' && t !== 'reset';
        }
        if (tag === 'input') {
            const t = (attr(el, 'type') || '').toLowerCase();
            return t === 'submit' || t === 'image';
        }
        return false;
    }
    /** Where a form goes when a control submits it: the control's own formaction / formtarget win over the form's action / target. */
    function whyNotForm(form, control) {
        const own = (name) => Boolean(control && control.hasAttribute(name));
        return whyNot(own('formaction') ? attr(control, 'formaction') : attr(form, 'action'), own('formtarget') ? attr(control, 'formtarget') : targetOf(form), false);
    }
    /**
     * Where a click at `top` would take the page — or, with `implicit`, Enter on it: the nearest link around it (the whole way up, not only as far as the
     * target: a button inside a link follows the link in Chrome), the form that a submit control around it would send, and for Enter in a text field the
     * form it would submit. Returns why that is not allowed ({ why }), or null.
     */
    function navGuard(top, implicit) {
        let anchor = null;
        let submitter = null;
        for (let cur = top, d = 0; cur && cur.nodeType === 1 && d < 30; cur = parentOf(cur), d += 1) {
            if (!anchor && tagOf(cur) === 'a' && cur.hasAttribute('href')) anchor = cur;
            if (!submitter && isSubmitControl(cur)) submitter = cur;
        }
        if (anchor) {
            const w = whyNot(attr(anchor, 'href'), targetOf(anchor), anchor.hasAttribute('download'));
            if (w) return w;
        }
        let form = submitter ? ownerForm(submitter) : null;
        let control = submitter;
        if (!form && implicit && top && fieldKind(top) === 'input') {
            form = ownerForm(top);
            control = form ? deepQueryAll(form, 'button,input').find(isSubmitControl) || null : null;
        }
        return form ? whyNotForm(form, control) : null;
    }
    /**
     * Would a click here open a file chooser: a file input, or a label of one? (A label does nothing for a click on an interactive control inside it — a button, a
     * link, another input — so only a click that reaches the label through plain content counts. Something the page opens by script is caught by the browser's own report.)
     */
    function opensFileChooser(top) {
        let inner = false;
        for (let cur = top, d = 0; cur && cur.nodeType === 1 && d < 30; cur = parentOf(cur), d += 1) {
            const tag = tagOf(cur);
            if (tag === 'input' && (attr(cur, 'type') || '').toLowerCase() === 'file') return true;
            if (tag === 'label') {
                if (inner) continue;
                const id = attr(cur, 'for').trim();
                const control = id ? doc.getElementById(id) : cur.querySelector('input');
                if (control && tagOf(control) === 'input' && (attr(control, 'type') || '').toLowerCase() === 'file') return true;
            } else if (tag === 'button' || tag === 'select' || tag === 'textarea' || tag === 'input' || (tag === 'a' && cur.hasAttribute('href'))) inner = true;
        }
        return false;
    }
    /**
     * A short label that says log out: the letters and digits of it (icons, brackets, spaces and punctuation dropped, case ignored) hold 登出 / 注销 / 退出登录 / 退出账号 /
     * 退出账户 / 退出系统 / 退出当前 / 安全退出 or logout / signout / logoff / signoff. A lone 退出 is not (it also leaves edit mode and full screen).
     */
    const LOGOUT_WORDS = /登出|注销|退出登录|退出账号|退出账户|退出系统|退出当前|安全退出|logout|signout|logoff|signoff/;
    function refusedLabel(label) {
        const t = norm(label).toLowerCase();
        if (!t || Array.from(t).length > 12) return false;
        return LOGOUT_WORDS.test(t.replace(/[^\p{L}\p{N}]+/gu, ''));
    }
    function refusedControl(el) {
        return refusedLabel(labelOf(el));
    }
    /**
     * A click on an element reaches every control around it (the handler of a log-out button fires for a click on the icon inside it): the element itself and up to eight
     * ancestors. The ancestors count when they look like controls (a clickable tag, role or class, a tab stop, an onclick, a pointer cursor): a container with a long
     * text is never labelled by a word in it.
     */
    function refusedAround(start) {
        for (let cur = start, d = 0; cur && cur.nodeType === 1 && d <= 8; cur = parentOf(cur), d += 1) {
            if (cur === doc.body || cur === doc.documentElement) return false;
            if (d > 0 && rankOf(cur) === 0) {
                const cs = styleOf(cur);
                if (!cs || cs.cursor !== 'pointer') continue;
            }
            if (refusedControl(cur)) return true;
        }
        return false;
    }

    // ---------------------------------------------------------------------------------------------- the guard of a press
    // The one thing this function ever leaves in the page, and only while a press, a text or a key is on its way: capture-phase listeners on the window that decide, AT THE
    // INSTANT the browser's own event arrives, whether it belongs to what the step named. Between the driver's last look (resolve, elementFromPoint) and the press there are
    // round trips, and a page that moves things in that time (a decoy that takes the target's place, a table that re-sorts, a focus handler that moves the focus) would get
    // the press on something else. Here the query is resolved again inside the event: if the event's target is not the element the query names NOW, the whole gesture
    // (down, up, click) is cancelled and hidden from the page's own listeners, and the driver reads the count back. A guard removes itself after `ttlMs` (4 s) if nobody
    // takes it off; arming a new one takes the old one off. It only looks at trusted events (what the browser made): a script's own clicks pass.
    const GUARD_KEY = Symbol.for('dy.page-driver.guard');
    const GUARD_EVENTS = {
        click: ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu'],
        type: ['keydown', 'keypress', 'beforeinput'],
        key: ['keydown', 'keypress', 'keyup', 'beforeinput', 'click'],
    };
    function disarmGuard() {
        const g = win[GUARD_KEY];
        if (!g) return { armed: false, seen: 0, blocked: 0 };
        g.off();
        return { armed: true, seen: g.state.seen, blocked: g.state.blocked };
    }
    /** mode: 'click' (a press and its release decided by the first pointerdown / mousedown), 'type' (every key and beforeinput decided on its own), 'key' (decided by the first event). */
    function armGuard(mode, belongs, ttlMs) {
        disarmGuard();
        const state = { seen: 0, blocked: 0, verdict: null };
        const types = GUARD_EVENTS[mode];
        const decide = (e) => {
            try {
                hiddenMemo.clear();
                dialogSet = null; // the page as it is now, not as it was when the last look was taken
                const path = typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
                return Boolean(belongs(path, e));
            } catch (err) { return false; } // when in doubt the press does not happen
        };
        const guard = (e) => {
            if (!e.isTrusted) return;
            state.seen += 1;
            let ok;
            if (mode === 'type') ok = decide(e);
            else {
                if (state.verdict === null) state.verdict = decide(e);
                ok = state.verdict;
            }
            if (!ok) {
                state.blocked += 1;
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        };
        let timer = null;
        const handle = {
            state,
            off() {
                types.forEach((t) => win.removeEventListener(t, guard, true));
                if (timer !== null) win.clearTimeout(timer);
                try { if (win[GUARD_KEY] === handle) delete win[GUARD_KEY]; } catch (e) { /* ignore */ }
            },
        };
        types.forEach((t) => win.addEventListener(t, guard, true));
        timer = win.setTimeout(() => handle.off(), ttlMs > 0 ? ttlMs : 4000);
        Object.defineProperty(win, GUARD_KEY, { value: handle, configurable: true });
        return true;
    }
    /** An event to `target` is meant for the field `el`: the field itself or something inside it, or (a contenteditable) the editing host around it. */
    const reaches = (target, el) => Boolean(target) && (target === el || el.contains(target) || (el.isContentEditable && target.contains && target.contains(el)));

    // ---------------------------------------------------------------------------------------------- checkboxes
    function checkboxControls(row) {
        const controls = [];
        const seenRep = new Set();
        const add = (c) => {
            if (!c.rep || seenRep.has(c.rep)) return;
            seenRep.add(c.rep);
            controls.push(c);
        };
        const nearestWrapper = (input) => {
            const lab = input.closest ? input.closest('label') : null;
            if (lab && row.contains(lab) && visible(lab)) return lab;
            for (let cur = parentOf(input), d = 0; cur && cur !== row && d < 4; cur = parentOf(cur), d += 1) {
                if (classTokens(cur).some((t) => /(?:^|-)checkbox(?:-wrapper)?$/.test(t)) && visible(cur)) return cur;
            }
            if (input.id) {
                const byFor = deepQueryAll(row, 'label[for]').find((l) => attr(l, 'for') === input.id && visible(l));
                if (byFor) return byFor;
            }
            return null;
        };
        deepQueryAll(row, 'input[type="checkbox"]').forEach((input) => add({ input, rep: visible(input) ? input : nearestWrapper(input) }));
        deepQueryAll(row, '[role="checkbox"]').forEach((el) => { if (visible(el)) add({ aria: el, rep: el }); });
        const claimed = (el) => controls.some((c) => c.rep === el || c.rep.contains(el) || el.contains(c.rep));
        deepQueryAll(row, '[class*="checkbox"]').forEach((el) => {
            if (!classTokens(el).some((t) => /(?:^|-)checkbox(?:-wrapper)?$/.test(t))) return;
            if (!visible(el) || claimed(el)) return;
            if (el.querySelector && el.querySelector('input[type="checkbox"],[role="checkbox"]')) return;
            add({ cls: el, rep: el });
        });
        return controls;
    }
    function boxState(c) {
        if (c.input) return c.input.indeterminate ? 'indeterminate' : c.input.checked ? 'checked' : 'unchecked';
        if (c.aria) {
            const v = attr(c.aria, 'aria-checked');
            return v === 'true' ? 'checked' : v === 'mixed' ? 'indeterminate' : 'unchecked';
        }
        const stack = [c.rep];
        for (let depth = 0; stack.length && depth < 4; depth += 1) {
            const next = [];
            for (let i = 0; i < stack.length; i += 1) {
                const tokens = classTokens(stack[i]);
                if (tokens.some((t) => /(?:^|-)indeterminate$/.test(t))) return 'indeterminate';
                if (tokens.some((t) => /(?:^|-)checked$/.test(t))) return 'checked';
                for (let k = 0; k < stack[i].children.length; k += 1) next.push(stack[i].children[k]);
            }
            stack.length = 0;
            next.forEach((n) => stack.push(n));
        }
        return 'unchecked';
    }
    function pickCheckbox(q) {
        const sc = scopeOf(q);
        if (sc.fail) return sc.fail;
        const all = checkboxControls(sc.root);
        if (all.length === 0) return { ok: false, code: 'NOT_FOUND', total: 0, retry: true };
        const usable = all.filter((c) => c.rep);
        if (usable.length === 0) return { ok: false, code: 'HIDDEN', total: all.length, retry: true };
        let c;
        if (q.nth != null) {
            if (q.nth >= usable.length) return { ok: false, code: 'NTH_OUT_OF_RANGE', n: usable.length, retry: true };
            c = usable[q.nth];
        } else if (usable.length > 1) {
            return { ok: false, code: 'AMBIGUOUS', n: usable.length, retry: false };
        } else c = usable[0];
        return { ok: true, c, n: usable.length };
    }

    // ---------------------------------------------------------------------------------------------- survey
    function interactiveRank(el) {
        const tag = tagOf(el);
        if (tag === 'input') {
            const t = (attr(el, 'type') || 'text').toLowerCase();
            return t === 'hidden' ? 0 : 3;
        }
        if (tag === 'textarea' || tag === 'select') return 3;
        if (fieldKind(el) === 'contenteditable') return 3;
        if (FIELD_ROLES.has(attr(el, 'role').trim().toLowerCase())) return 3;
        return rankOf(el) || (isPointerRoot(el) ? 1 : 0);
    }
    function survey(q, max) {
        let root = doc;
        if (q && (q.within || q.row)) {
            const sc = scopeOf(q);
            if (sc.fail) return sc.fail;
            root = sc.root;
        }
        const els = allElements(root);
        const rowsAll = els.filter((el) => (tagOf(el) === 'tr' || attr(el, 'role') === 'row' || classTokens(el).some((t) => ROW_CLASS.test(t))) && isRowEl(el) && visible(el));
        const rowSet = new Set(rowsAll);
        const nearestRow = (el) => {
            for (let cur = el, d = 0; cur && cur.nodeType === 1 && d < 40; cur = parentOf(cur), d += 1) if (rowSet.has(cur)) return cur;
            return null;
        };
        const items = [];
        let interactiveTotal = 0;
        let visibleTotal = 0;
        els.forEach((el) => {
            const rank = interactiveRank(el);
            if (!rank) return;
            interactiveTotal += 1;
            const vis = visible(el);
            if (vis) visibleTotal += 1;
            items.push({ el, vis });
        });
        const ordered = items.filter((i) => i.vis).concat(items.filter((i) => !i.vis));
        const listed = ordered.slice(0, max).map((i) => {
            const el = i.el;
            const d = { tag: token(tagOf(el)) || 'element' };
            const role = token(roleOf(el));
            if (role) d.role = role;
            const isField = interactiveRank(el) === 3 && tagOf(el) !== 'input' ? Boolean(fieldKind(el)) : tagOf(el) === 'input' && fieldKind(el);
            // The label of an element nobody can see is not reported (hidden templates and menus can hold anything).
            const raw = i.vis ? (isField ? fieldTexts(el)[0] || '' : labelOf(el)) : '';
            const label = safeLabel(raw);
            if (label) d.label = label;
            if (raw) d.labelChars = Math.min(Array.from(raw).length, 999);
            d.classes = classTokens(el).map(token).filter(Boolean).slice(0, 8); // (the driver keeps the first two that are a design system's)
            d.enabled = !isDisabled(el);
            d.visible = i.vis;
            d.inRow = inRowOf(el);
            d.inDialog = inDialogOf(el);
            return d;
        });
        const rowInfo = rowsAll.slice(0, Math.min(max, 100)).map((row, index) => {
            const own = items.filter((i) => i.vis && nearestRow(i.el) === row);
            const boxes = checkboxControls(row).filter((c) => nearestRow(c.rep) === row).length;
            const actions = [];
            let actionCount = 0;
            own.forEach((i) => {
                const isBox = (tagOf(i.el) === 'input' && attr(i.el, 'type').toLowerCase() === 'checkbox') || attr(i.el, 'role') === 'checkbox';
                if (isBox || interactiveRank(i.el) === 3) return;
                actionCount += 1;
                const l = safeLabel(labelOf(i.el));
                if (l) actions.push(l);
            });
            const header = tagOf(row.parentElement || row) === 'thead' || Boolean(row.querySelector && row.querySelector('th,[role="columnheader"]'));
            return { rowIndex: index, checkboxes: boxes, actions: actions.slice(0, 12), actionCount: Math.min(actionCount, 99), header };
        });
        return {
            ok: true, interactive: interactiveTotal, visible: visibleTotal, listed: listed.length, truncated: ordered.length > listed.length,
            elements: listed, rows: rowInfo, rowsTotal: rowsAll.length, dialogs: dialogRoots().length,
            iframes: doc.querySelectorAll('iframe,frame').length,
        };
    }

    // ---------------------------------------------------------------------------------------------- the operations
    try {
        switch (op) {
        case 'where': {
            const frames = doc.querySelectorAll('iframe,frame').length;
            return {
                ok: true, href: win.location.href, readyState: doc.readyState, visibility: doc.visibilityState,
                focused: typeof doc.hasFocus === 'function' ? doc.hasFocus() : null, frames,
            };
        }
        case 'observe': {
            const sc = scopeOf(a.q);
            if (sc.fail) {
                if (sc.fail.code === 'ROW_AMBIGUOUS' || sc.fail.code === 'WITHIN_AMBIGUOUS' || sc.fail.code === 'INVALID_SELECTOR') return sc.fail;
                return { ok: true, n: 0, total: 0, scope: sc.fail.code };
            }
            const found = findAll(a.q, sc.root);
            if (found.error) return found.error;
            const vis = found.list.filter(visible);
            return { ok: true, n: vis.length, total: found.list.length, scope: 'ok' };
        }
        case 'prepare': {
            const r = resolveOne(a.q);
            if (!r.ok) return r;
            const el = r.el;
            if (refusedAround(el)) return { ok: false, code: 'LOGOUT_CONTROL', retry: false };
            if (isDisabled(el)) return { ok: false, code: 'DISABLED', retry: true, ...describe(el) };
            if (unsettled(el)) return { ok: false, code: 'UNSTABLE', retry: true };
            const p = pointOf(el, true);
            if (!p) return { ok: false, code: 'OFFSCREEN', retry: true };
            const top = hitAt(el, p.x, p.y);
            if (!covers(el, top)) return { ok: false, code: 'COVERED', retry: true, ...describeTop(top) };
            if (a.mode === 'click') {
                if (refusedAround(top)) return { ok: false, code: 'LOGOUT_CONTROL', retry: false };
                if (overFrame(top)) return { ok: false, code: 'FRAME_CLICK', retry: false };
                if (opensNativePopup(top)) return { ok: false, code: 'NATIVE_POPUP', retry: false };
                const g = navGuard(top);
                if (g) return { ok: false, code: 'LINK_BLOCKED', retry: false, ...g };
                if (opensFileChooser(top)) return { ok: false, code: 'FILE_CHOOSER', retry: false };
            }
            return { ok: true, x: p.x, y: p.y, n: r.n, ...describe(el) };
        }
        case 'verify': {
            const r = resolveOne(a.q);
            if (!r.ok) return { ok: false, code: 'MOVED', retry: true, was: r.code };
            if (isDisabled(r.el)) return { ok: false, code: 'DISABLED', retry: true };
            const top = hitAt(r.el, a.x, a.y);
            if (!covers(r.el, top)) return { ok: false, code: 'MOVED', retry: true, ...describeTop(top) };
            if (a.click && (refusedAround(r.el) || refusedAround(top))) return { ok: false, code: 'LOGOUT_CONTROL', retry: false };
            if (a.click && overFrame(top)) return { ok: false, code: 'FRAME_CLICK', retry: false };
            if (a.click && opensNativePopup(top)) return { ok: false, code: 'NATIVE_POPUP', retry: false };
            // the last look is also the moment the press is guarded from: what the browser's pointerdown reaches must be what this query names then
            if (a.click && a.arm) armGuard('click', (path) => { const n = resolveOne(a.q); return n.ok && path.indexOf(n.el) >= 0; }, a.ttlMs);
            return { ok: true, armed: Boolean(a.click && a.arm) };
        }
        case 'synthetic': {
            const r = resolveOne(a.q);
            if (!r.ok) return r;
            if (refusedAround(r.el)) return { ok: false, code: 'LOGOUT_CONTROL', retry: false };
            if (isDisabled(r.el)) return { ok: false, code: 'DISABLED', retry: true };
            if (unsettled(r.el)) return { ok: false, code: 'UNSTABLE', retry: true };
            const p = pointOf(r.el, true);
            const top = p ? hitAt(r.el, p.x, p.y) : null;
            if (!p || !covers(r.el, top)) return { ok: false, code: p ? 'COVERED' : 'OFFSCREEN', retry: true, ...describeTop(top) };
            if (refusedAround(top)) return { ok: false, code: 'LOGOUT_CONTROL', retry: false };
            const g = navGuard(top);
            if (g) return { ok: false, code: 'LINK_BLOCKED', retry: false, ...g };
            if (opensFileChooser(top)) return { ok: false, code: 'FILE_CHOOSER', retry: false };
            r.el.click();
            return { ok: true, n: r.n, ...describe(r.el) };
        }
        case 'prepare-check': {
            const r = pickCheckbox(a.q);
            if (!r.ok) return r;
            const c = r.c;
            const state = boxState(c);
            const disabledBox = (c.input && (c.input.disabled || isDisabled(c.input))) || isDisabled(c.rep);
            if (disabledBox) return { ok: false, code: 'DISABLED', retry: true, state };
            if (unsettled(c.rep)) return { ok: false, code: 'UNSTABLE', retry: true };
            if ((state === 'checked') === a.want && state !== 'indeterminate') return { ok: true, already: true, state, n: r.n };
            const p = pointOf(c.rep, true);
            if (!p) return { ok: false, code: 'OFFSCREEN', retry: true };
            const top = hitAt(c.rep, p.x, p.y);
            if (!covers(c.rep, top)) return { ok: false, code: 'COVERED', retry: true, ...describeTop(top) };
            if (overFrame(top)) return { ok: false, code: 'FRAME_CLICK', retry: false };
            if (opensNativePopup(top)) return { ok: false, code: 'NATIVE_POPUP', retry: false };
            const g = navGuard(top);
            if (g) return { ok: false, code: 'LINK_BLOCKED', retry: false, ...g };
            if (opensFileChooser(top)) return { ok: false, code: 'FILE_CHOOSER', retry: false };
            return { ok: true, already: false, state, x: p.x, y: p.y, n: r.n, tag: token(tagOf(c.rep)) || 'element' };
        }
        case 'check-verify': {
            const r = pickCheckbox(a.q);
            if (!r.ok) return { ok: false, code: 'MOVED', retry: true, was: r.code };
            const top = hitAt(r.c.rep, a.x, a.y);
            if (!covers(r.c.rep, top)) return { ok: false, code: 'MOVED', retry: true, ...describeTop(top) };
            if (overFrame(top)) return { ok: false, code: 'FRAME_CLICK', retry: false };
            if (opensNativePopup(top)) return { ok: false, code: 'NATIVE_POPUP', retry: false };
            if (a.arm) armGuard('click', (path) => { const n = pickCheckbox(a.q); return n.ok && path.indexOf(n.c.rep) >= 0; }, a.ttlMs);
            return { ok: true, armed: Boolean(a.arm) };
        }
        case 'check-state': {
            const r = pickCheckbox(a.q);
            if (!r.ok) return r;
            return { ok: true, state: boxState(r.c) };
        }
        case 'prepare-type': {
            const r = resolveOne(a.q);
            if (!r.ok) return r;
            const el = r.el;
            const kind = fieldKind(el);
            if (!kind) return { ok: false, code: 'NOT_EDITABLE', retry: false, ...describe(el) };
            if (isSecret(el)) return { ok: false, code: 'PASSWORD_FIELD', retry: false };
            if (el.readOnly || el.hasAttribute('readonly')) return { ok: false, code: 'NOT_EDITABLE', retry: false, readonly: true };
            if (isDisabled(el)) return { ok: false, code: 'DISABLED', retry: true };
            if (unsettled(el)) return { ok: false, code: 'UNSTABLE', retry: true };
            const p = pointOf(el, true);
            if (!p) return { ok: false, code: 'OFFSCREEN', retry: true };
            const top = hitAt(el, p.x, p.y);
            if (!covers(el, top)) return { ok: false, code: 'COVERED', retry: true, ...describeTop(top) };
            el.focus();
            const active = deepActive();
            if (active !== el && !(active && el.contains(active))) return { ok: false, code: 'NOT_FOCUSED', retry: true };
            if (a.clear) {
                if (kind === 'contenteditable') {
                    const sel = win.getSelection();
                    if (sel) sel.selectAllChildren(el);
                } else el.select();
            }
            // the text is typed into whatever has the focus WHEN it arrives: a page that moves the focus after this look (an autocomplete, a search-select) would get it
            if (a.arm) armGuard('type', (path) => { const n = resolveOne(a.q); return n.ok && reaches(path[0], n.el); }, a.ttlMs);
            return { ok: true, armed: Boolean(a.arm), kind, tag: token(tagOf(el)) || 'element', before: fieldLength(el), n: r.n };
        }
        case 'key-target': {
            // Who gets this key? Enter does what a click on the focused control does (follow the link, submit the form, log out, press "删除全部"), so it goes only to a text
            // field or to the element the step named — the answer says which element has the focus; every key is described by who receives it.
            const el = deepActive();
            const inert = !el || el === doc.body || el === doc.documentElement;
            let named = false;
            if (a.q) {
                const r = resolveOne(a.q);
                if (!r.ok) return r;
                if (inert || !(r.el === el || r.el.contains(el))) return { ok: false, code: 'NOT_FOCUSED', retry: true, ...(inert ? { tag: 'body' } : describe(el)) };
                named = true;
            }
            const who = inert ? { tag: 'body' } : describe(el);
            if (a.key === 'Enter') {
                if (!inert) {
                    if (refusedAround(el)) return { ok: false, code: 'LOGOUT_CONTROL', retry: false };
                    const g = navGuard(el, true);
                    if (g) return { ok: false, code: 'LINK_BLOCKED', retry: false, ...g };
                }
                if (!named && (inert || !fieldKind(el) || isSecret(el))) return { ok: false, code: 'KEY_TARGET', retry: false, ...who };
                if (a.arm && !inert) armGuard('key', (path) => path.indexOf(el) >= 0, a.ttlMs);
            }
            return { ok: true, armed: Boolean(a.arm && a.key === 'Enter' && !inert), ...who };
        }
        case 'field-state': {
            // what the named field holds now (its length only) — read from the field itself, wherever the focus is
            const r = resolveOne(a.q);
            if (!r.ok) return r;
            return { ok: true, kind: fieldKind(r.el), length: fieldLength(r.el), focused: deepActive() === r.el };
        }
        case 'disarm': return { ok: true, ...disarmGuard() };
        case 'scroll-into-view': {
            const r = resolveOne(a.q);
            if (!r.ok) return r;
            const p = pointOf(r.el, true);
            if (!p) return { ok: false, code: 'OFFSCREEN', retry: true };
            return { ok: true, n: r.n, ...describe(r.el) };
        }
        case 'wheel-point': {
            if (!a.q) {
                const vw = win.innerWidth || doc.documentElement.clientWidth;
                const vh = win.innerHeight || doc.documentElement.clientHeight;
                return { ok: true, x: vw / 2, y: vh / 2 };
            }
            const r = resolveOne(a.q);
            if (!r.ok) return r;
            let p = pointOf(r.el, false);
            if (!p) p = pointOf(r.el, true);
            if (!p) return { ok: false, code: 'OFFSCREEN', retry: true };
            return { ok: true, x: p.x, y: p.y, n: r.n, ...describe(r.el) };
        }
        case 'survey': return survey(a.q || null, a.max);
        default:
            return { ok: false, code: 'BAD_OP', retry: false };
        }
    } catch (err) {
        if (err && err.message === 'SCAN_LIMIT') return { ok: false, code: 'SCAN_LIMIT', retry: false };
        return { ok: false, code: 'PAGE_ERROR', retry: false, page: token(String(err && err.name)) || 'Error' };
    }
}

/**
 * What is actually shipped to the page: the function's source without its full-line comments and indentation (a third of the size, and it is
 * sent with every call). Both the driver and the tests take it from here, so the tests run exactly what ships.
 */
export const PAGE_SOURCE = inPage.toString()
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .map((line) => line.trim())
    .join('\n');
