/* ============================================================
   LectureCast — report.js
   "Report a problem". Sends the report to /api/reports (the server fills in who you are)
   and lists your own earlier reports with their status and any reply.
   Everything that came from a person is escaped before it is shown.
   ============================================================ */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  var CATEGORIES = [
    ['join',       "Can't join a class"],
    ['audio',      'Audio problem'],
    ['attendance', 'Attendance'],
    ['login',      'Login or account'],
    ['academic',   'Change my university / faculty / department'],
    ['bug',        'Something is broken'],
    ['idea',       'Suggestion'],
    ['other',      'Other']
  ];
  var STATUS = {
    'new':         { label: 'Received',     cls: 'badge-warning' },
    'in_progress': { label: 'Being looked at', cls: 'badge-primary' },
    'resolved':    { label: 'Resolved',     cls: 'badge-success' }
  };

  // For tests (Node); harmless in the browser
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { esc: esc, fmtDate: fmtDate, CATEGORIES: CATEGORIES, STATUS: STATUS };
  }
  if (typeof document === 'undefined') return;

  var category = 'join';

  function toast(msg, type) {
    if (window.Toast && window.Toast.show) window.Toast.show(msg, type || 'info', type === 'error' ? 4500 : 3000);
    else alert(msg);
  }

  // What we attach automatically: the class they were in and the last connection error
  function readJson(key) {
    try { return JSON.parse(sessionStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }
  function context() {
    var room = readJson('lc_active_room') || {};
    var last = readJson('lc_last_error') || {};
    var recent = last.at && (Date.now() - last.at) < 30 * 60 * 1000;     // only an error from the last 30 minutes
    return {
      roomId:    room.id || (recent ? last.roomId : '') || '',
      roomLabel: room.courseCode || '',
      lastError: recent ? (last.message || '') : ''
    };
  }
  function clientInfo() {
    return {
      viewport:  window.innerWidth + 'x' + window.innerHeight,
      language:  navigator.language || '',
      online:    navigator.onLine ? 'online' : 'offline',
      installed: (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ? 'installed app' : 'browser',
      page:      document.referrer ? document.referrer.split('/').pop().split('?')[0] : ''
    };
  }

  async function api(path, opts) {
    opts = opts || {};
    var auth = window.LectureCastFirebase.auth;
    if (!auth.currentUser) throw new Error('Please sign in again.');
    var token = await auth.currentUser.getIdToken();
    var res = await fetch('/api/reports' + path, {
      method: opts.method || 'GET',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    var json = {};
    try { json = await res.json(); } catch (e) {}
    if (!res.ok || json.success === false) {
      var err = new Error(json.message || json.error || ('Something went wrong (' + res.status + ')'));
      err.status = res.status;
      throw err;
    }
    return json.data;
  }

  function renderCats() {
    $('rpCats').innerHTML = CATEGORIES.map(function (c) {
      return '<button type="button" class="rp-cat' + (c[0] === category ? ' on' : '') + '" data-cat="' + esc(c[0]) + '">' + esc(c[1]) + '</button>';
    }).join('');
  }

  function renderAttach() {
    var c = context(), bits = [];
    if (c.roomLabel) bits.push('your class (' + c.roomLabel + ')');
    if (c.lastError) bits.push('the last error you saw');
    bits.push('your phone and browser details');
    $('rpAttach').textContent = 'We will attach ' + bits.join(', ') + ' to help us find the problem.';
  }

  async function loadList() {
    var list = $('rpList');
    try {
      var d = await api('/mine');
      if (!d.reports.length) { list.innerHTML = '<div class="rp-empty">You have not sent any reports yet.</div>'; return; }
      list.innerHTML = d.reports.map(function (r) {
        var st = STATUS[r.status] || STATUS['new'];
        return '<div class="rp-item"><div class="top"><b>' + esc(r.category) + '</b>' +
          '<span class="badge ' + st.cls + '">' + esc(st.label) + '</span></div>' +
          '<div class="msg">' + esc(r.message) + '</div>' +
          (r.reply ? '<div class="rp-reply"><b>Reply from LectureCast support</b>' + esc(r.reply) + '</div>' : '') +
          '<div class="meta">' + esc(fmtDate(r.createdAt)) + (r.roomLabel ? ' · ' + esc(r.roomLabel) : '') + '</div></div>';
      }).join('');
    } catch (e) { list.innerHTML = '<div class="rp-empty">Could not load your reports.</div>'; }
  }

  async function send() {
    var btn = $('rpSend');
    var message = $('rpMessage').value.trim();
    if (message.length < 10) { toast('Please describe the problem in a few words.', 'error'); return; }
    var c = context();
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      await api('', { method: 'POST', body: {
        category: category, message: message,
        roomId: c.roomId, lastError: c.lastError, clientInfo: clientInfo()
      } });
      $('rpMessage').value = ''; $('rpCount').textContent = '0';
      try { sessionStorage.removeItem('lc_last_error'); } catch (e) {}
      renderAttach();
      toast('Thank you. Your report was sent.', 'success');
      loadList();
    } catch (e) {
      console.error('[Report] submit failed:', e);
      toast(userFriendlyError(e, 'We could not send your report right now. Please try again.'), 'error');
    }
    btn.disabled = false; btn.textContent = 'Send report';
  }

  document.addEventListener('DOMContentLoaded', function () {
    renderCats(); renderAttach();
    $('rpCats').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-cat]');
      if (b) { category = b.getAttribute('data-cat'); renderCats(); }
    });
    $('rpMessage').addEventListener('input', function () { $('rpCount').textContent = this.value.length; });
    $('rpSend').addEventListener('click', send);

    var fb = window.LectureCastFirebase;
    if (!window._lcFirebaseConfigured || !fb) { $('rpList').innerHTML = '<div class="rp-empty">Reports need an internet connection.</div>'; return; }
    var off = fb.auth.onAuthStateChanged(function (user) {
      if (typeof off === 'function') off();
      if (!user) { window.location.href = 'login.html'; return; }
      loadList();
    });
  });
})();
