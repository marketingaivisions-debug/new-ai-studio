/*
 * Written by AI Studio. Counts visits to the published site (no cookies, and nothing that points at
 * one person) and shows the app's chat. Manage both in AI Studio under More: edits here are replaced.
 */
(() => {
  if (window.__studioSite) return;
  window.__studioSite = true;

  const API = '%API%';
  const KEY = '%KEY%';
  // Without a key this is AI Studio's own copy, which draws the chat in its settings window
  const demo = KEY[0] === '%';
  const inPreview = /(^|\.)(e2b\.app|e2b\.dev|vercel\.run|localhost)$|^(127\.0\.0\.1|\[::1\])$/i.test(location.hostname);

  const storage = (area) => ({
    get(key) {
      try {
        return JSON.parse(window[area].getItem(key));
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        if (value === null) window[area].removeItem(key);
        else window[area].setItem(key, JSON.stringify(value));
      } catch {}
    },
  });
  const tab = storage('sessionStorage');
  const kept = storage('localStorage');

  async function call(action, payload) {
    if (demo) throw new Error('This is a preview. On your site, visitors can send this.');
    const res = await fetch(API, { method: 'POST', body: JSON.stringify({ ...payload, action, key: KEY }) });
    const out = await res.json().catch(() => ({}));
    if (res.ok) return out;
    throw Object.assign(new Error(out.error || 'Something went wrong. Try again.'), { code: out.code });
  }

  // ---------------------------------------------------------------- visits

  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

  /** One visit: pages opened in this tab without a break of half an hour. It remembers how the person came. */
  function session() {
    const now = Date.now();
    let s = tab.get('studio.visit');
    if (!s) {
      const q = new URLSearchParams(location.search);
      let referrer = '';
      try {
        if (document.referrer && new URL(document.referrer).host !== location.host) referrer = document.referrer;
      } catch {}
      const tags = { source: q.get('utm_source') || '', medium: q.get('utm_medium') || '' };
      if (!tags.source && (q.has('gclid') || q.has('gbraid') || q.has('wbraid'))) Object.assign(tags, { source: 'google', medium: 'cpc' });
      s = { id: newId(), referrer, tags };
    } else if (now - s.at > 30 * 60_000) s.id = newId();
    s.at = now;
    tab.set('studio.visit', s);
    return s;
  }

  let view = null;
  const look = () => {
    if (view && !view.since) view.since = Date.now();
  };
  /** Says how long the page was really looked at: it may be the last chance, so it is sent as a beacon */
  function leave() {
    if (!view) return;
    if (view.since) view.seconds += (Date.now() - view.since) / 1000;
    view.since = 0;
    const seconds = Math.round(view.seconds);
    if (seconds <= view.sent) return;
    view.sent = seconds;
    const text = JSON.stringify({ action: 'visit.time', key: KEY, view: view.id, seconds });
    if (!navigator.sendBeacon?.(API, text)) fetch(API, { method: 'POST', body: text, keepalive: true }).catch(() => {});
  }

  let throughSite = true;
  /** Through the site's own server, which knows the visitor's country and city, or else directly */
  async function report(visit) {
    if (throughSite) {
      try {
        const res = await fetch('/api/studio/visit', { method: 'POST', body: JSON.stringify({ ...visit, key: KEY }) });
        if (res.ok) return await res.json();
      } catch {}
      throughSite = false;
    }
    return call('visit', visit);
  }

  function pageOpened(first) {
    leave();
    const s = session();
    view = { id: newId(), path: location.pathname, since: document.visibilityState === 'hidden' ? 0 : Date.now(), seconds: 0, sent: 0 };
    return report({ view: view.id, session: s.id, path: view.path, referrer: s.referrer, tags: s.tags, first });
  }

  function countVisits() {
    let timer;
    const moved = () => {
      clearTimeout(timer);
      // A short wait, so a page that only sends people on isn't counted
      timer = setTimeout(() => view && location.pathname !== view.path && pageOpened(false).catch(() => {}), 250);
    };
    for (const name of ['pushState', 'replaceState']) {
      const original = history[name];
      history[name] = function (...args) {
        const out = original.apply(this, args);
        moved();
        return out;
      };
    }
    addEventListener('popstate', moved);
    addEventListener('pagehide', leave);
    addEventListener('pageshow', (e) => e.persisted && pageOpened(false).catch(() => {}));
    document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? leave() : look()));
  }

  // ---------------------------------------------------------------- chat

  const CSS = `
:host{all:initial}
*{box-sizing:border-box;margin:0;font:inherit;color:inherit}
.side{position:fixed;z-index:2147483000;bottom:max(20px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:12px;font:400 15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;color:#16181d;pointer-events:none}
.side>*{pointer-events:auto}
.right{right:20px;align-items:flex-end}.left{left:20px;align-items:flex-start}
.row{display:flex;gap:10px}.right .row{flex-direction:row-reverse}
button{cursor:pointer;border:0;background:none}button:disabled{cursor:default;opacity:.55}
:focus-visible{outline:2px solid #16181d;outline-offset:2px;box-shadow:0 0 0 2px #fff}
.launch{position:relative;width:56px;height:56px;border-radius:50%;background:var(--c);color:var(--i);display:grid;place-items:center;box-shadow:0 6px 20px rgba(10,12,20,.28);transition:transform .15s}
.launch:hover{transform:scale(1.05)}.launch svg{width:26px;height:26px}
.count{position:absolute;top:-3px;right:-3px;min-width:21px;height:21px;padding:0 5px;border-radius:11px;background:#d92d20;color:#fff;font-size:12px;line-height:21px;font-weight:600;text-align:center}
.panel{width:min(372px,calc(100vw - 40px));max-height:min(600px,calc(100vh - 116px));max-height:min(600px,calc(100dvh - 116px));display:flex;flex-direction:column;overflow:hidden;border-radius:18px;background:#fff;box-shadow:0 12px 48px rgba(10,12,20,.3);animation:up .18s ease-out}
.panel.talk{height:600px}
@keyframes up{from{opacity:0;transform:translateY(10px)}}
header{display:flex;gap:12px;align-items:flex-start;padding:18px 14px 18px 20px;background:var(--c);color:var(--i)}
header div{flex:1;min-width:0}header b{display:block;font-size:17px;font-weight:650;line-height:1.3;overflow-wrap:anywhere}header p{margin-top:4px;font-size:14px;overflow-wrap:anywhere;white-space:pre-line}
header button{width:34px;height:34px;border-radius:9px;display:grid;place-items:center;flex:none}header button:hover{background:rgba(127,127,127,.28)}header svg{width:20px;height:20px}
.form{display:flex;flex-direction:column;min-height:0}.fields{padding:18px 20px 6px;display:flex;flex-direction:column;gap:12px;min-height:0;overflow-y:auto}.fields>*{flex:none}
.foot{flex:none;padding:6px 20px 20px;display:flex;flex-direction:column;gap:10px}
label{display:block;font-size:13px;font-weight:550}label span{font-weight:400;color:#5b616e}
input:not([type=checkbox]),textarea{display:block;width:100%;margin-top:5px;padding:10px 12px;border:1px solid #c9cdd6;border-radius:10px;background:#fff;font-size:16px;font-weight:400;line-height:1.4;resize:none}
input:focus,textarea:focus{border-color:#16181d}::placeholder{color:#767c89}
.agree{display:flex;gap:9px;align-items:flex-start;font-weight:400;line-height:1.45}.agree input{margin:2px 0 0;width:16px;height:16px;flex:none;accent-color:var(--c)}
.main{height:44px;padding:0 18px;border-radius:11px;background:var(--c);color:var(--i);font-weight:600}
.plain{height:40px;padding:0 14px;border-radius:11px;font-weight:550;background:#eef0f4}
.hint{font-size:13px;color:#5b616e}.bad{font-size:13px;color:#b42318}
.log{flex:1;min-height:0;overflow-y:auto;padding:18px 16px;display:flex;flex-direction:column;gap:8px}
.msg{max-width:84%;padding:9px 13px;border-radius:15px;background:#eef0f4;white-space:pre-wrap;overflow-wrap:anywhere;align-self:flex-start;border-bottom-left-radius:5px}
.msg.visitor{align-self:flex-end;background:var(--c);color:var(--i);border-radius:15px;border-bottom-right-radius:5px}.msg.wait{opacity:.6}
.msg.system{align-self:center;background:none;color:#5b616e;font-size:13px;padding:4px}
.say{display:flex;gap:8px;align-items:flex-end;padding:12px 14px;border-top:1px solid #e4e6ec}.say textarea{margin:0;max-height:120px}
.say button{width:44px;height:44px;border-radius:50%;background:var(--c);color:var(--i);display:grid;place-items:center;flex:none}.say svg{width:20px;height:20px}
.end{padding:14px 18px 18px;border-top:1px solid #e4e6ec;display:flex;flex-direction:column;gap:10px;align-items:center;text-align:center}.end textarea{text-align:left}
.stars{display:flex;gap:2px}.stars button{width:40px;height:40px;display:grid;place-items:center;color:#767c89}.stars .on{color:#b45309}.stars .on svg{fill:currentColor}
.done{padding:30px 24px 26px;display:flex;flex-direction:column;gap:16px;align-items:center;text-align:center}.done p{white-space:pre-line;overflow-wrap:anywhere}
.under:not(:empty){padding:0 16px 10px}
[hidden]{display:none!important}
@media (prefers-reduced-motion:reduce){.panel{animation:none}.launch{transition:none}}
@media print{.side{display:none}}
.front{z-index:2147483001}
${demo ? '.panel{animation:none}' : '@media (max-width:480px){.panel,.panel.talk{position:fixed;inset:0;z-index:1;width:auto;height:auto;max-height:none;border-radius:0}header{padding-top:max(18px,env(safe-area-inset-top))}}'}`;

  const ICONS = {
    chat: '<path d="M21 11.6a8.4 8.4 0 0 1-12.2 7.5L3.2 20.8l1.7-5.6A8.4 8.4 0 1 1 21 11.6Z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.8 7.5 8.2 6 8.2-6"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>',
    down: '<path d="m6 9.5 6 6 6-6"/>',
    send: '<path d="M12 19V5.5M5.5 12 12 5.5l6.5 6.5"/>',
    star: '<path d="m12 3.5 2.6 5.3 5.9.8-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.6l5.9-.8Z"/>',
  };
  const icon = (name) => {
    const t = document.createElement('template');
    t.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
    return t.content.firstChild;
  };
  /** Makes an element. Text always goes in as text, so nothing a person writes can become code. */
  const el = (name, props, ...inside) => {
    const node = document.createElement(name);
    for (const [k, v] of Object.entries(props ?? {})) {
      if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
    }
    node.append(...inside.filter((x) => x != null && x !== false));
    return node;
  };
  /** White or black, whichever can be read on the chosen colour */
  const inkOn = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 3.5 ? '#fff' : '#111318';
  };

  let root;
  const places = {};
  let opened = null; // the one chat that is open

  function drawChats(widgets) {
    root?.host.remove();
    opened = null;
    for (const k of Object.keys(places)) delete places[k];
    if (!widgets?.length) return;
    root = el('div', { id: 'studio-chat' }).attachShadow({ mode: 'open' });
    root.append(el('style', null, CSS));
    for (const w of widgets) {
      const side = w.settings?.side === 'left' ? 'left' : 'right';
      if (!places[side]) {
        const row = el('div', { class: 'row' });
        const box = el('div', { class: `side ${side}` }, row);
        root.append(box);
        places[side] = { row, box };
      }
      chat(w, places[side]);
    }
    document.body.append(root.host);
  }

  function chat(w, place) {
    const s = w.settings ?? {};
    const live = w.kind === 'live';
    const color = /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#7c5cff';
    const paint = `--c:${color};--i:${inkOn(color)}`;
    const title = s.title || (live ? 'Chat with us' : 'Send us a message');
    const intro = s.intro || (live ? 'Write to us and we’ll answer right here.' : 'Leave a message and we’ll get back to you.');

    const memory = `studio.chat.${w.id}`;
    let talk = live && !demo ? kept.get(memory) : null; // { chat, token, seen, at }
    if (talk && Date.now() - talk.at > 30 * 86400_000) talk = null;

    const count = el('span', { class: 'count', hidden: true });
    const face = el('span', null, icon(live ? 'chat' : 'mail'));
    const launch = el('button', { class: 'launch', type: 'button', style: paint, 'aria-label': title, 'aria-expanded': 'false', onclick: () => (panel ? close() : open()) }, face, count);
    place.row.append(launch);
    let panel = null;

    function open(quiet) {
      opened?.();
      opened = close;
      panel = el('section', { class: 'panel', role: 'dialog', 'aria-label': title, tabindex: -1, style: paint, onkeydown: (e) => e.key === 'Escape' && close() });
      place.box.prepend(panel);
      place.box.classList.add('front');
      launch.setAttribute('aria-expanded', 'true');
      face.replaceChildren(icon('down'));
      draw(!quiet);
      if (demo) return;
      const seen = tab.get('studio.opened') ?? [];
      if (!seen.includes(w.id)) {
        tab.set('studio.opened', [...seen, w.id]);
        call('chat.opened', { widget: w.id }).catch(() => {});
      }
    }
    function close() {
      if (!panel) return;
      const inside = panel.contains(root.activeElement);
      panel.remove();
      place.box.classList.remove('front');
      panel = null;
      opened = null;
      launch.setAttribute('aria-expanded', 'false');
      face.replaceChildren(icon(live ? 'chat' : 'mail'));
      if (inside) launch.focus();
      poll();
    }

    const top = () =>
      el('header', null, el('div', null, el('b', null, title), !talk && el('p', null, intro)), el('button', { type: 'button', 'aria-label': 'Close chat', onclick: close }, icon('close')));

    function draw(focus) {
      if (!panel) return;
      panel.classList.toggle('talk', !!talk);
      if (talk) drawTalk();
      else drawForm();
      // On a phone the keyboard would cover half the chat, so there the person opens it
      if (focus) ((matchMedia('(hover:hover)').matches && panel.querySelector('input,textarea,.plain')) || panel).focus();
    }

    // ---- the first message

    function drawForm() {
      const bad = el('p', { class: 'bad', role: 'alert', hidden: true });
      const send = el('button', { class: 'main', type: 'submit' }, live ? 'Start chat' : 'Send message');
      const field = (name, text, hint, props) => el('label', null, text, hint && el('span', null, ` ${hint}`), el('input', { name, ...props }));
      const form = el(
        'form',
        {
          class: 'form',
          novalidate: true,
          onsubmit: async (e) => {
            e.preventDefault();
            const f = Object.fromEntries(new FormData(form));
            const say = (text, where) => {
              bad.textContent = text;
              bad.hidden = !text;
              const at = form.elements[where];
              at?.focus();
              at?.closest('label').scrollIntoView({ block: 'nearest' });
            };
            if (!f.message.trim()) return say('Write a message first.', 'message');
            if (s.consent && !f.agree) return say('Tick the box first, so we may contact you.', 'agree');
            say('');
            send.disabled = true;
            try {
              const r = await call('chat.start', { widget: w.id, name: f.name, email: f.email, phone: f.phone, message: f.message, page: location.pathname });
              if (!live) return drawDone();
              talk = { chat: r.chat, token: r.token, seen: 0, at: Date.now() };
              kept.set(memory, talk);
              fresh();
              draw(true);
              add(r.messages);
              poll();
            } catch (err) {
              send.disabled = false;
              say(err.message, { contact_needed: 'email', invalid_email: 'email', invalid_phone: 'phone' }[err.code]);
            }
          },
        },
        // Only the fields scroll in a low window: the button stays in sight
        el(
          'div',
          { class: 'fields' },
          field('name', 'Name', '(optional)', { autocomplete: 'name', maxlength: 120 }),
          field('email', 'Email', live ? '(optional, in case you leave)' : s.askPhone ? '(or leave a phone number)' : '', { type: 'email', autocomplete: 'email', maxlength: 254 }),
          s.askPhone && field('phone', 'Phone', live ? '(optional)' : '', { type: 'tel', autocomplete: 'tel', maxlength: 40 }),
          el('label', null, 'Message', el('textarea', { name: 'message', rows: 3, maxlength: 4000 })),
          s.consent && el('label', { class: 'agree' }, el('input', { type: 'checkbox', name: 'agree' }), el('span', null, s.consent)),
        ),
        el('div', { class: 'foot' }, bad, send),
      );
      panel.replaceChildren(top(), form);
    }

    function drawDone() {
      if (!panel) return;
      const again = el('button', { class: 'plain', type: 'button', onclick: () => draw(true) }, 'Send another message');
      panel.replaceChildren(top(), el('div', { class: 'done', role: 'status' }, el('p', null, s.thanks || 'Thank you! We have your message and will get back to you soon.'), again));
      again.focus();
    }

    // ---- a conversation

    let log, shown, last, status, rated, turn = 0, timer, active, waiting;
    function fresh() {
      log = el('div', { class: 'log', role: 'log', tabindex: 0, 'aria-label': 'Messages' });
      shown = new Set();
      last = 0;
      status = 'open';
      rated = false;
      active = Date.now();
      waiting = 0;
    }
    fresh();
    const toEnd = () => {
      log.scrollTop = log.scrollHeight;
    };

    function add(messages) {
      const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
      for (const m of messages ?? []) {
        last = Math.max(last, m.id);
        if (shown.has(m.id)) continue;
        shown.add(m.id);
        log.append(el('div', { class: `msg ${m.sender}` }, m.body));
        if (m.sender !== 'owner') continue;
        active = Date.now();
        if (!panel && m.id > talk.seen) waiting++;
      }
      if (atEnd) toEnd();
      if (panel && talk && talk.seen < last) {
        talk.seen = last;
        talk.at = Date.now();
        kept.set(memory, talk);
        waiting = 0;
      }
      count.textContent = waiting > 9 ? '9+' : String(waiting);
      count.hidden = !waiting;
      launch.setAttribute('aria-label', waiting ? `${title}, ${waiting} new` : title);
    }

    function forget() {
      turn++;
      clearTimeout(timer);
      talk = null;
      kept.set(memory, null);
      fresh();
      count.hidden = true;
      launch.setAttribute('aria-label', title);
      draw(true);
    }

    /** Asks for new messages: often while people are writing, seldom while the chat is closed */
    async function poll() {
      clearTimeout(timer);
      if (!talk) return;
      const mine = ++turn;
      if (document.visibilityState !== 'hidden') {
        try {
          const r = await call('chat.poll', { chat: talk.chat, token: talk.token, after: last });
          if (mine !== turn) return;
          const before = `${status}${rated}`;
          status = r.status;
          rated = !!r.rating;
          add(r.messages);
          if (panel && before !== `${status}${rated}`) draw(false);
        } catch (e) {
          if (mine !== turn) return;
          if (e.code === 'chat_gone') return forget();
        }
      }
      if (!panel && status === 'closed') return;
      const quiet = Date.now() - active;
      timer = setTimeout(poll, !panel || status === 'closed' ? 20_000 : quiet < 120_000 ? 3000 : quiet < 600_000 ? 7000 : 20_000);
    }

    function drawTalk() {
      panel.replaceChildren(top(), log, status === 'closed' ? ended() : composer());
      add([]);
      toEnd();
      poll();
    }

    function composer() {
      const bad = el('div', { class: 'under bad', role: 'alert' });
      const text = el('textarea', {
        rows: 1,
        maxlength: 4000,
        placeholder: 'Write a message',
        'aria-label': 'Message',
        oninput: () => {
          text.style.height = 'auto';
          text.style.height = `${text.scrollHeight + 2}px`;
        },
        onkeydown: (e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
          e.preventDefault();
          form.requestSubmit();
        },
      });
      const send = el('button', { type: 'submit', 'aria-label': 'Send' }, icon('send'));
      const form = el(
        'form',
        {
          class: 'say',
          onsubmit: async (e) => {
            e.preventDefault();
            const message = text.value.trim();
            if (!message || send.disabled) return;
            bad.textContent = '';
            send.disabled = true;
            text.value = '';
            text.style.height = 'auto';
            const bubble = el('div', { class: 'msg visitor wait' }, message);
            log.append(bubble);
            toEnd();
            active = Date.now();
            try {
              const r = await call('chat.send', { chat: talk.chat, token: talk.token, message });
              if (shown.has(r.message.id)) bubble.remove();
              else shown.add(r.message.id);
              bubble.classList.remove('wait');
              poll();
            } catch (err) {
              bubble.remove();
              if (!text.value) text.value = message;
              bad.textContent = err.message;
            }
            send.disabled = false;
            text.focus();
          },
        },
        text,
        send,
      );
      return el('div', null, form, bad);
    }

    function ended() {
      const box = el('div', { class: 'end' });
      const again = el('button', { class: 'plain', type: 'button', onclick: forget }, 'Start a new chat');
      if (rated) {
        box.append(el('p', { class: 'hint' }, 'Thanks for your rating.'), again);
        return box;
      }
      const note = el('p', { class: 'hint' }, 'How was this chat?');
      const rate = async (rating, feedback) => {
        stars.forEach((b, i) => {
          b.classList.toggle('on', i < rating);
          b.setAttribute('aria-pressed', String(i + 1 === rating));
        });
        try {
          await call('chat.rate', { chat: talk.chat, token: talk.token, rating, feedback });
          rated = true;
          return true;
        } catch (err) {
          note.textContent = err.message;
          return false;
        }
      };
      const stars = [1, 2, 3, 4, 5].map((n) =>
        el(
          'button',
          {
            type: 'button',
            'aria-label': `${n} ${n === 1 ? 'star' : 'stars'}`,
            'aria-pressed': 'false',
            onclick: async () => {
              if (!(await rate(n)) || box.querySelector('textarea')) return;
              const more = el('textarea', { rows: 2, maxlength: 1000, 'aria-label': 'Anything to add?', placeholder: 'Anything to add? (optional)' });
              again.before(
                more,
                el(
                  'button',
                  {
                    class: 'main',
                    type: 'button',
                    onclick: async () => {
                      const given = stars.findIndex((b) => b.getAttribute('aria-pressed') === 'true') + 1;
                      if (await rate(given, more.value)) box.replaceWith(ended());
                    },
                  },
                  'Send',
                ),
              );
              more.focus();
            },
          },
          icon('star'),
        ),
      );
      box.append(note, el('div', { class: 'stars', role: 'group', 'aria-label': 'Rating' }, ...stars), again);
      return box;
    }

    if (talk) poll();
    if (demo) open(true);
  }

  // ---------------------------------------------------------------- start

  if (demo) {
    // The settings window sends the chat as it is being edited
    addEventListener('message', (e) => e.source === parent && e.data?.studioChat && drawChats([e.data.studioChat]));
    parent.postMessage({ studioChatReady: true }, '*');
    return;
  }

  const begin = async () => {
    let widgets;
    if (!inPreview) {
      countVisits();
      widgets = (await pageOpened(true).catch(() => null))?.widgets;
    }
    widgets ??= (await call('chat.config').catch(() => null))?.widgets;
    drawChats(widgets);
  };
  // A page the browser only loads in advance isn't a visit yet
  if (document.prerendering) document.addEventListener('prerenderingchange', begin, { once: true });
  else setTimeout(begin, 200);
})();
