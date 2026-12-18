/**
 * The edit toolbar's helper inside each app's preview (components/lovable/PreviewToolbar.tsx). The preview
 * runs on another address, so the builder can't reach into it: this small script, added by the app's Vite
 * dev server only (never to the published site), highlights what the person points at, reports what they
 * picked, lets them type over text, and follows the theme they chose. It only talks to the page that
 * holds the preview, with messages marked "ai-studio".
 */

const BRIDGE = String.raw`(function () {
  if (window.parent === window || window.__aiStudioBridge) return;
  window.__aiStudioBridge = true;
  var TAG = 'ai-studio';
  var mode = 'off';
  var shortcuts = false;
  var editing = null;
  var box = document.createElement('div');
  box.setAttribute('data-ai-studio', '');
  box.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #7c5cff;border-radius:4px;background:rgba(124,92,255,.08);display:none;transition:all .06s';
  var label = document.createElement('div');
  label.setAttribute('data-ai-studio', '');
  label.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;background:#7c5cff;color:#fff;font:600 11px/16px system-ui,sans-serif;padding:1px 6px;border-radius:4px;display:none;white-space:nowrap';
  // Everything picked with the Select tool: one outline each, numbered when there are several
  var pickedEls = [];
  var marks = [];
  var several = false;
  function markFor(i) {
    while (marks.length <= i) {
      var m = document.createElement('div');
      m.setAttribute('data-ai-studio', '');
      m.style.cssText = 'position:fixed;z-index:2147483645;pointer-events:none;border:2px solid #7c5cff;border-radius:4px;box-shadow:0 0 0 4px rgba(124,92,255,.25);display:none';
      var n = document.createElement('div');
      n.style.cssText = 'position:absolute;top:-10px;left:-10px;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:#7c5cff;color:#fff;font:700 11px/18px system-ui,sans-serif;text-align:center;display:none';
      m.appendChild(n);
      (document.body || document.documentElement).appendChild(m);
      marks.push(m);
    }
    return marks[i];
  }
  function showPicked() {
    pickedEls = pickedEls.filter(function (el) { return el.isConnected; });
    for (var i = 0; i < Math.max(marks.length, pickedEls.length); i++) {
      var m = markFor(i);
      if (i < pickedEls.length) {
        show(pickedEls[i], m);
        m.firstChild.textContent = String(i + 1);
        m.firstChild.style.display = pickedEls.length > 1 ? 'block' : 'none';
      } else m.style.display = 'none';
    }
  }
  function sendSelection() {
    send({ type: 'selection', items: pickedEls.map(infoOf) });
  }
  var previewed = [];
  function restorePreview() {
    previewed.forEach(function (p) {
      p.el.setAttribute('style', p.style);
      if (p.text !== undefined) p.el.textContent = p.text;
    });
    previewed = [];
  }
  function mount() {
    if (!document.body) return setTimeout(mount, 30);
    document.body.appendChild(box);
    document.body.appendChild(label);
  }
  mount();
  function send(msg) {
    msg.source = TAG;
    try { window.parent.postMessage(msg, '*'); } catch (e) {}
  }
  function ours(el) { return !el || (el.closest && el.closest('[data-ai-studio]')); }
  function nameOf(el) {
    var t = el.tagName.toLowerCase();
    var map = { h1: 'Heading', h2: 'Heading', h3: 'Heading', h4: 'Heading', p: 'Text', span: 'Text', a: 'Link', button: 'Button', img: 'Picture', input: 'Field', textarea: 'Field', section: 'Section', header: 'Header', footer: 'Footer', nav: 'Menu', ul: 'List', li: 'List item', form: 'Form', label: 'Label' };
    return map[t] || (t === 'div' ? 'Box' : t);
  }
  function selectorOf(el) {
    var parts = [];
    while (el && el.nodeType === 1 && el !== document.body && parts.length < 6) {
      var s = el.tagName.toLowerCase();
      if (el.id) { parts.unshift(s + '#' + el.id); break; }
      var p = el.parentElement;
      if (p) {
        var same = Array.prototype.filter.call(p.children, function (c) { return c.tagName === el.tagName; });
        if (same.length > 1) s += ':nth-of-type(' + (same.indexOf(el) + 1) + ')';
      }
      parts.unshift(s);
      el = p;
    }
    return parts.join(' > ');
  }
  function ownText(el) {
    var t = '';
    for (var i = 0; i < el.childNodes.length; i++) if (el.childNodes[i].nodeType === 3) t += el.childNodes[i].nodeValue;
    return t.replace(/\s+/g, ' ').trim();
  }
  function infoOf(el) {
    var cs = getComputedStyle(el);
    var r = el.getBoundingClientRect();
    var html = el.outerHTML || '';
    return {
      name: nameOf(el),
      tag: el.tagName.toLowerCase(),
      selector: selectorOf(el),
      className: typeof el.className === 'string' ? el.className.slice(0, 300) : '',
      text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 300),
      ownText: ownText(el).slice(0, 300),
      textOnly: el.children.length === 0 && ownText(el).length > 0,
      src: el.tagName === 'IMG' ? el.getAttribute('src') : null,
      html: html.length > 700 ? html.slice(0, 700) + '…' : html,
      rect: { x: r.left, y: r.top, width: r.width, height: r.height },
      style: { color: cs.color, backgroundColor: cs.backgroundColor, fontSize: cs.fontSize, fontWeight: cs.fontWeight, textAlign: cs.textAlign, borderRadius: cs.borderRadius, padding: cs.padding }
    };
  }
  function show(el, target) {
    if (!el) { target.style.display = 'none'; return; }
    var r = el.getBoundingClientRect();
    target.style.display = 'block';
    target.style.left = r.left - 2 + 'px';
    target.style.top = r.top - 2 + 'px';
    target.style.width = r.width + 4 + 'px';
    target.style.height = r.height + 4 + 'px';
  }
  function hideHover() { box.style.display = 'none'; label.style.display = 'none'; }
  document.addEventListener('mousemove', function (e) {
    if (mode === 'off' || editing) return;
    var el = e.target;
    if (ours(el) || el === document.documentElement || el === document.body) return hideHover();
    if (mode === 'text' && !ownText(el)) return hideHover();
    show(el, box);
    var r = el.getBoundingClientRect();
    label.textContent = nameOf(el);
    label.style.display = 'block';
    label.style.left = Math.max(0, r.left) + 'px';
    label.style.top = Math.max(0, r.top - 20) + 'px';
  }, true);
  document.addEventListener('mouseleave', hideHover, true);
  function stop(e) { e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
  ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'submit', 'dblclick'].forEach(function (type) {
    document.addEventListener(type, function (e) { if (mode !== 'off' && !editing && !ours(e.target)) stop(e); }, true);
  });
  document.addEventListener('click', function (e) {
    if (mode === 'off' || ours(e.target)) return;
    if (editing) { if (editing.el.contains(e.target)) return; finishEdit(true); return; }
    stop(e);
    var el = e.target;
    if (mode === 'text') {
      if (!ownText(el)) return;
      startEdit(el);
      return;
    }
    hideHover();
    if (mode === 'comment') {
      pickedEls = [el];
      showPicked();
      send({ type: 'comment-target', info: infoOf(el), x: e.clientX, y: e.clientY });
      return;
    }
    // Ctrl, Cmd or Shift (or the panel's "Select more") adds a part, or takes it away again
    restorePreview();
    var at = pickedEls.indexOf(el);
    if (e.metaKey || e.ctrlKey || e.shiftKey || several) {
      if (at >= 0) pickedEls.splice(at, 1);
      else pickedEls.push(el);
    } else pickedEls = [el];
    if (pickedEls.length > 12) pickedEls = pickedEls.slice(-12);
    showPicked();
    sendSelection();
  }, true);
  function startEdit(el) {
    hideHover();
    editing = { el: el, before: ownText(el), wasEditable: el.getAttribute('contenteditable') };
    el.setAttribute('contenteditable', 'true');
    el.style.outline = '2px solid #7c5cff';
    el.style.outlineOffset = '2px';
    el.focus();
    try { var range = document.createRange(); range.selectNodeContents(el); var sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); } catch (e) {}
    send({ type: 'text-editing', info: infoOf(el) });
  }
  function finishEdit(keep) {
    if (!editing) return;
    var ed = editing;
    editing = null;
    var after = ownText(ed.el);
    if (ed.wasEditable === null) ed.el.removeAttribute('contenteditable'); else ed.el.setAttribute('contenteditable', ed.wasEditable);
    ed.el.style.outline = '';
    ed.el.style.outlineOffset = '';
    if (!keep) { ed.el.textContent = ed.before; return; }
    if (after && after !== ed.before) send({ type: 'text-edited', before: ed.before, after: after, info: infoOf(ed.el) });
  }
  document.addEventListener('keydown', function (e) {
    if (editing) {
      if (e.key === 'Enter' && !e.shiftKey) { stop(e); finishEdit(true); }
      else if (e.key === 'Escape') { stop(e); finishEdit(false); }
      return;
    }
    if (e.key === 'Escape' && mode !== 'off') { send({ type: 'key', key: 'Escape' }); return; }
    var t = e.target;
    var typing = t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));
    if (shortcuts && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[vtpc]$/i.test(e.key)) send({ type: 'key', key: e.key.toLowerCase() });
  }, true);
  window.addEventListener('scroll', function () { showPicked(); hideHover(); }, true);
  window.addEventListener('resize', showPicked);
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var theme = 'auto';
  function applyTheme() {
    var dark = theme === 'dark' || (theme === 'auto' && media && media.matches);
    document.documentElement.classList.toggle('dark', !!dark);
    document.documentElement.style.colorScheme = theme === 'auto' ? '' : dark ? 'dark' : 'light';
  }
  if (media && media.addEventListener) media.addEventListener('change', function () { if (theme === 'auto') applyTheme(); });
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.source !== TAG) return;
    if (d.type === 'mode') {
      if (editing) finishEdit(true);
      mode = d.mode || 'off';
      hideHover();
      document.documentElement.style.cursor = mode === 'off' ? '' : mode === 'text' ? 'text' : 'crosshair';
    } else if (d.type === 'clear') {
      restorePreview();
      pickedEls = [];
      showPicked();
    } else if (d.type === 'unpick') {
      restorePreview();
      pickedEls.splice(Number(d.index), 1);
      showPicked();
      sendSelection();
    } else if (d.type === 'several') {
      several = !!d.on;
    } else if (d.type === 'preview-style' && pickedEls.length) {
      var s = d.style || {};
      pickedEls.forEach(function (el) {
        var p = null;
        for (var i = 0; i < previewed.length; i++) if (previewed[i].el === el) p = previewed[i];
        if (!p) { p = { el: el, style: el.getAttribute('style') || '' }; previewed.push(p); }
        el.setAttribute('style', p.style);
        for (var k in s) if (s[k]) el.style[k] = s[k];
        if (typeof d.text === 'string' && pickedEls.length === 1 && el.children.length === 0) {
          if (p.text === undefined) p.text = el.textContent;
          el.textContent = d.text;
        }
      });
      showPicked();
    } else if (d.type === 'theme') {
      theme = d.theme || 'auto';
      applyTheme();
    } else if (d.type === 'shortcuts') {
      shortcuts = !!d.on;
    } else if (d.type === 'elements-in-rect') {
      var r = d.rect, found = [], seen = [];
      for (var x = r.x; x <= r.x + r.width; x += Math.max(12, r.width / 6)) {
        for (var y = r.y; y <= r.y + r.height; y += Math.max(12, r.height / 6)) {
          var el = document.elementFromPoint(x, y);
          if (el && !ours(el) && el !== document.body && el !== document.documentElement && seen.indexOf(el) < 0) { seen.push(el); found.push(infoOf(el)); }
          if (found.length >= 8) break;
        }
        if (found.length >= 8) break;
      }
      send({ type: 'elements', id: d.id, elements: found });
    }
  });
  send({ type: 'ready' });
})();`;

