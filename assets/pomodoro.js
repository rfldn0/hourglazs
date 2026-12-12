// hourglazs — Pomodoro timer and clock-in system (local server only).
//
// Flow:
//  1. Any task with status "doing" on the current project page starts a session.
//  2. A floating widget shows task name + elapsed clock-in time.
//  3. "▶ Pomodoro" starts a 25-minute countdown; on completion the session is
//     logged via POST /api/log-work and the page reloads.
//  4. "Clock out" logs elapsed clock-in time (or partial pomodoro) and clears.
//  5. Session state lives in localStorage so it survives page reloads and
//     navigation between project views.
(() => {
  'use strict';

  const body = document.body;
  if (!body.hasAttribute('data-editable')) return;

  const POMO_MINS   = 25;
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
      body:    JSON.stringify({
        project,
        task:     taskId,
        minutes,
        category: 'development',
        text:     `Pomodoro: ${minutes}m`,
      }),
    })
    .then(r => r.ok ? r.json() : r.json().then(d => Promise.reject(new Error(d.error || r.statusText))))
    .then(d => { if (d && d.error) throw new Error(d.error); });

  // ── toast (re-use the app's existing element) ─────────────────────────────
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

    const widget = makeEl('div', { id: 'pomo-widget', role: 'complementary', 'aria-label': 'Pomodoro clock' });

    const header = makeEl('div', { class: 'pomo-row pomo-header' });
    header.appendChild(makeEl('span', { class: 'pomo-task', id: 'pomo-task' }, '—'));
    header.appendChild(makeEl('button', { class: 'pomo-x', id: 'pomo-dismiss', title: 'Clock out and close', 'aria-label': 'Clock out' }, '✕'));

    const center = makeEl('div', { class: 'pomo-row pomo-center' });
    center.appendChild(makeEl('span', { class: 'pomo-time', id: 'pomo-time' }, '00:00'));
    center.appendChild(makeEl('span', { class: 'pomo-label', id: 'pomo-label' }, 'clocked in'));

    const btns = makeEl('div', { class: 'pomo-row pomo-btns' });
    btns.appendChild(makeEl('button', { class: 'pomo-btn pomo-primary', id: 'pomo-prim' }, '▶ Pomodoro'));
    btns.appendChild(makeEl('button', { class: 'pomo-btn', id: 'pomo-out' }, 'Clock out'));

    widget.appendChild(header);
    widget.appendChild(center);
    widget.appendChild(btns);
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

    const taskEl  = $w('pomo-task');
    const timeEl  = $w('pomo-time');
    const labelEl = $w('pomo-label');
    const primBtn = $w('pomo-prim');

    if (taskEl)  taskEl.textContent = sess.title;

    const now = Date.now();
    if (sess.pomEnd) {
      const rem = Math.round((sess.pomEnd - now) / 1000);
      if (rem > 0) {
        if (timeEl)  timeEl.textContent = fmtSecs(rem);
        if (labelEl) { labelEl.textContent = 'pomodoro'; labelEl.className = 'pomo-label pomo-running'; }
        if (primBtn) { primBtn.textContent = '■ Stop'; primBtn.className = 'pomo-btn pomo-danger'; }
      } else {
        // Pomodoro just finished
        if (timeEl)  timeEl.textContent = '00:00';
        if (labelEl) { labelEl.textContent = '✓ done!'; labelEl.className = 'pomo-label pomo-done'; }
        if (primBtn) { primBtn.textContent = '▶ Another'; primBtn.className = 'pomo-btn pomo-primary'; }
        if (!sess.pomLogged) completePomodoro(sess);
      }
    } else {
      const elapsed = Math.round((now - sess.clockedIn) / 1000);
      if (timeEl)  timeEl.textContent = fmtSecs(elapsed);
      if (labelEl) { labelEl.textContent = 'clocked in'; labelEl.className = 'pomo-label'; }
      if (primBtn) { primBtn.textContent = '▶ Pomodoro'; primBtn.className = 'pomo-btn pomo-primary'; }
    }
  };

  const startTick = () => { stopTick(); _tick = setInterval(render, 1000); };
  const stopTick  = () => { clearInterval(_tick); _tick = null; };

  // ── pomodoro complete ─────────────────────────────────────────────────────
  const completePomodoro = sess => {
    store.set({ ...sess, pomLogged: true });
    logWork(sess.project, sess.id, POMO_MINS)
      .then(() => {
        toast('✓ ' + POMO_MINS + 'm logged — ' + sess.title);
        setTimeout(() => location.reload(), 1400);
      })
      .catch(e => toast('Log failed: ' + e.message));
  };

  // ── actions ───────────────────────────────────────────────────────────────
  const handlePrimary = () => {
    const sess = store.get();
    if (!sess) return;

    if (sess.pomEnd) {
      // Cancel running pomodoro — log partial time
      const elapsed  = POMO_MINS * 60 * 1000 - Math.max(0, sess.pomEnd - Date.now());
      const mins     = Math.max(1, Math.round(elapsed / 60000));
      const wasLogged = sess.pomLogged;
      store.set({ ...sess, pomEnd: null, pomLogged: false });
      if (!wasLogged && mins > 0) {
        logWork(sess.project, sess.id, mins)
          .then(() => toast('Logged ' + mins + 'm (stopped early)'))
          .catch(e => toast('Log failed: ' + e.message));
      }
    } else {
      // Start new pomodoro
      store.set({ ...sess, pomEnd: Date.now() + POMO_MINS * 60 * 1000, pomLogged: false });
    }
    render();
  };

  const handleClockOut = () => {
    const sess = store.get();
    if (!sess) { hideW(); return; }

    const now       = Date.now();
    let minsToLog   = 0;

    if (sess.pomEnd && !sess.pomLogged) {
      // Active or just-finished pomodoro
      const done  = sess.pomEnd <= now;
      const used  = done
        ? POMO_MINS * 60 * 1000
        : POMO_MINS * 60 * 1000 - (sess.pomEnd - now);
      minsToLog = Math.max(1, Math.round(used / 60000));
    } else if (!sess.pomEnd) {
      // Pure clock-in with no pomodoro
      minsToLog = Math.floor((now - sess.clockedIn) / 60000);
    }
    // If pomLogged=true (pomodoro already logged), clock-out logs any extra clock-in time.

    store.clear();
    stopTick();
    hideW();

    if (minsToLog > 0) {
      logWork(sess.project, sess.id, minsToLog)
        .then(() => {
          toast('Clocked out · ' + minsToLog + 'm logged');
          setTimeout(() => location.reload(), 1400);
        })
        .catch(e => toast('Clock-out error: ' + e.message));
    } else {
      toast('Clocked out');
    }
  };

  // ── button delegation ─────────────────────────────────────────────────────
  document.addEventListener('click', e => {
    const id = e.target.id;
    if (id === 'pomo-prim' || id === 'pomo-dismiss' || id === 'pomo-out') {
      e.stopPropagation();
      if (id === 'pomo-prim') handlePrimary();
      else                     handleClockOut();
    }
  });

  // ── initialise ────────────────────────────────────────────────────────────
  const init = () => {
    const project = body.dataset.project;
    if (!project) return; // Home / Timeline — not a project page

    const doing = findDoingTasks();
    const sess  = store.get();

    if (sess) {
      if (sess.project === project) {
        const stillDoing = doing.some(t => t.id === sess.id);

        if (stillDoing) {
          // Session task is still in doing — restore and show
          if (sess.pomEnd && sess.pomEnd < Date.now() && !sess.pomLogged) {
            completePomodoro(sess); // catch up on a pomodoro that finished while away
          }
          showW(); render(); startTick();
          return;
        }

        // Task moved out of doing — save elapsed time and clear
        const mins = Math.floor((Date.now() - sess.clockedIn) / 60000);
        if (mins > 0 && !sess.pomLogged) {
          logWork(sess.project, sess.id, mins).catch(() => {});
        }
        store.clear();
        // Fall through to start a new session for any remaining doing tasks

      } else {
        // Active session belongs to a different project — leave it alone
        return;
      }
    }

    // No active session — auto-start for the first doing task found
    if (doing.length > 0) {
      const t = doing[0];
      store.set({
        project:   t.project,
        id:        t.id,
        title:     t.title,
        clockedIn: Date.now(),
        pomEnd:    null,
        pomLogged: false,
      });
      showW(); render(); startTick();
    }
  };

  init();
})();
