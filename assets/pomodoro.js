// hourglazs — Clock-in widget (local server only).
//
// Flow:
//  1. Click "Clock in" on any "doing" task card or its detail page.
//  2. A floating widget shows task name + elapsed clock-in time.
//  3. "Clock out" (or ✕) prompts for an end-of-day reflection, then logs
//     elapsed time via POST /api/log-work and saves the note via POST /api/reflect.
//  4. Session state lives in localStorage so it survives page reloads and
//     navigation between project views.
(() => {
  'use strict';

  const body = document.body;
  if (!body.hasAttribute('data-editable')) return;

  const SESSION_KEY = 'hourglazs.session';

  // ── local storage ─────────────────────────────────────────────────────────
  const store = {
    get()  { try { const v = localStorage.getItem(SESSION_KEY); return v ? JSON.parse(v) : null; } catch { return null; } },
    set(v) { try { localStorage.setItem(SESSION_KEY, JSON.stringify(v)); } catch {} },
    clear(){ try { localStorage.removeItem(SESSION_KEY); } catch {} },
  };

  // ── discover "doing" tasks on the current project page ────────────────────
  const findDoingTasks = () => {
    const project = body.dataset.project;
    if (!project) return [];
    const tasks = [];

    // Board view: cards carry data-status
    document.querySelectorAll('.card[data-id]').forEach(card => {
      if (card.dataset.status === 'doing') {
        tasks.push({
          project,
          id:    card.dataset.id,
          title: card.querySelector('.card-title')?.textContent?.trim() || card.dataset.id,
        });
      }
    });

    // Task detail page: .detail wrapper has data-status (added server-side)
    const detail = document.querySelector('.detail[data-id]');
    if (detail && detail.dataset.status === 'doing') {
      const rawTitle =
        document.querySelector('.detail-title')?.textContent ||
        document.querySelector('.title-input')?.value ||
        detail.dataset.id;
      tasks.push({ project, id: detail.dataset.id, title: rawTitle.trim() });
    }

    return tasks;
  };

  // ── API ───────────────────────────────────────────────────────────────────
  const logWork = (project, taskId, minutes) =>
    fetch('/api/log-work', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ project, task: taskId, minutes, category: 'development', text: '' }),
    })
    .then(r => r.ok ? r.json() : r.json().then(d => Promise.reject(new Error(d.error || r.statusText))))
    .then(d => { if (d && d.error) throw new Error(d.error); });

  const saveReflection = (project, text) =>
    fetch('/api/reflect', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ project, text }),
    })
    .then(r => r.ok ? r.json() : r.json().then(d => Promise.reject(new Error(d.error || r.statusText))))
    .then(d => { if (d && d.error) throw new Error(d.error); });

  // ── toast ─────────────────────────────────────────────────────────────────
  let _toastTimer;
  const toast = msg => {
    const el = document.querySelector('[data-toast]');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => el.classList.remove('show'), 4500);
  };

  // ── widget markup ─────────────────────────────────────────────────────────
  const makeEl = (tag, attrs = {}, text) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text !== undefined) el.textContent = text;
    return el;
  };

  const injectWidget = () => {
    if (document.getElementById('pomo-widget')) return;

    const widget = makeEl('div', { id: 'pomo-widget', role: 'complementary', 'aria-label': 'Clock-in' });

    const header = makeEl('div', { class: 'pomo-row pomo-header' });
    header.appendChild(makeEl('span', { class: 'pomo-task', id: 'pomo-task' }, '—'));
    header.appendChild(makeEl('button', { class: 'pomo-x', id: 'pomo-dismiss', title: 'Clock out', 'aria-label': 'Clock out' }, '✕'));

    const center = makeEl('div', { class: 'pomo-row pomo-center' });
    center.appendChild(makeEl('span', { class: 'pomo-time', id: 'pomo-time' }, '00:00'));
    center.appendChild(makeEl('span', { class: 'pomo-label' }, 'clocked in'));

    const btns = makeEl('div', { class: 'pomo-row pomo-btns' });
    btns.appendChild(makeEl('button', { class: 'pomo-btn pomo-primary', id: 'pomo-out' }, 'Clock out'));

    // Reflection panel — shown when clock-out is clicked
    const reflect = makeEl('div', { id: 'pomo-reflect', hidden: '' });
    reflect.appendChild(makeEl('p', { class: 'pomo-reflect-label' }, 'End-of-day reflection'));
    const ta = makeEl('textarea', {
      id: 'pomo-reflect-ta',
      placeholder: 'What did you work on today?',
      rows: '3',
      'aria-label': 'Day reflection',
    });
    reflect.appendChild(ta);
    const reflectBtns = makeEl('div', { class: 'pomo-row pomo-btns' });
    reflectBtns.appendChild(makeEl('button', { class: 'pomo-btn pomo-primary', id: 'pomo-reflect-save' }, 'Save & close'));
    reflectBtns.appendChild(makeEl('button', { class: 'pomo-btn', id: 'pomo-reflect-skip' }, 'Skip'));
    reflect.appendChild(reflectBtns);

    widget.appendChild(header);
    widget.appendChild(center);
    widget.appendChild(btns);
    widget.appendChild(reflect);
    document.body.appendChild(widget);
  };

  const $w    = id => document.getElementById(id);
  const showW = ()  => { injectWidget(); $w('pomo-widget').hidden = false; };
  const hideW = ()  => { const w = $w('pomo-widget'); if (w) w.hidden = true; };

  // ── time formatting ───────────────────────────────────────────────────────
  const pad2    = n => String(Math.floor(n)).padStart(2, '0');
  const fmtSecs = s => { const a = Math.abs(s); return pad2(Math.floor(a / 60)) + ':' + pad2(a % 60); };

  // ── render ────────────────────────────────────────────────────────────────
  let _tick;

  const render = () => {
    const sess = store.get();
    if (!sess) { hideW(); stopTick(); return; }
    showW();

    const taskEl = $w('pomo-task');
    const timeEl = $w('pomo-time');
    if (taskEl) taskEl.textContent = sess.title;
    if (timeEl) timeEl.textContent = fmtSecs(Math.round((Date.now() - sess.clockedIn) / 1000));
  };

  const startTick = () => { stopTick(); _tick = setInterval(render, 1000); };
  const stopTick  = () => { clearInterval(_tick); _tick = null; };

  // ── actions ───────────────────────────────────────────────────────────────

  // Show the reflection panel; actual clock-out runs after user responds.
  const handleClockOut = () => {
    const sess = store.get();
    if (!sess) { hideW(); return; }
    stopTick();
    const reflectEl = $w('pomo-reflect');
    const btnsEl    = document.querySelector('#pomo-widget .pomo-btns');
    const centerEl  = document.querySelector('#pomo-widget .pomo-center');
    if (reflectEl)  { reflectEl.hidden = false; const ta = $w('pomo-reflect-ta'); if (ta) { ta.value = ''; ta.focus(); } }
    if (btnsEl)     btnsEl.style.display = 'none';
    if (centerEl)   centerEl.style.display = 'none';
  };

  // Perform the actual clock-out after the reflection decision.
  const finishClockOut = reflectionText => {
    const sess = store.get();
    if (!sess) { hideW(); return; }

    const minsToLog = Math.floor((Date.now() - sess.clockedIn) / 60000);

    store.clear();
    hideW();

    const workPromise    = minsToLog > 0 ? logWork(sess.project, sess.id, minsToLog) : Promise.resolve();
    const reflectPromise = reflectionText ? saveReflection(sess.project, reflectionText) : Promise.resolve();

    Promise.all([workPromise, reflectPromise])
      .then(() => {
        const parts = [];
        if (minsToLog > 0)   parts.push(minsToLog + 'm logged');
        if (reflectionText)  parts.push('reflection saved');
        toast('Clocked out' + (parts.length ? ' · ' + parts.join(', ') : ''));
        setTimeout(() => location.reload(), 1400);
      })
      .catch(e => toast('Clock-out error: ' + e.message));
  };

  // ── start a session manually ───────────────────────────────────────────────
  const startSession = (taskId, taskTitle) => {
    const project = body.dataset.project;
    if (!project) return;
    const existing = store.get();
    if (existing) {
      toast('Already clocked in to: ' + existing.title);
      return;
    }
    store.set({ project, id: taskId, title: taskTitle, clockedIn: Date.now() });
    showW(); render(); startTick();
    toast('Clocked in: ' + taskTitle);
  };

  // ── button delegation ─────────────────────────────────────────────────────
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-clock-in]');
    if (btn) {
      e.stopPropagation();
      startSession(btn.dataset.clockIn, btn.dataset.clockTitle || btn.dataset.clockIn);
      return;
    }
    const id = e.target.id;
    if (!['pomo-dismiss', 'pomo-out', 'pomo-reflect-save', 'pomo-reflect-skip'].includes(id)) return;
    e.stopPropagation();
    if (id === 'pomo-out' || id === 'pomo-dismiss') {
      handleClockOut();
    } else if (id === 'pomo-reflect-save') {
      const ta = $w('pomo-reflect-ta');
      finishClockOut(ta ? ta.value.trim() : '');
    } else if (id === 'pomo-reflect-skip') {
      finishClockOut('');
    }
  });

  // ── initialise ────────────────────────────────────────────────────────────
  const init = () => {
    const project = body.dataset.project;
    if (!project) return;

    const sess = store.get();
    if (!sess) return;

    if (sess.project === project) {
      const doing = findDoingTasks();
      const stillDoing = doing.some(t => t.id === sess.id);
      if (stillDoing) {
        // Resume existing session
        showW(); render(); startTick();
      } else {
        // Task moved out of doing — log elapsed time silently and clear
        const mins = Math.floor((Date.now() - sess.clockedIn) / 60000);
        if (mins > 0) logWork(sess.project, sess.id, mins).catch(() => {});
        store.clear();
      }
    }
    // Session belongs to a different project — leave it alone
  };

  init();
})();