/** A Vite plugin, as source text for vite.config.js, that adds the helper to the dev server's page only */
const VERSION = '// ai-studio-bridge v2';
const PLUGIN = `${VERSION}
const aiStudioBridge = {
  name: 'ai-studio-bridge',
  apply: 'serve',
  transformIndexHtml() {
    return [{ tag: 'script', children: ${JSON.stringify(BRIDGE)}, injectTo: 'body' }]
  }
}
`;

/** Adds the helper to an app's vite.config.js source: once, after its imports, next to the React plugin */
export function withStudioBridge(viteConfig: string): string {
  if (viteConfig.includes(VERSION)) return viteConfig;
  // An older helper: swap it for this one, so earlier projects get the newer tools too
  if (viteConfig.includes('ai-studio-bridge')) {
    const from = viteConfig.indexOf('const aiStudioBridge = {');
    const to = viteConfig.indexOf('export default', from);
    if (from < 0 || to < 0) return viteConfig;
    return viteConfig.slice(0, from) + PLUGIN + '\n' + viteConfig.slice(to);
  }
  const plugins = 'plugins: [react()]';
  if (!viteConfig.includes(plugins)) return viteConfig;
  const at = viteConfig.indexOf('export default');
  if (at < 0) return viteConfig;
  return (viteConfig.slice(0, at) + PLUGIN + '\n' + viteConfig.slice(at)).replace(plugins, 'plugins: [react(), aiStudioBridge]');
}

/** The helper's own source, for tests */
export const STUDIO_BRIDGE_SOURCE = BRIDGE;
