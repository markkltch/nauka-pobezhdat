// Наука побеждать · Штаб — interface behaviour: composer, voice, attachments, mobile menu.
(() => {
  const touch = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const landingPlan = new URLSearchParams(location.search).get('plan');  // read before the board tidies the address

  // a long request (the mentor thinks for 10–30 s): lock the form and say so
  document.addEventListener('submit', e => {
    const f = e.target; if (f.dataset.busy === undefined) return;
    const b = f.querySelector('[type=submit]'); if (b) { b.disabled = true; b.setAttribute('aria-busy', 'true'); }
    const n = f.querySelector('[data-busy-note]'); if (n) n.hidden = false;
  });

  // Computer: Enter sends, Shift+Enter breaks the line. Phone: Enter is a new line, the button sends.
  document.addEventListener('keydown', e => {
    const t = e.target;
    if (e.key !== 'Enter' || touch || e.shiftKey || e.isComposing || !t.matches('textarea[data-enter-sends]')) return;
    e.preventDefault();
    const f = t.form, file = f.querySelector('input[type=file]');
    if (t.value.trim() || (file && file.files.length)) f.requestSubmit();
  });
  document.querySelectorAll('textarea[data-enter-sends]').forEach(t => {
    t.setAttribute('enterkeyhint', touch ? 'enter' : 'send');
    if (touch) t.removeAttribute('autofocus');
    const grow = () => { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, innerHeight * 0.4) + 'px'; };
    t.addEventListener('input', grow); grow();
  });

  // the text is required unless a file is attached
  document.querySelectorAll('.composer').forEach(f => {
    const t = f.querySelector('textarea'), file = f.querySelector('input[type=file]'), chip = f.querySelector('[data-file-chip]');
    if (!file) return;
    const sync = () => {
      const has = file.files.length > 0;
      t.required = !has;
      if (chip) { chip.hidden = !has; chip.querySelector('span').textContent = has ? file.files[0].name : ''; }
    };
    file.addEventListener('change', () => {
      if (file.files[0] && file.files[0].size > 5 * 1024 * 1024) { alertInline(f, 'Файл больше 5 МБ'); file.value = ''; }
      sync();
    });
    chip?.querySelector('button')?.addEventListener('click', () => { file.value = ''; sync(); t.focus(); });
    sync();
  });

  function alertInline(form, text) {
    let n = form.querySelector('[data-inline-error]');
    if (!n) { n = document.createElement('p'); n.className = 'composer__note composer__note--err'; n.dataset.inlineError = ''; n.setAttribute('role', 'alert'); form.append(n); }
    n.textContent = text; n.hidden = !text;
  }

  // voice: record 16 kHz mono PCM in the browser, the server sends it to SpeechKit
  document.querySelectorAll('[data-voice]').forEach(btn => {
    const form = btn.closest('form'), ta = form.querySelector('textarea'), max = +btn.dataset.max || 30;
    let rec = null;
    if (!navigator.mediaDevices?.getUserMedia) { btn.hidden = true; return; }
    btn.addEventListener('click', async () => {
      if (rec) { rec.stop(); return; }
      alertInline(form, '');
      try { rec = await record(max, s => { btn.dataset.sec = s; }); }
      catch { alertInline(form, 'Нет доступа к микрофону. Разрешите его в настройках браузера.'); return; }
      btn.classList.add('is-rec'); btn.setAttribute('aria-pressed', 'true'); btn.setAttribute('aria-label', 'Остановить запись');
      const pcm = await rec.done; rec = null;
      btn.classList.remove('is-rec'); btn.setAttribute('aria-pressed', 'false'); btn.setAttribute('aria-label', 'Записать голосом'); delete btn.dataset.sec;
      if (pcm.byteLength < 16000) { alertInline(form, 'Запись слишком короткая'); return; }
      btn.disabled = true; btn.classList.add('is-busy'); alertInline(form, 'Распознаю…');
      try {
        const r = await fetch('/voice', { method: 'POST', body: pcm, headers: { 'Content-Type': 'application/octet-stream' } });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Ошибка');
        ta.value = (ta.value.trim() ? ta.value.trim() + ' ' : '') + j.text;
        ta.dispatchEvent(new Event('input')); ta.focus();
        alertInline(form, j.left <= 3 ? `Голосовых в этом месяце осталось: ${j.left}` : '');
      } catch (err) { alertInline(form, err.message); }
      finally { btn.disabled = false; btn.classList.remove('is-busy'); }
    });
  });

  async function record(maxSec, onTick) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = []; let stopped = false, resolve;
    const done = new Promise(r => { resolve = r; });
    proc.onaudioprocess = e => { if (!stopped) chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
    src.connect(proc); proc.connect(ctx.destination);
    const started = Date.now();
    const tick = setInterval(() => { const s = Math.floor((Date.now() - started) / 1000); onTick(`${s}`); if (s >= maxSec) stop(); }, 250);
    function stop() {
      if (stopped) return; stopped = true; clearInterval(tick);
      proc.disconnect(); src.disconnect(); stream.getTracks().forEach(t => t.stop());
      const rate = ctx.sampleRate; ctx.close();
      resolve(toPcm16k(chunks, rate));
    }
    return { stop, done };
  }

  function toPcm16k(chunks, rate) {
    const len = chunks.reduce((n, c) => n + c.length, 0), all = new Float32Array(len);
    let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
    const ratio = rate / 16000, outLen = Math.floor(len / ratio), out = new DataView(new ArrayBuffer(outLen * 2));
    for (let i = 0; i < outLen; i++) {
      const a = Math.floor(i * ratio), b = Math.min(len, Math.floor((i + 1) * ratio));
      let sum = 0; for (let j = a; j < b; j++) sum += all[j];
      const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
      out.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    return out.buffer;
  }

  // the phone top bar draws its hairline only once the page has scrolled
  {
    let raf = 0;
    const mark = () => { raf = 0; document.documentElement.classList.toggle('is-scrolled', (document.querySelector('.talk__scroll')?.scrollTop || scrollY) > 4); };
    // capture: the conversation screen scrolls its own frame, and that scroll does not reach the window
    addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(mark); }, { passive: true, capture: true });
    mark();
  }

  // the conversation screen is a fixed frame: only the conversation scrolls, the field floats over its end;
  // the frame keeps room under the last message as tall as the field
  {
    const talk = document.querySelector('.chat-frame .talk'), field = talk?.querySelector(':scope > .composer');
    if (talk && field && window.ResizeObserver) {
      const fit = () => talk.style.setProperty('--composer-h', (field.isConnected ? field.offsetHeight : 0) + 'px');
      new ResizeObserver(fit).observe(field); fit();
    }
    // «вниз»: once you have scrolled up from the last message, a round button takes you back to it
    const sc = talk?.querySelector('.talk__scroll');
    if (sc) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'to-end'; btn.tabIndex = -1;
      btn.setAttribute('aria-label', 'К последнему сообщению'); btn.title = 'К последнему сообщению';
      btn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v9.6M3.6 8.4 8 12.8l4.4-4.4"/></svg>';
      talk.append(btn);
      let raf = 0;
      const check = () => {
        raf = 0;
        const away = sc.scrollHeight - sc.scrollTop - sc.clientHeight > Math.max(160, sc.clientHeight * 0.35);
        btn.classList.toggle('is-shown', away); btn.tabIndex = away ? 0 : -1;
      };
      const queue = () => { if (!raf) raf = requestAnimationFrame(check); };
      sc.addEventListener('scroll', queue, { passive: true });
      if (window.ResizeObserver) { const ro = new ResizeObserver(queue); ro.observe(sc); sc.firstElementChild && ro.observe(sc.firstElementChild); }
      btn.addEventListener('click', () => {
        const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
        sc.scrollTo({ top: sc.scrollHeight, behavior: calm ? 'auto' : 'smooth' });
      });
      check();
    }
    // the frame follows what is visible: the on-screen keyboard pans and shortens the page on a phone or tablet
    // (Safari, Yandex). Only on touch screens: a computer has no such keyboard, and Safari on a Mac reports
    // a visible height a little short of the window, which left a blank strip under the frame
    if (talk && window.visualViewport) {
      const vv = visualViewport, root = document.documentElement.style, touch = matchMedia('(pointer: coarse)');
      const html = document.documentElement;
      const pin = () => {
        const on = touch.matches && Math.abs(vv.scale - 1) <= 0.01;
        html.classList.toggle('vv-pin', on);
        if (!on) { root.removeProperty('--vv-h'); root.removeProperty('--vv-top'); return; }
        root.setProperty('--vv-h', vv.height + 'px'); root.setProperty('--vv-top', vv.offsetTop + 'px');
      };
      vv.addEventListener('resize', pin); vv.addEventListener('scroll', pin);
      addEventListener('resize', pin); touch.addEventListener?.('change', pin); pin();
    }
  }

  // phone: the side list opens as a drawer
  const side = document.querySelector('.side'), openers = document.querySelectorAll('[data-menu]');
  if (side && openers.length) {
    const scrim = document.createElement('div'); scrim.className = 'scrim';
    side.parentElement.append(scrim);   // next to the drawer: the conversation frame is a layer of its own, the dimming must sit inside it
    const phone = matchMedia('(max-width: 759px)');
    // a closed drawer is out of the tab order and hidden from screen readers
    const sync = () => { side.inert = phone.matches && !document.body.classList.contains('menu-open'); };
    const set = (on, back) => {
      document.body.classList.toggle('menu-open', on);
      openers.forEach(b => b.setAttribute('aria-expanded', on));
      sync();
      if (on) side.querySelector('a, button')?.focus();
      else if (back) openers[0].focus();
    };
    openers.forEach(b => b.addEventListener('click', () => set(!document.body.classList.contains('menu-open'))));
    scrim.addEventListener('click', () => set(false));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('menu-open')) set(false, true); });
    phone.addEventListener('change', sync); sync();
  }

  // show or hide a password
  document.querySelectorAll('[data-pw-toggle]').forEach(btn => btn.addEventListener('click', () => {
    const input = btn.parentElement.querySelector('input'), show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Скрыть' : 'Показать';
    btn.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
    btn.setAttribute('aria-pressed', String(show));
    input.focus();
  }));

  // examples on the start screen fill the field
  document.querySelectorAll('[data-example]').forEach(b => b.addEventListener('click', () => {
    const t = document.getElementById('say'); if (!t) return;
    t.value = b.dataset.example; t.dispatchEvent(new Event('input')); t.focus();
  }));

  // a разбор's menu: ⋯ opens «Переименовать» and «Удалить»; each opens a dialog that posts to the server
  const I = {
    pen: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.6 2.6l2.8 2.8-7.9 7.9H2.7v-2.8z"/><path d="M9.2 4l2.8 2.8"/></svg>',
    bin: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.8 4.3h10.4M6.3 4.3V2.8h3.4v1.5M4.2 4.3l.7 9h6.2l.7-9M6.7 6.8v4.2M9.3 6.8v4.2"/></svg>',
    team: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6" cy="5.5" r="2.3"/><path d="M2 13c.5-2.3 2-3.6 4-3.6s3.5 1.3 4 3.6M11 4.5a2 2 0 010 4M12.5 13c-.2-1.4-.8-2.4-1.7-3"/></svg>',
    count: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.7"/><path d="M8 5v3.2l2 1.3"/></svg>',
    bell: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 11.5V7.2a4 4 0 018 0v4.3l1.2 1.2H2.8zM6.6 14.2a1.6 1.6 0 002.8 0"/></svg>',
    out: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="5.5" r="2.4"/><path d="M2.2 13.2c.5-2.4 2.1-3.7 4.3-3.7 1 0 1.9.3 2.6.8M10.5 10.5l3 3M13.5 10.5l-3 3"/></svg>'
  };
  const here = () => location.pathname + location.search;
  let pop = null, popFor = null;
  const closePop = (back) => {
    if (!pop) return;
    pop.remove(); pop = null;
    if (popFor) { popFor.setAttribute('aria-expanded', 'false'); if (back) popFor.focus(); }
    popFor = null;
  };
  function dialog(build) {
    const d = document.createElement('dialog'); d.className = 'dlg';
    const f = document.createElement('form'); f.method = 'post'; d.append(f);
    build(f, () => d.close());
    d.addEventListener('close', () => { d.remove(); popFor?.focus(); });
    d.addEventListener('click', e => { if (e.target === d) d.close(); });   // a click on the backdrop
    document.body.append(d); d.showModal();
    return d;
  }
  function el(tag, cls, html) { const n = document.createElement(tag); if (cls) n.className = cls; if (html) n.innerHTML = html; return n; }
  function acts(f, close, okText) {
    const row = el('div', 'dlg__acts');
    const no = el('button', 'btn btn--secondary'); no.type = 'button'; no.textContent = 'Отмена'; no.addEventListener('click', close);
    const ok = el('button', 'btn btn--primary'); ok.type = 'submit'; ok.textContent = okText;
    row.append(no, ok); f.append(row);
    const next = el('input'); next.type = 'hidden'; next.name = 'next'; next.value = here(); f.append(next);
    return ok;
  }
  function askRename(b) {
    const sid = b.dataset.sitMenu;
    dialog((f, close) => {
      f.action = `/app/${sid}/rename`;
      const h = el('h2'); h.textContent = 'Переименовать разбор'; f.append(h);
      const label = el('label'); label.className = 'sr-only'; label.textContent = 'Название'; label.htmlFor = 'dlg-title';
      const i = el('input'); i.type = 'text'; i.name = 'title'; i.id = 'dlg-title'; i.maxLength = 160; i.required = true; i.value = b.dataset.title;
      f.append(label, i);
      acts(f, close, 'Сохранить');
      setTimeout(() => { i.focus(); i.select(); });
    });
  }
  function askDelete(b) {
    const sid = b.dataset.sitMenu;
    dialog((f, close) => {
      f.action = `/app/${sid}/delete`;
      const h = el('h2'); h.textContent = 'Удалить разбор?'; f.append(h);
      const p = el('p'), t = el('b'); t.textContent = `«${b.dataset.title}»`;
      p.append(t, document.createTextNode(' исчезнет вместе с перепиской и планом. Вернуть его будет нельзя.')); f.append(p);
      if (b.dataset.shtab) { const n = el('p', 'dlg__note', I.team); n.append(document.createTextNode('Задачи, которые вы отправили в штаб, останутся у команды.')); f.append(n); }
      const c = el('p', 'dlg__note', I.count); c.append(document.createTextNode('Разбор останется в счётчике этого месяца.')); f.append(c);
      const ok = acts(f, close, 'Удалить');
      setTimeout(() => ok.focus());
    });
  }
  // a small menu under a ⋯ button: items are {label, icon, run, danger, disabled}
  function openMenu(b, label, items) {
    if (popFor === b) { closePop(); return; }
    closePop();
    pop = el('div', 'pop'); pop.setAttribute('role', 'menu'); pop.setAttribute('aria-label', label);
    items.forEach(it => {
      const x = el('button', it.danger ? 'pop__danger' : '', it.icon); const t = el('span'); t.textContent = it.label; x.append(t);
      x.type = 'button'; x.setAttribute('role', 'menuitem'); x.disabled = !!it.disabled;
      if (it.run) x.addEventListener('click', () => { closePop(); it.run(); });
      pop.append(x);
    });
    document.body.append(pop);
    popFor = b; b.setAttribute('aria-expanded', 'true');
    const r = b.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    let top = r.bottom + 6; if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 6);
    pop.style.top = `${top}px`; pop.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
    pop.querySelector('button:not(:disabled)')?.focus();
  }
  const menus = [];   // [selector, label, (button) => items]
  menus.push(['[data-sit-menu]', 'Действия с разбором', b => [
    { label: 'Переименовать', icon: I.pen, run: () => askRename(b) },
    { label: 'Удалить', icon: I.bin, danger: true, run: () => askDelete(b) }]]);
  document.addEventListener('click', e => {
    for (const [sel, label, items] of menus) {
      const b = e.target.closest(sel);
      if (b) { e.preventDefault(); openMenu(b, label, items(b)); return; }
    }
    if (pop && !pop.contains(e.target)) closePop();
  });
  document.addEventListener('keydown', e => {
    if (!pop) return;
    const items = [...pop.querySelectorAll('button:not(:disabled)')], i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(true); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
    else if (e.key === 'Tab') closePop();
  }, true);
  addEventListener('resize', () => closePop());
  document.querySelector('.side')?.addEventListener('scroll', () => closePop(), { passive: true });

  // the shtab's board: filters by the situation and by person, tasks changed in place (no page reload),
  // ⋯ on a task: change, nudge the assignee, delete; ⋯ on a person (for the head): remove from the shtab
  const board = document.getElementById('board');
  if (board && board.querySelector('.sit')) {
    const said = { sent: 'План в штабе — задачи у исполнителей', added: 'Задача добавлена', saved: 'Сохранено', deleted: 'Задача удалена', reminded: 'Напоминание ушло на почту',
                   removed: 'Участник исключён из штаба', renamed: 'Название сохранено', failed: 'Письмо не ушло. Попробуйте позже' };
    const crew = () => JSON.parse(document.getElementById('crew-data')?.textContent || '[]');
    let toastEl = null, toastT = 0;
    const toast = text => {
      if (!text) return;
      if (!toastEl) { toastEl = el('div', 'toast'); toastEl.setAttribute('role', 'status'); document.body.append(toastEl); }
      toastEl.textContent = text; requestAnimationFrame(() => toastEl.classList.add('is-on'));
      clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('is-on'), 2600);
    };
    const first = board.querySelector('[data-flash]');
    if (first) { toast(said[first.dataset.toast]); first.remove(); history.replaceState(null, '', location.pathname); }

    let fState = null, fWho = 'all';
    const stateName = { late: 'горит', soon: 'сегодня и завтра', week: 'на неделе' };
    function applyFilters() {
      let shown = 0;
      board.querySelectorAll('.op[data-op]').forEach(op => {
        let any = 0;
        op.querySelectorAll('.tk').forEach(li => {
          const ok = (!fState || li.dataset.state === fState) && (fWho === 'all' || li.dataset.who === fWho);
          li.hidden = !ok; if (ok) any++;
        });
        op.hidden = !any; shown += any;
      });
      const doneG = board.querySelector('[data-done-group]');
      if (doneG) {
        let any = 0;
        doneG.querySelectorAll('.tk').forEach(li => { const ok = fWho === 'all' || li.dataset.who === fWho; li.hidden = !ok; if (ok) any++; });
        doneG.hidden = !!fState || !any;
      }
      board.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.filter === fState)));
      board.querySelectorAll('[data-who-filter]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.whoFilter === fWho)));
      const active = !!fState || fWho !== 'all';
      const note = board.querySelector('[data-filter-note]');
      if (note) {
        note.hidden = !active;
        const who = fWho === 'all' ? '' : (fWho === board.dataset.me ? 'мои' : (crew().find(c => String(c.id) === fWho)?.name || ''));
        note.querySelector('span').textContent = 'Показаны: ' + [fState && stateName[fState], who].filter(Boolean).join(' · ');
      }
      const ef = board.querySelector('[data-empty-filter]'); if (ef) ef.hidden = !active || shown > 0;
      const ea = board.querySelector('[data-empty-all]'); if (ea) ea.hidden = active;
    }
    board.addEventListener('click', e => {
      const f = e.target.closest('[data-filter]');
      if (f) { fState = fState === f.dataset.filter ? null : f.dataset.filter; applyFilters(); return; }
      const w = e.target.closest('[data-who-filter]');
      if (w) { const v = w.dataset.whoFilter; fWho = v !== 'all' && fWho === v ? 'all' : v; applyFilters(); return; }
      if (e.target.closest('[data-filter-reset]')) { fState = null; fWho = 'all'; applyFilters(); return; }
      const c = e.target.closest('[data-copy]');
      if (c) {
        const i = board.querySelector(c.dataset.copy); i.select();
        (navigator.clipboard ? navigator.clipboard.writeText(i.value) : Promise.reject()).catch(() => document.execCommand('copy'))
          .finally(() => { c.textContent = 'Скопировано'; setTimeout(() => { c.textContent = 'Скопировать'; }, 2000); });
      }
    });
    board.addEventListener('change', e => { if (e.target.matches('select[data-autosubmit]')) e.target.form.requestSubmit(); });
    board.addEventListener('input', e => { const a = e.target.closest('[data-add]'); if (a) a.classList.toggle('is-open', !!e.target.value); });

    // every change goes to the server in the background; the board comes back and replaces itself
    document.addEventListener('submit', async e => {
      const f = e.target;
      if (!f.matches('form[data-soft]')) return;
      e.preventDefault();
      if (f.dataset.sending) return;
      f.dataset.sending = '1';
      const body = new FormData(f), li = f.closest('.tk');
      let note = '';
      if (f.hasAttribute('data-toggle') && li) {
        const t = f.querySelector('.tick'), on = t.getAttribute('aria-checked') !== 'true';
        t.setAttribute('aria-checked', String(on)); li.classList.add('is-leaving');
        note = on ? 'Задача сделана' : 'Задача снова в работе';
        await new Promise(r => setTimeout(r, 380));
      }
      f.closest('dialog')?.close();
      try {
        const res = await fetch(f.action, { method: 'POST', body, credentials: 'same-origin' });
        const url = new URL(res.url);
        const doc = res.ok && url.pathname.startsWith('/shtab/') ? new DOMParser().parseFromString(await res.text(), 'text/html') : null;
        const nb = doc?.getElementById('board');
        if (!nb) { location.assign(res.url); return; }
        const key = n => `${n.id}|${n.dataset.state}|${n.dataset.who}`;
        const before = new Set([...board.querySelectorAll('.tk')].map(key));
        const openDone = board.querySelector('[data-done-group]')?.open;
        board.replaceChildren(...nb.childNodes);
        board.querySelector('[data-flash]')?.remove();
        if (openDone) board.querySelector('[data-done-group]')?.setAttribute('open', '');
        const fresh = [...board.querySelectorAll('.tk')].filter(n => !before.has(key(n)));
        fresh.forEach(n => n.classList.add('is-new'));
        setTimeout(() => fresh.forEach(n => n.classList.remove('is-new')), 1500);
        // the head: the name, the line under it, the tab's title
        const head = document.querySelector('.shtab-head__row > div'), nhead = doc.querySelector('.shtab-head__row > div');
        if (head && nhead) head.replaceChildren(...nhead.childNodes);
        document.title = doc.title;
        applyFilters();
        toast(said[url.searchParams.get('done')] || note);
        if (f.hasAttribute('data-add')) board.querySelector('[data-add] input[name="text"]')?.focus();
      } catch {
        li?.classList.remove('is-leaving');
        toast('Нет связи. Попробуйте ещё раз');
      } finally { delete f.dataset.sending; }
    });
    const post = action => {
      const f = el('form'); f.method = 'post'; f.action = action; f.dataset.soft = ''; f.hidden = true;
      document.body.append(f); f.requestSubmit(); setTimeout(() => f.remove(), 8000);
    };
    const field = (label, control) => { const l = el('label', 'dlg__field'); const s = el('span'); s.textContent = label; l.append(s, control); return l; };
    function askEditTask(b) {
      dialog((f, close) => {
        f.action = `/steps/${b.dataset.taskMenu}/edit`; f.dataset.soft = '';
        const h = el('h2'); h.textContent = 'Задача'; f.append(h);
        const ta = el('textarea'); ta.name = 'text'; ta.required = true; ta.maxLength = 500; ta.value = b.dataset.text;
        const who = el('select'); who.name = 'assignee_id';
        [{ id: 0, name: 'Без исполнителя' }, ...crew()].forEach(c => { const o = el('option'); o.value = c.id; o.textContent = c.name; o.selected = String(c.id) === b.dataset.who; who.append(o); });
        const due = el('input'); due.type = 'date'; due.name = 'due'; due.value = b.dataset.due;
        const row = el('div', 'dlg__row'); row.append(field('Исполнитель', who), field('Срок', due));
        f.append(field('Что сделать', ta), row);
        acts(f, close, 'Сохранить');
        setTimeout(() => ta.focus());
      });
    }
    function askDeleteTask(b) {
      dialog((f, close) => {
        f.action = `/steps/${b.dataset.taskMenu}/delete`; f.dataset.soft = '';
        const h = el('h2'); h.textContent = 'Удалить задачу?'; f.append(h);
        const p = el('p'), t = el('b'); t.textContent = `«${b.dataset.text.length > 120 ? b.dataset.text.slice(0, 120) + '…' : b.dataset.text}»`;
        p.append(t, document.createTextNode(` исчезнет у всех в штабе${b.dataset.plan ? ` и из плана «${b.dataset.plan}»` : ''}. Вернуть будет нельзя.`));
        f.append(p);
        const ok = acts(f, close, 'Удалить'); setTimeout(() => ok.focus());
      });
    }
    function askRemoveMember(b) {
      dialog((f, close) => {
        f.action = b.dataset.action; f.dataset.soft = '';
        const h = el('h2'); h.textContent = `Исключить из штаба: ${b.dataset.name}?`; f.append(h);
        const p = el('p'); p.textContent = 'Человек больше не увидит задачи штаба.' +
          (+b.dataset.open ? ` Его задачи в работе (${b.dataset.open}) останутся без исполнителя — назначьте их другим.` : '') +
          ' Позвать обратно можно той же ссылкой-приглашением.';
        f.append(p);
        const ok = acts(f, close, 'Исключить'); setTimeout(() => ok.focus());
      });
    }
    function askEditShtab(b) {
      dialog((f, close) => {
        f.action = b.dataset.action; f.dataset.soft = '';
        const h = el('h2'); h.textContent = 'Название штаба'; f.append(h);
        const name = el('input'); name.type = 'text'; name.name = 'name'; name.required = true; name.maxLength = 120; name.value = b.dataset.name;
        name.placeholder = 'Например, Склад № 2';
        const about = el('input'); about.type = 'text'; about.name = 'about'; about.maxLength = 240; about.value = b.dataset.about;
        about.placeholder = 'Например, отдел логистики';
        const hint = el('p', 'dlg__note'); hint.textContent = 'Название видят все участники: в шапке штаба, в меню и в письмах-напоминаниях.';
        f.append(field('Название', name), field('Описание — необязательно', about), hint);
        acts(f, close, 'Сохранить');
        setTimeout(() => { name.focus(); name.select(); });
      });
    }
    document.addEventListener('click', e => { const b = e.target.closest('[data-shtab-edit]'); if (b) askEditShtab(b); });
    menus.push(['[data-task-menu]', 'Действия с задачей', b => {
      const name = (b.dataset.whoName || '').split(' ')[0];
      const items = [{ label: 'Изменить', icon: I.pen, run: () => askEditTask(b) }];
      if (b.dataset.remind === 'ok') items.push({ label: `Напомнить: ${name}`, icon: I.bell, run: () => post(`/steps/${b.dataset.taskMenu}/remind`) });
      else if (b.dataset.remind === 'sent') items.push({ label: 'Напомнили сегодня', icon: I.bell, disabled: true });
      else if (b.dataset.remind === 'off') items.push({ label: `${name}: напоминания выключены`, icon: I.bell, disabled: true });
      items.push({ label: 'Удалить', icon: I.bin, danger: true, run: () => askDeleteTask(b) });
      return items;
    }]);
    menus.push(['[data-member-menu]', 'Действия с участником', b => [
      { label: 'Исключить из штаба', icon: I.out, danger: true, run: () => askRemoveMember(b) }]]);
    applyFilters();
  }

  // sending like a messenger: no page reload. The message flies from the field into the conversation at once,
  // the mentor «думает» in three dots, and when the server answers, the new part of the conversation rises in
  // place of the dots. The field keeps its focus, so a phone keeps its keyboard. Anything unexpected (a sign-in
  // page, the month's limit, no conversation on the answer page) falls back to an ordinary page load.
  const composer = document.querySelector('form.composer');

  // the gift after the second разбор: once, a moment after the plan is on screen
  function gift() {
    const d = document.querySelector('.feed dialog[data-gift]');
    if (!d || typeof d.showModal !== 'function') return;
    document.body.append(d);                       // out of the feed, so the next answer does not take it away
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => {
      d.showModal(); d.classList.add('is-go');
      d.querySelector('.btn--primary')?.focus({ preventScroll: true });
      if (calm || !d.animate) return;
      setTimeout(() => {                           // a small salute when the letter is out
        const stage = d.querySelector('.gift__stage'), colors = ['#a8142f', '#e9cf97', '#b92a40', '#12201a'];
        for (let i = 0; i < 26; i++) {
          const sp = document.createElement('i'); sp.className = 'gift__spark'; sp.style.background = colors[i % 4];
          stage.append(sp);
          const a = (i / 26) * Math.PI * 2 + Math.random() * .3, r = 70 + Math.random() * 70;
          sp.animate([{ transform: 'translate(0,0) rotate(0)', opacity: 1 },
                      { transform: `translate(${Math.cos(a) * r}px, ${Math.sin(a) * r * .8 + 30}px) rotate(${Math.random() * 540}deg)`, opacity: 0 }],
                     { duration: 900 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' }).finished.then(() => sp.remove());
        }
      }, 1750);
    }, calm ? 300 : 900);
    d.addEventListener('close', () => d.remove(), { once: true });
    d.addEventListener('click', e => { if (e.target === d) d.close(); });   // a click on the dimmed backdrop
  }
  gift();
  if (composer && window.fetch && window.DOMParser) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ta = composer.querySelector('textarea'), fileIn = composer.querySelector('input[type=file]');
    const sendBtn = composer.querySelector('.composer__send');
    let sending = false;
    // a tap on «отправить» must not take the focus from the field: the phone's keyboard stays open
    sendBtn?.addEventListener('pointerdown', e => { if (document.activeElement === ta) e.preventDefault(); });
    const hhmm = () => new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' });
    const bubble = (text, file) => {
      const m = el('div', 'msg msg--me');
      if (file) {
        const p = el('p', 'msg__file', '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1.8h5.2L12 4.6v9.6H4z"/><path d="M9 1.8v3h3"/></svg><span><b></b><small>Файл</small></span>');
        p.querySelector('b').textContent = file; m.append(p);
      } else { const p = el('p'); p.textContent = text; const t = el('time'); t.textContent = hhmm(); m.append(p, t); }
      return m;
    };
    const typing = () => {
      // the compass needle looks for the direction, the dots march in step
      const m = el('div', 'msg msg--bot msg--typing', '<span class="av av--red" aria-hidden="true"><span class="mark" data-mark="arc"></span></span><div class="bot"><p class="typing" role="status">'
        + '<span class="typing__compass" aria-hidden="true"><svg viewBox="0 0 22 22"><circle class="typing__dial" cx="11" cy="11" r="9.3"/><path class="typing__ticks" d="M11 2.4v2.2M11 17.4v2.2M2.4 11h2.2M17.4 11h2.2"/><g class="typing__needle"><path d="M11 4.4 13.3 11H8.7z"/><path d="M11 17.6 8.7 11h4.6z"/></g><circle cx="11" cy="11" r="1.5"/></svg></span>'
        + '<span class="typing__t">Наставник обдумывает обстановку</span><span class="typing__march" aria-hidden="true"><i></i><i></i><i></i><i></i></span></p></div>');
      setTimeout(() => { const s = m.querySelector('.typing__t'); if (s) s.textContent = 'Наставник обдумывает обстановку — обычно 10–30 секунд'; }, 7000);
      return m;
    };
    // the message leaves the field: from where its text stood in the field to its place in the conversation
    function fly(m, from) {
      if (reduce) return;
      const p = m.querySelector('p'); if (!p) return;
      const to = p.getBoundingClientRect(), cs = getComputedStyle(p);
      const dx = from.x - (to.left + parseFloat(cs.paddingLeft)), dy = from.y - (to.top + parseFloat(cs.paddingTop));
      p.animate([{ transform: `translate(${dx}px, ${dy}px)`, backgroundColor: 'rgb(233 224 207 / 0)' },
                 { transform: 'none', backgroundColor: 'rgb(233 224 207 / 1)' }],
                { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1)' });
      m.querySelector('time')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 260, fill: 'backwards' });
    }
    // what scrolls: the frame of the conversation screen, or the page
    const scroller = () => document.querySelector('.talk__scroll') || document.scrollingElement;
    const toBottom = () => { const s = scroller(); s.scrollTo({ top: s.scrollHeight, behavior: reduce ? 'auto' : 'smooth' }); };
    // the answer page replaces the head, the side list, the conversation and the field's settings — not the field
    // itself, so the text, the voice button and the focus stay as they are
    function swap(doc) {
      const head = document.querySelector('.talk__head'), nhead = doc.querySelector('.talk__head');
      if (head && nhead) {
        [...head.children].forEach(c => { if (!c.matches('.talk__menu')) c.remove(); });
        [...nhead.children].forEach(c => { if (!c.matches('.talk__menu')) head.append(c); });
      }
      const side = document.querySelector('.side');
      const oldList = side?.querySelector('.list, .side__empty'), newList = doc.querySelector('.side .list, .side .side__empty');
      if (oldList && newList) oldList.replaceWith(newList);
      const oldLabel = side?.querySelector('.side__label'), newLabel = doc.querySelector('.side .side__label');
      if (oldLabel && newLabel) oldLabel.replaceWith(newLabel);
      const feed = document.querySelector('.feed'), nfeed = doc.querySelector('.feed');
      feed.replaceChildren(...nfeed.childNodes);
      const nform = doc.querySelector('form.composer');
      if (!nform) composer.remove();
      else {
        composer.setAttribute('action', nform.getAttribute('action'));
        ta.placeholder = nform.querySelector('textarea').placeholder;
        const l = composer.querySelector('label[for="say"]'), nl = nform.querySelector('label[for="say"]');
        if (l && nl) l.textContent = nl.textContent;
      }
      document.title = doc.title;
      return feed;
    }
    composer.addEventListener('submit', async e => {
      e.preventDefault(); e.stopPropagation();          // not the page-locking «busy» of an ordinary form
      if (sending) return;
      const text = ta.value.trim(), file = fileIn?.files[0];
      if (!text && !file) return;
      sending = true;
      const body = new FormData(composer);
      const feed = document.querySelector('.feed'), end = feed.querySelector('#end');
      const r = ta.getBoundingClientRect(), tcs = getComputedStyle(ta);
      const from = { x: r.left + parseFloat(tcs.paddingLeft), y: r.top + parseFloat(tcs.paddingTop) };
      // the start screen of a new situation steps aside for the conversation
      const start = feed.querySelector('.start');
      if (start) { if (!reduce) await start.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140 }).finished; start.remove(); }
      const mine = [];
      if (file) mine.push(bubble('', file.name));
      if (text) mine.push(bubble(text));
      const dots = typing();
      mine.concat(dots).forEach(n => end ? end.before(n) : feed.append(n));
      ta.value = ''; ta.dispatchEvent(new Event('input'));
      if (file) { fileIn.value = ''; fileIn.dispatchEvent(new Event('change')); }
      composer.classList.add('is-waiting');
      mine.forEach(m => fly(m, from));
      toBottom();
      try {
        const res = await fetch(composer.action, { method: 'POST', body, credentials: 'same-origin' });
        const url = new URL(res.url), doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        if (!res.ok || !url.pathname.startsWith('/app') || url.searchParams.has('limit') || !doc.querySelector('.feed')) {
          location.assign(res.url); return;
        }
        const failed = url.searchParams.has('err') || url.searchParams.has('ferr');
        if (url.pathname !== location.pathname) history.pushState(null, '', url.pathname);
        const before = document.querySelector('.talk__head')?.getBoundingClientRect().height || 0;
        const f = swap(doc);
        if (failed) {
          // the message was not taken: give it back to the field, show what the page says
          ta.value = text; ta.dispatchEvent(new Event('input'));
          if (file && window.DataTransfer) { const dt = new DataTransfer(); dt.items.add(file); fileIn.files = dt.files; fileIn.dispatchEvent(new Event('change')); }
          const note = [...f.querySelectorAll('.error, .notice')].pop();
          note?.classList.add('is-arriving'); note?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
        } else {
          // what is new is everything after my last message: it rises in place of the dots
          const me = [...f.querySelectorAll('.msg--me')].pop();
          const fresh = []; for (let n = me?.nextElementSibling; n; n = n.nextElementSibling) if (n.id !== 'end') fresh.push(n);
          fresh.forEach((n, i) => { n.classList.add('is-arriving'); n.style.animationDelay = `${i * 70}ms`; });
          // a short answer: to the end; a long one (a plan): its beginning under the head
          const s = scroller(), own = s !== document.scrollingElement;
          // in the frame the head is outside what scrolls; on the page it covers the top
          const origin = own ? s.getBoundingClientRect().top - s.scrollTop : -scrollY + before;
          const top = me ? me.getBoundingClientRect().top - origin - 16 : 0;
          const max = s.scrollHeight - s.clientHeight;
          s.scrollTo({ top: Math.min(Math.max(top, 0), max), behavior: reduce ? 'auto' : 'smooth' });
          gift();
        }
      } catch {
        dots.remove(); mine.forEach(m => m.remove());
        ta.value = text; ta.dispatchEvent(new Event('input'));
        alertInline(composer, 'Нет связи с сервером. Сообщение не отправлено — попробуйте ещё раз.');
      } finally {
        sending = false; composer.classList.remove('is-waiting');
      }
    });
    addEventListener('popstate', () => location.reload());
  }

  // «Разбор удалён»: say it once, then take the mark out of the address
  const flash = document.querySelector('[data-flash]');
  if (flash) {
    history.replaceState(null, '', location.pathname);
    setTimeout(() => { flash.style.opacity = '0'; setTimeout(() => flash.remove(), 450); }, 4000);
  }

  // keep the conversation at its end after an answer
  if (location.hash === '#end') document.getElementById('end')?.scrollIntoView({ block: 'end' });

  // «Отправить в штаб»: the plan's steps fly, each with its person, to the shtab (the sidebar link on a computer,
  // the menu button on a phone), then the shtab's board opens. Any trouble — the form simply goes.
  document.addEventListener('submit', e => {
    const f = e.target;
    if (!(f instanceof HTMLFormElement) || !f.classList.contains('plan-actions__send') || f.dataset.flown) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !Element.prototype.animate) return;
    e.preventDefault(); f.dataset.flown = '1';
    const go = () => HTMLFormElement.prototype.submit.call(f);
    const safety = setTimeout(go, 2600);
    try {
      const btn = f.querySelector('[type=submit]'); if (btn) { btn.disabled = true; btn.textContent = 'Отправляем в штаб…'; }
      const seen = r => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      const id = f.querySelector('[name=shtab_id]')?.value;
      const aim = [document.querySelector(`.side a[href="/shtab/${id}"]`), document.querySelector('.talk__menu'), btn]
        .find(n => n && seen(n.getBoundingClientRect()));
      const to = aim.getBoundingClientRect(), tx = to.left + Math.min(to.width / 2, 40), ty = to.top + to.height / 2;
      const steps = [...document.querySelectorAll('ul.steps > li.step')].filter(li => seen(li.getBoundingClientRect())).slice(0, 6);
      const from = steps.length ? steps : [btn];
      let landed = 0; const badge = document.createElement('span'); badge.className = 'fly-badge'; document.body.append(badge);
      badge.style.left = `${Math.min(to.right, innerWidth - 40) - 6}px`; badge.style.top = `${to.top - 10}px`;
      from.forEach((li, i) => {
        const r = li.getBoundingClientRect(), who = li.querySelector('.who .av')?.textContent.trim() || '✓';
        const tn = li.querySelector('.step__text')?.cloneNode(true); tn?.querySelectorAll('.kind').forEach(k => k.remove());
        const txt = (tn?.textContent || 'Задача').trim().replace(/\s+/g, ' ');
        const chip = document.createElement('div'); chip.className = 'fly-chip';
        chip.innerHTML = '<span class="fly-chip__av"></span><span class="fly-chip__t"></span>';
        chip.firstChild.textContent = who; chip.lastChild.textContent = txt.length > 34 ? txt.slice(0, 33) + '…' : txt;
        document.body.append(chip);
        const x0 = r.left + 12, y0 = r.top + Math.min(r.height / 2, 24) - 17, x1 = tx - 20, y1 = ty - 17;
        const cx = (x0 + x1) / 2, cy = Math.min(y0, y1) - 120;
        const frames = [];
        for (let k = 0; k <= 12; k++) {
          const t = k / 12, x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1, y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y1;
          frames.push({ transform: `translate(${x}px, ${y}px) scale(${1 - .55 * t})`, opacity: t > .9 ? (1 - t) * 10 : 1 });
        }
        li.classList?.add('is-sent');
        const a = chip.animate(frames, { duration: 780, delay: 120 + i * 120, easing: 'cubic-bezier(.45, 0, .25, 1)', fill: 'both' });
        a.onfinish = () => {
          chip.remove(); landed++;
          badge.textContent = `+${landed}`; badge.classList.add('is-on');
          aim.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.1)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });
          badge.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
          if (landed === from.length) { clearTimeout(safety); setTimeout(go, 380); }
        };
      });
    } catch (_) { clearTimeout(safety); go(); }
  });

  // a new rank: a salute bursts out of the medal (once, a moment after it lands)
  const rank = document.querySelector('[data-rankup]');
  if (rank && Element.prototype.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setTimeout(() => {
      const colors = ['#e9cf97', '#c9a85a', '#a8142f', '#12201a', '#fffdf8'];
      for (let i = 0; i < 34; i++) {
        const p = document.createElement('i'); p.className = 'rankup__spark';
        p.style.background = colors[i % colors.length]; if (i % 3 === 0) p.style.borderRadius = '50%';
        if (colors[i % colors.length] === '#fffdf8') p.style.boxShadow = '0 0 0 1px rgb(18 32 26 / .15)';
        rank.append(p);
        const a = (i / 34) * Math.PI * 2 + (i % 5) * .11, v = 110 + (i * 47 % 90), dx = Math.cos(a) * v, dy = Math.sin(a) * v;
        p.animate([
          { transform: 'translate(0, 0) rotate(0) scale(.6)', opacity: 1 },
          { transform: `translate(${dx * .7}px, ${dy * .7 - 20}px) rotate(${(i % 2 ? 1 : -1) * 200}deg) scale(1)`, opacity: 1, offset: .45 },
          { transform: `translate(${dx}px, ${dy + 70}px) rotate(${(i % 2 ? 1 : -1) * 420}deg) scale(.8)`, opacity: 0 }
        ], { duration: 1500 + (i % 4) * 160, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'forwards' }).onfinish = () => p.remove();
      }
    }, 520);
  }

  // «Учение» · Путь: the road draws itself once it comes into view; on a phone the map scrolls to where you are
  const route = document.querySelector('[data-route]');
  if (route) {
    const sc = route.querySelector('.uc-route__scroll'), now = route.querySelector('.uc-route__node.is-now .uc-route__dot');
    if (sc && now && sc.scrollWidth > sc.clientWidth + 4) {
      const svg = route.querySelector('svg'), k = svg.getBoundingClientRect().width / 900;
      sc.scrollLeft = Math.max(0, +now.getAttribute('cx') * k - sc.clientWidth / 2);
    }
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window && route.getBoundingClientRect().top > innerHeight * .2) {
      route.classList.add('is-armed');
      const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); requestAnimationFrame(() => route.classList.add('is-in')); } }, { threshold: .4 });
      io.observe(route);
    }
  }

  // the shtab's board after «Отправить в штаб»: the plan's tasks land one by one
  {
    const pid = landingPlan;
    const op = pid && document.querySelector(`.op[data-plan="${CSS.escape(pid)}"]`);
    if (op && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      op.querySelectorAll('.tk').forEach((t, i) => t.style.setProperty('--i', i));
      op.classList.add('is-landing');
      const r = op.getBoundingClientRect(); if (r.top > innerHeight * .7 || r.bottom < 0) op.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(() => op.classList.remove('is-landing'), 3200);
    }
  }
})();
