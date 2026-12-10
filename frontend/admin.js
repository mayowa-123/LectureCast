/* ============================================================
   LectureCast — admin.js
   The admin page. All data comes from /api/admin/* (the server checks that the signed-in
   person is an admin on EVERY request); this file only displays it.
   Every piece of text that came from a user is passed through esc() before it is shown.
   ============================================================ */
(function () {
  'use strict';

  // ── tiny helpers ─────────────────────────────────────────
  function $(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' +
           d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  function ago(iso) {
    if (!iso) return '—';
    var secs = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (isNaN(secs)) return '—';
    if (secs < 60) return 'just now';
    if (secs < 3600) return Math.floor(secs / 60) + ' min ago';
    if (secs < 86400) return Math.floor(secs / 3600) + ' h ago';
    return Math.floor(secs / 86400) + ' d ago';
  }

  function badge(text, kind) {
    return '<span class="badge b-' + esc(kind || 'other') + '">' + esc(text) + '</span>';
  }

  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms); };
  }

  // Which buttons a lecturer card shows, by status
  function lecturerActions(status) {
    if (status === 'approved') return [{ a: 'revoke', l: 'Revoke access', c: 'bad' }];
    if (status === 'rejected') return [{ a: 'approve', l: 'Approve', c: 'ok' }];
    if (status === 'revoked')  return [{ a: 'approve', l: 'Re-approve', c: 'ok' }];
    return [{ a: 'approve', l: 'Approve', c: 'ok' }, { a: 'reject', l: 'Reject', c: 'bad' }];   // pending / unreviewed
  }

  // A short, readable summary of a phone/browser from its User-Agent text
  function uaShort(ua) {
    ua = String(ua || '');
    var os = (ua.match(/Android [\d.]+/) || ua.match(/iPhone OS [\d_]+/) || ua.match(/Windows NT [\d.]+/) || ua.match(/Mac OS X [\d_]+/) || [''])[0].replace(/_/g, '.');
    var br = /SamsungBrowser\/[\d.]+/.test(ua) ? 'Samsung Browser' : /OPR\/|Opera/.test(ua) ? 'Opera' :
             /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' :
             /Safari\//.test(ua) ? 'Safari' : '';
    return [os, br].filter(Boolean).join(' · ');
  }

  var ACTION_TEXT = {
    report_update: 'updated a report', user_academic_change: 'changed university / faculty / department',
    lecturer_approved: 'approved lecturer', lecturer_rejected: 'rejected lecturer', lecturer_revoked: 'revoked lecturer',
    lecturers_approve_existing: 'approved existing lecturers', user_suspend: 'suspended user',
    user_reactivate: 'reactivated user', user_signout: 'signed user out everywhere',
    user_role_change: 'changed role', user_delete: 'deleted user', room_force_end: 'force-ended class'
  };

  // For tests (Node); harmless in the browser
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { esc: esc, fmtDate: fmtDate, ago: ago, badge: badge, lecturerActions: lecturerActions, ACTION_TEXT: ACTION_TEXT, uaShort: uaShort };
  }
  if (typeof document === 'undefined') return;

  // ── state ────────────────────────────────────────────────
  var state = { me: null, tab: 'overview', lecStatus: 'pending', userRole: '', userSuspended: false, repStatus: 'new', reports: {} };
  var toastTimer = null, liveTimer = null;

  function toast(msg, isErr) {
    var el = $('toast');
    el.textContent = msg;
    el.className = isErr ? 'err' : '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'hidden'; }, 3200);
  }

  // ── server calls ─────────────────────────────────────────
  async function api(path, opts) {
    opts = opts || {};
    var auth = window.LectureCastFirebase.auth;
    if (!auth.currentUser) throw new Error('Please sign in again.');
    var token = await auth.currentUser.getIdToken();
    var res = await fetch('/api/admin' + path, {
      method: opts.method || 'GET',
      headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    var json = {};
    try { json = await res.json(); } catch (e) {}
    if (!res.ok || json.success === false) {
      var err = new Error(json.message || ('Request failed (' + res.status + ')'));
      err.status = res.status;
      throw err;
    }
    return json.data;
  }

  function fail(e) { toast((e && e.message) || 'Something went wrong', true); }

  // ── sheets (pop-up panels) ───────────────────────────────
  function closeSheet() { $('sheetHost').innerHTML = ''; }

  function openSheet(html) {
    var host = $('sheetHost');
    host.innerHTML = '<div class="sheet-bg" id="sheetBg"><div class="sheet" id="sheetBody">' + html + '</div></div>';
    $('sheetBg').addEventListener('click', function (ev) { if (ev.target.id === 'sheetBg') closeSheet(); });
    return $('sheetBody');
  }

  /** Ask for confirmation, optionally with a typed value. Resolves { value } or null if cancelled. */
  function ask(o) {
    return new Promise(function (resolve) {
      var body = openSheet(
        '<h3>' + esc(o.title) + '</h3>' +
        (o.text ? '<p class="muted" style="margin:0 0 10px">' + esc(o.text) + '</p>' : '') +
        (o.input ? '<input type="text" id="askInput" maxlength="200" placeholder="' + esc(o.input) + '" autocomplete="off" />' : '') +
        '<div class="row" style="margin-top:6px"><button class="ghost" id="askNo">Cancel</button>' +
        '<button class="' + (o.danger ? 'bad' : 'primary') + '" id="askYes">' + esc(o.confirm || 'Confirm') + '</button></div>');
      var input = body.querySelector('#askInput');
      if (input) input.focus();
      body.querySelector('#askNo').onclick = function () { closeSheet(); resolve(null); };
      body.querySelector('#askYes').onclick = function () {
        var v = input ? input.value.trim() : '';
        if (o.mustType && v !== o.mustType) { toast('Type ' + o.mustType + ' to confirm', true); return; }
        closeSheet(); resolve({ value: v });
      };
    });
  }

  // ── start-up: who is this? ───────────────────────────────
  function gateCard(html) {
    $('app').classList.add('hidden'); $('tabs').classList.add('hidden');
    var g = $('gate'); g.classList.remove('hidden');
    g.innerHTML = '<div class="card">' + html + '</div>';
  }

  function boot() {
    var fb = window.LectureCastFirebase;
    if (!window._lcFirebaseConfigured || !fb) { gateCard('<h2>Firebase is not set up</h2><p class="muted">Check firebase-config.js.</p>'); return; }

    fb.auth.onAuthStateChanged(async function (user) {
      if (!user) {
        gateCard('<h2>Sign in first</h2><p class="muted">Sign in to LectureCast with your admin account, then come back to this page.</p>' +
                 '<a href="login.html"><button class="primary" style="width:100%">Go to sign in</button></a>');
        return;
      }
      $('who').textContent = user.email || '';
      try {
        state.me = await api('/me');
      } catch (e) {
        gateCard('<h2>Could not check your access</h2><p class="muted">' + esc(e.message) + '</p><button class="primary" onclick="location.reload()">Try again</button>');
        return;
      }
      if (!state.me.configured) {
        gateCard('<h2>One-time setup</h2><p class="muted">No admin has been set yet. Your user ID is:</p>' +
          '<code class="uid">' + esc(state.me.uid) + '</code>' +
          '<ol class="muted small" style="text-align:left;padding-left:18px">' +
          '<li>Open Vercel → your project → Settings → Environment Variables.</li>' +
          '<li>Add <b>ADMIN_UIDS</b> with the ID above as its value (more admins: separate IDs with commas).</li>' +
          '<li>Redeploy, then reload this page.</li></ol>');
        return;
      }
      if (!state.me.isAdmin) {
        gateCard('<h2>Admins only</h2><p class="muted">This account is not an admin.</p><a href="index.html"><button class="primary" style="width:100%">Back to LectureCast</button></a>');
        return;
      }
      $('gate').classList.add('hidden');
      $('app').classList.remove('hidden'); $('tabs').classList.remove('hidden');
      showTab('overview');
    });
  }

  // ── tabs ─────────────────────────────────────────────────
  function showTab(name) {
    state.tab = name;
    ['overview', 'lecturers', 'users', 'classes', 'reports', 'activity'].forEach(function (t) {
      $('tab-' + t).classList.toggle('hidden', t !== name);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#tabs button'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-tab') === name);
    });
    window.scrollTo(0, 0);
    reload();
  }

  function reload() {
    if (state.tab === 'overview') loadOverview();
    else if (state.tab === 'lecturers') loadLecturers();
    else if (state.tab === 'users') loadUsers();
    else if (state.tab === 'classes') loadClasses();
    else if (state.tab === 'reports') loadReports();
    else if (state.tab === 'activity') loadAudit();
  }

  function setOpenReports(n) {
    var c = $('repCount');
    c.textContent = n;
    c.classList.toggle('hidden', !n);
  }

  function setPending(n) {
    var c = $('pendCount');
    c.textContent = n;
    c.classList.toggle('hidden', !n);
  }

  // ── overview ─────────────────────────────────────────────
  async function loadOverview() {
    var grid = $('statGrid');
    if (!grid.innerHTML) grid.innerHTML = '<div class="muted">Loading…</div>';
    try {
      var s = await api('/stats');
      var cells = [
        ['Users', s.users], ['New (7 days)', s.newUsers7d],
        ['Students', s.students], ['Lecturers', s.lecturers],
        ['Waiting approval', s.pendingLecturers, s.pendingLecturers > 0], ['Live now', s.liveNow],
        ['Classes', s.rooms], ['Attendance records', s.attendanceRecords],
        ['Open reports', s.openReports, s.openReports > 0], ['Suspended', s.suspended]
      ];
      grid.innerHTML = cells.map(function (c) {
        return '<div class="stat' + (c[2] ? ' hot' : '') + '"><b>' + esc(c[1]) + '</b><span class="muted small">' + esc(c[0]) + '</span></div>';
      }).join('');
      setPending(s.pendingLecturers);
      setOpenReports(s.openReports);
      var banner = $('pendingBanner');
      banner.classList.toggle('hidden', !s.pendingLecturers);
      $('pendingBannerText').textContent = s.pendingLecturers + (s.pendingLecturers === 1 ? ' lecturer is' : ' lecturers are') + ' waiting for approval.';
    } catch (e) { grid.innerHTML = ''; fail(e); }
  }

  async function runHealth() {
    var box = $('healthBox'), btn = $('healthBtn');
    btn.disabled = true; box.textContent = 'Checking…';
    try {
      var h = await api('/health');
      function line(ok, label, extra) {
        return '<div class="kv"><span><span class="dot ' + (ok ? 'ok' : 'bad') + '"></span>' + esc(label) + '</span><span>' + esc(extra || (ok ? 'OK' : 'Problem')) + '</span></div>';
      }
      box.innerHTML =
        line(h.firestore.ok, 'Database (Firestore)', h.firestore.ok ? h.firestore.ms + ' ms' : 'Problem') +
        line(h.realtime.ok, 'Realtime Database', h.realtime.ok ? h.realtime.ms + ' ms' : 'Problem') +
        line(h.livekit.configured && h.livekit.reachable !== false, 'LiveKit audio',
             !h.livekit.configured ? 'Not configured' : (h.livekit.reachable === false ? 'Unreachable' : 'Reachable')) +
        line(h.groq.configured, 'AI (Groq key)', h.groq.configured ? 'Key set' : 'Missing') +
        line(h.settings.adminsConfigured > 0, 'Admins set', String(h.settings.adminsConfigured)) +
        '<div class="kv"><span>Strict geofence</span><span>' + (h.settings.strictGeofence ? 'On' : 'Off') + '</span></div>';
    } catch (e) { box.textContent = 'Check failed.'; fail(e); }
    btn.disabled = false;
  }

  // ── lecturers ────────────────────────────────────────────
  var LEC_FILTERS = [['pending', 'Waiting'], ['unreviewed', 'Existing'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['revoked', 'Revoked'], ['all', 'All']];

  function renderChips(el, list, current, attr) {
    el.innerHTML = list.map(function (f) {
      return '<button class="chip' + (f[0] === current ? ' on' : '') + '" ' + attr + '="' + esc(f[0]) + '">' + esc(f[1]) + '</button>';
    }).join('');
  }

  async function loadLecturers() {
    renderChips($('lecChips'), LEC_FILTERS, state.lecStatus, 'data-lec');
    var list = $('lecList');
    list.innerHTML = '<div class="empty">Loading…</div>';
    try {
      var q = encodeURIComponent($('lecSearch').value.trim());
      var d = await api('/lecturers?status=' + encodeURIComponent(state.lecStatus) + '&q=' + q);
      if (state.lecStatus === 'pending' && !q) setPending(d.total);
      if (!d.lecturers.length) { list.innerHTML = '<div class="empty">Nobody here.</div>'; }
      else list.innerHTML = d.lecturers.map(lecturerCard).join('');
    } catch (e) { list.innerHTML = '<div class="empty">Could not load.</div>'; fail(e); }

    // Older lecturer accounts (from before approvals) need a one-time approval
    try {
      var old = await api('/lecturers?status=unreviewed');
      var banner = $('legacyBanner');
      banner.classList.toggle('hidden', !old.total);
      if (old.total) $('legacyText').textContent = old.total + ' lecturer account' + (old.total === 1 ? '' : 's') +
        ' existed before approvals. Approve them once so they keep working.';
    } catch (e) {}
  }

  function lecturerCard(l) {
    var acts = lecturerActions(l.lecturerStatus).map(function (x) {
      return '<button class="' + esc(x.c) + '" data-act="' + esc(x.a) + '" data-uid="' + esc(l.uid) + '">' + esc(x.l) + '</button>';
    }).join('');
    return '<div class="item">' +
      '<div class="t">' + esc(l.fullName || '(no name)') + ' ' + badge(l.lecturerStatus, l.lecturerStatus) + (l.suspended ? ' ' + badge('suspended', 'suspended') : '') + '</div>' +
      '<div class="muted small">' + esc(l.email) + '</div>' +
      '<div class="small" style="margin-top:6px">' + esc(l.university) + '<br>' + esc(l.faculty) + ' · ' + esc(l.department) + '</div>' +
      '<div class="muted small" style="margin-top:4px">Staff ID: ' + esc(l.staffId || '—') + ' · Joined ' + esc(fmtDate(l.createdAt)) + '</div>' +
      (l.lecturerNote ? '<div class="small" style="margin-top:4px">Note: ' + esc(l.lecturerNote) + '</div>' : '') +
      '<div class="actions">' + acts + '<button class="ghost" data-open="' + esc(l.uid) + '">Details</button></div></div>';
  }

  async function lecturerAction(act, uid) {
    var note = '';
    if (act === 'reject' || act === 'revoke') {
      var r = await ask({
        title: act === 'reject' ? 'Reject this lecturer?' : 'Revoke lecturer access?',
        text: act === 'revoke' ? 'Any class they have live right now will be ended.' : 'They will see that the request was not approved.',
        input: 'Reason (shown to them, optional)', confirm: act === 'reject' ? 'Reject' : 'Revoke', danger: true
      });
      if (!r) return;
      note = r.value;
    }
    try {
      await api('/lecturers/' + encodeURIComponent(uid) + '/' + act, { method: 'POST', body: { note: note } });
      toast(act === 'approve' ? 'Lecturer approved' : (act === 'reject' ? 'Lecturer rejected' : 'Access revoked'));
      loadLecturers();
    } catch (e) { fail(e); }
  }

  async function approveExisting() {
    var r = await ask({ title: 'Approve all existing lecturers?', text: 'Only accounts created before approvals existed are affected. New sign-ups still wait for you.', confirm: 'Approve all' });
    if (!r) return;
    try {
      var d = await api('/lecturers/approve-existing', { method: 'POST', body: {} });
      toast(d.approved + ' lecturers approved');
      loadLecturers();
    } catch (e) { fail(e); }
  }

  // ── users ────────────────────────────────────────────────
  var USER_FILTERS = [['', 'Everyone'], ['student', 'Students'], ['lecturer', 'Lecturers'], ['suspended', 'Suspended']];

  async function loadUsers() {
    var cur = state.userSuspended ? 'suspended' : state.userRole;
    renderChips($('userChips'), USER_FILTERS, cur, 'data-uf');
    var list = $('userList');
    list.innerHTML = '<div class="empty">Loading…</div>';
    try {
      var qs = '?q=' + encodeURIComponent($('userSearch').value.trim()) +
               (state.userRole ? '&role=' + state.userRole : '') + (state.userSuspended ? '&suspended=1' : '');
      var d = await api('/users' + qs);
      if (!d.users.length) { list.innerHTML = '<div class="empty">No users found.</div>'; return; }
      list.innerHTML = d.users.map(function (u) {
        return '<button class="item" data-open="' + esc(u.uid) + '">' +
          '<div class="t">' + esc(u.fullName || '(no name)') + ' ' + badge(u.role, u.role) + (u.roleMissing ? ' ' + badge('no role saved', 'pending') : '') + (u.suspended ? ' ' + badge('suspended', 'suspended') : '') + '</div>' +
          '<div class="muted small">' + esc(u.email) + '</div>' +
          '<div class="small" style="margin-top:4px">' + esc(u.university) + (u.department ? ' · ' + esc(u.department) : '') + '</div></button>';
      }).join('') + (d.total > d.users.length ? '<div class="muted small" style="text-align:center">Showing ' + d.users.length + ' of ' + d.total + '. Search to narrow down.</div>' : '');
    } catch (e) { list.innerHTML = '<div class="empty">Could not load.</div>'; fail(e); }
  }

  async function openUser(uid) {
    var body = openSheet('<p class="muted">Loading…</p>');
    try {
      var u = await api('/users/' + encodeURIComponent(uid));
      var self = u.uid === state.me.uid;
      var a = u.auth;
      body.innerHTML =
        '<h3>' + esc(u.fullName || '(no name)') + '</h3>' +
        '<div style="margin-bottom:8px">' + badge(u.role, u.role) + (u.roleMissing ? ' ' + badge('no role saved', 'pending') : '') + (u.lecturerStatus ? ' ' + badge(u.lecturerStatus, u.lecturerStatus) : '') + (u.suspended ? ' ' + badge('suspended', 'suspended') : '') + '</div>' +
        kv('Email', u.email) + kv('University', u.university) + kv('Faculty', u.faculty) + kv('Department', u.department) +
        kv(u.role === 'lecturer' ? 'Staff ID' : 'Matric no.', u.role === 'lecturer' ? u.staffId : u.studentId) +
        kv('Joined', fmtDate(u.createdAt)) + kv('Last sign-in', a ? (a.lastSignIn ? fmtDate(a.lastSignIn) : 'Never') : '—') +
        kv('Attendance records', u.attendanceRecords) + (u.role === 'lecturer' ? kv('Classes created', u.classesCreated) : '') +
        kv('User ID', u.uid) +
        (self ? '<p class="muted small">This is your own account, so it is protected from these actions.</p>' :
          '<div class="actions" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">' +
          (u.suspended ? '<button class="ok" data-uact="reactivate">Reactivate</button>' : '<button class="bad" data-uact="suspend">Suspend</button>') +
          '<button data-uact="signout">Sign out everywhere</button>' +
          (u.roleMissing ? '<button class="primary" data-uact="fixrole">Save role: student</button>' : '') +
          '<button data-uact="academic">Change university / faculty / dept</button>' +
          '<button data-uact="role">Make ' + (u.role === 'lecturer' ? 'student' : 'lecturer') + '</button>' +
          '<button class="bad" data-uact="delete">Delete</button></div>') +
        '<button class="ghost" style="width:100%;margin-top:12px" id="sheetClose">Close</button>';
      body.querySelector('#sheetClose').onclick = closeSheet;
      body.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-uact]');
        if (b) userAction(b.getAttribute('data-uact'), u);
      });
    } catch (e) { closeSheet(); fail(e); }
  }

  function kv(k, v) { return '<div class="kv"><span>' + esc(k) + '</span><span>' + esc(v == null || v === '' ? '—' : v) + '</span></div>'; }

  async function userAction(act, u) {
    var path = '/users/' + encodeURIComponent(u.uid) + '/';
    try {
      if (act === 'suspend') {
        var r = await ask({ title: 'Suspend ' + (u.fullName || 'this user') + '?', text: 'They are signed out and cannot sign in. Live classes they own are ended.', input: 'Reason (optional)', confirm: 'Suspend', danger: true });
        if (!r) return;
        await api(path + 'suspend', { method: 'POST', body: { reason: r.value } }); toast('User suspended');
      } else if (act === 'reactivate') {
        await api(path + 'reactivate', { method: 'POST', body: {} }); toast('User reactivated');
      } else if (act === 'signout') {
        var s = await ask({ title: 'Sign out everywhere?', text: 'They will have to sign in again on every device.', confirm: 'Sign out' });
        if (!s) return;
        await api(path + 'signout', { method: 'POST', body: {} }); toast('Signed out everywhere');
      } else if (act === 'academic') {
        openAcademicSheet(u);
        return;
      } else if (act === 'fixrole') {
        await api(path + 'role', { method: 'POST', body: { role: 'student' } }); toast('Role saved as student');
      } else if (act === 'role') {
        var to = u.role === 'lecturer' ? 'student' : 'lecturer';
        var c = await ask({ title: 'Make this user a ' + to + '?', text: to === 'lecturer' ? 'They are approved as a lecturer straight away.' : 'They lose lecturer access and any live class is ended.', confirm: 'Make ' + to, danger: to === 'student' });
        if (!c) return;
        await api(path + 'role', { method: 'POST', body: { role: to } }); toast('Role changed');
      } else if (act === 'delete') {
        var d = await ask({ title: 'Delete this account?', text: 'This removes the sign-in and profile permanently. It cannot be undone.', input: 'Type DELETE to confirm', mustType: 'DELETE', confirm: 'Delete forever', danger: true });
        if (!d) return;
        await api(path + 'delete', { method: 'POST', body: { confirm: u.uid } }); toast('User deleted');
      }
      closeSheet(); loadUsers();
    } catch (e) { fail(e); }
  }

  // ── change university / faculty / department ─────────────
  var OTHER = '__other__';

  function academicData() { return window.NIGERIA_UNIVERSITIES || null; }

  function facultiesOf(uni) {
    var d = academicData(), names = [];
    if (d && d[uni]) names = Object.keys(d[uni].faculties || {});
    if (names.indexOf('Faculty of Computing') === -1) names.push('Faculty of Computing');
    return names.sort();
  }

  function departmentsOf(uni, fac) {
    var d = academicData(), list = null;
    if (d && d[uni] && d[uni].faculties) list = d[uni].faculties[fac] || null;
    if (!list && fac === 'Faculty of Computing' && window.COMMON_FACULTIES) list = window.COMMON_FACULTIES['Faculty of Computing'] || null;
    return list ? list.slice().sort() : null;
  }

  /** Fill a <select> with options (plus the current value if it is not in the list, plus "Other"). */
  function fillSelect(sel, list, current) {
    var opts = list.slice();
    if (current && opts.indexOf(current) === -1) opts.unshift(current);
    sel.innerHTML = opts.map(function (o) { return '<option value="' + esc(o) + '">' + esc(o) + '</option>'; }).join('') +
      '<option value="' + OTHER + '">Other (type it)</option>';
    sel.value = current && opts.indexOf(current) !== -1 ? current : (opts[0] || OTHER);
  }

  function openAcademicSheet(u) {
    var body = openSheet(
      '<h3>Change details</h3>' +
      '<p class="muted small" style="margin:0 0 10px">' + esc(u.fullName || 'This user') + ' is now: ' +
        esc([u.university || '—', u.faculty || '—', u.department || '—'].join(' · ')) + '</p>' +
      '<label class="small muted">University</label><select id="acUni"></select>' +
      '<input type="text" id="acUniT" class="hidden" maxlength="120" placeholder="Type the university" />' +
      '<label class="small muted">Faculty</label><select id="acFac"></select>' +
      '<input type="text" id="acFacT" class="hidden" maxlength="120" placeholder="Type the faculty" />' +
      '<label class="small muted">Department</label><select id="acDep"></select>' +
      '<input type="text" id="acDepT" class="hidden" maxlength="120" placeholder="Type the department" />' +
      '<div class="row" style="margin-top:6px"><button class="ghost" id="acCancel">Cancel</button><button class="primary" id="acSave">Save</button></div>');

    var uni = body.querySelector('#acUni'), fac = body.querySelector('#acFac'), dep = body.querySelector('#acDep');
    var uniT = body.querySelector('#acUniT'), facT = body.querySelector('#acFacT'), depT = body.querySelector('#acDepT');

    function show(input, on) { input.classList.toggle('hidden', !on); }
    function value(sel, input) { return sel.value === OTHER ? input.value.trim() : sel.value; }

    function refreshDepartments(keep) {
      var list = departmentsOf(uni.value === OTHER ? '' : uni.value, fac.value === OTHER ? '' : fac.value);
      fillSelect(dep, list || [], keep || '');
      if (!list) dep.value = OTHER;
      show(depT, dep.value === OTHER);
    }
    function refreshFaculties(keep) {
      fillSelect(fac, uni.value === OTHER ? ['Faculty of Computing'] : facultiesOf(uni.value), keep || '');
      show(facT, fac.value === OTHER);
    }

    var names = academicData() ? Object.keys(academicData()).sort() : [];
    fillSelect(uni, names, u.university || '');
    show(uniT, uni.value === OTHER);
    refreshFaculties(u.faculty || '');
    refreshDepartments(u.department || '');

    uni.addEventListener('change', function () { show(uniT, uni.value === OTHER); refreshFaculties(''); refreshDepartments(''); });
    fac.addEventListener('change', function () { show(facT, fac.value === OTHER); refreshDepartments(''); });
    dep.addEventListener('change', function () { show(depT, dep.value === OTHER); });

    body.querySelector('#acCancel').onclick = closeSheet;
    body.querySelector('#acSave').onclick = async function () {
      var payload = { university: value(uni, uniT), faculty: value(fac, facT), department: value(dep, depT) };
      if (!payload.university || !payload.faculty || !payload.department) { toast('Fill in all three', true); return; }
      try {
        await api('/users/' + encodeURIComponent(u.uid) + '/academic', { method: 'POST', body: payload });
        closeSheet(); toast('Details updated'); loadUsers();
      } catch (e) { fail(e); }
    };
  }

  // ── classes ──────────────────────────────────────────────
  async function loadClasses() {
    loadLive();
    loadRooms();
    clearInterval(liveTimer);
    liveTimer = setInterval(function () { if (state.tab === 'classes' && !document.hidden) loadLive(); }, 20000);
  }

  async function loadLive() {
    var list = $('liveList');
    try {
      var d = await api('/rooms/live');
      if (!d.rooms.length) { list.innerHTML = '<div class="empty">No class is live right now.</div>'; return; }
      list.innerHTML = d.rooms.map(function (r) {
        return '<div class="item"><div class="t">' + esc(r.courseCode) + ' ' + badge('live', 'live') + '</div>' +
          '<div class="small">' + esc(r.courseTitle) + '</div>' +
          '<div class="muted small">' + esc(r.lecturerName || 'Lecturer') + ' · ' + esc(r.university) + '</div>' +
          '<div class="muted small" style="margin-top:4px">Started ' + esc(ago(r.startedAt)) + ' · ' + (r.studentsOnline == null ? '?' : esc(r.studentsOnline)) + ' connected</div>' +
          '<div class="actions"><button class="bad" data-end="' + esc(r.id) + '" data-name="' + esc(r.courseCode) + '">End class</button></div></div>';
      }).join('');
    } catch (e) { list.innerHTML = '<div class="empty">Could not load.</div>'; }
  }

  async function loadRooms() {
    var list = $('roomList');
    try {
      var d = await api('/rooms?q=' + encodeURIComponent($('roomSearch').value.trim()));
      if (!d.rooms.length) { list.innerHTML = '<div class="empty">No classes found.</div>'; return; }
      list.innerHTML = d.rooms.map(function (r) {
        return '<div class="item"><div class="t">' + esc(r.courseCode) + ' ' + badge(r.status || 'other', r.status === 'live' ? 'live' : (r.status === 'ended' ? 'ended' : 'other')) + '</div>' +
          '<div class="small">' + esc(r.courseTitle) + '</div>' +
          '<div class="muted small">' + esc(r.lecturerName || '—') + ' · ' + esc(r.university) + ' · ' + esc(fmtDate(r.createdAt)) + '</div></div>';
      }).join('') + (d.total > d.rooms.length ? '<div class="muted small" style="text-align:center">Showing ' + d.rooms.length + ' of ' + d.total + '. Search to narrow down.</div>' : '');
    } catch (e) { list.innerHTML = '<div class="empty">Could not load.</div>'; }
  }

  async function endClass(id, name) {
    var r = await ask({ title: 'End ' + (name || 'this class') + ' now?', text: 'Everyone is disconnected and the class is saved as ended.', confirm: 'End class', danger: true });
    if (!r) return;
    try { await api('/rooms/' + encodeURIComponent(id) + '/end', { method: 'POST', body: {} }); toast('Class ended'); loadLive(); loadRooms(); }
    catch (e) { fail(e); }
  }

  // ── reports ──────────────────────────────────────────────
  var REPORT_STATUS_TEXT = { 'new': 'New', 'in_progress': 'In progress', 'resolved': 'Resolved' };
  var REPORT_BADGE = { 'new': 'pending', 'in_progress': 'other', 'resolved': 'approved' };

  async function loadReports() {
    var list = $('repList');
    list.innerHTML = '<div class="empty">Loading…</div>';
    try {
      var q = encodeURIComponent($('repSearch').value.trim());
      var d = await api('/reports?status=' + encodeURIComponent(state.repStatus) + '&q=' + q);
      var c = d.counts || {};
      renderChips($('repChips'), [
        ['new', 'New (' + (c['new'] || 0) + ')'], ['in_progress', 'In progress (' + (c.in_progress || 0) + ')'],
        ['resolved', 'Resolved (' + (c.resolved || 0) + ')'], ['all', 'All']
      ], state.repStatus, 'data-rs');
      setOpenReports(c['new'] || 0);
      state.reports = {};
      d.reports.forEach(function (r) { state.reports[r.id] = r; });
      list.innerHTML = d.reports.length ? d.reports.map(reportCard).join('') : '<div class="empty">No reports here.</div>';
    } catch (e) { list.innerHTML = '<div class="empty">Could not load.</div>'; fail(e); }
  }

  function reportCard(r) {
    var ci = r.clientInfo || {}, device = [];
    if (ci.viewport) device.push(ci.viewport);
    if (ci.installed) device.push(ci.installed);
    if (ci.online) device.push(ci.online);
    var ua = uaShort(r.userAgent);
    if (ua) device.push(ua);
    return '<div class="item">' +
      '<div class="t">' + esc(r.categoryLabel) + ' ' + badge(REPORT_STATUS_TEXT[r.status] || r.status, REPORT_BADGE[r.status] || 'other') + '</div>' +
      '<div class="small" style="margin:6px 0;white-space:pre-wrap;word-break:break-word">' + esc(r.message) + '</div>' +
      '<div class="muted small">' + esc(r.userName || '(no name)') + ' · ' + esc(r.role) + ' · ' + esc(r.email) + '</div>' +
      (r.university ? '<div class="muted small">' + esc(r.university) + '</div>' : '') +
      (r.roomLabel ? '<div class="muted small">Class: ' + esc(r.roomLabel) + '</div>' : '') +
      (r.lastError ? '<div class="small" style="margin-top:4px;color:var(--bad)">Error seen: ' + esc(r.lastError) + '</div>' : '') +
      (device.length ? '<div class="muted small">Device: ' + esc(device.join(' · ')) + '</div>' : '') +
      (r.adminNote ? '<div class="small" style="margin-top:6px"><b>Your reply:</b> ' + esc(r.adminNote) + '</div>' : '') +
      '<div class="muted small" style="margin-top:4px">' + esc(fmtDate(r.createdAt)) + '</div>' +
      '<div class="actions"><button class="primary" data-rep="' + esc(r.id) + '">Reply / update</button>' +
      (r.status !== 'resolved' ? '<button class="ok" data-repres="' + esc(r.id) + '">Mark resolved</button>' : '') +
      '<button class="ghost" data-repuser="' + esc(r.userId) + '">User</button></div></div>';
  }

  function openReportSheet(id) {
    var r = state.reports[id];
    if (!r) return;
    var body = openSheet(
      '<h3>' + esc(r.categoryLabel) + '</h3>' +
      '<p class="muted small" style="margin:0 0 10px;white-space:pre-wrap;word-break:break-word">' + esc(r.message) + '</p>' +
      '<label class="small muted">Status</label>' +
      '<select id="repStatusSel"><option value="new">New</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select>' +
      '<label class="small muted">Reply (the person who reported will see this)</label>' +
      '<textarea id="repNote" rows="4" maxlength="500" placeholder="For example: We fixed this. Please try again."></textarea>' +
      '<div class="row" style="margin-top:6px"><button class="ghost" id="repCancel">Cancel</button><button class="primary" id="repSave">Save</button></div>');
    body.querySelector('#repStatusSel').value = r.status;
    body.querySelector('#repNote').value = r.adminNote || '';
    body.querySelector('#repCancel').onclick = closeSheet;
    body.querySelector('#repSave').onclick = async function () {
      var payload = { status: body.querySelector('#repStatusSel').value, note: body.querySelector('#repNote').value.trim() };
      try {
        await api('/reports/' + encodeURIComponent(id) + '/update', { method: 'POST', body: payload });
        closeSheet(); toast('Report updated'); loadReports();
      } catch (e) { fail(e); }
    };
  }

  async function resolveReport(id) {
    try {
      await api('/reports/' + encodeURIComponent(id) + '/update', { method: 'POST', body: { status: 'resolved' } });
      toast('Marked resolved'); loadReports();
    } catch (e) { fail(e); }
  }

  // ── activity ─────────────────────────────────────────────
  async function loadAudit() {
    var list = $('auditList');
    list.innerHTML = '<div class="empty">Loading…</div>';
    try {
      var d = await api('/audit?limit=60');
      if (!d.entries.length) { list.innerHTML = '<div class="empty">Nothing yet.</div>'; return; }
      list.innerHTML = d.entries.map(function (x) {
        var det = x.details || {}, bits = [];
        if (det.note) bits.push('note: ' + det.note);
        if (det.reason) bits.push('reason: ' + det.reason);
        if (det.from && det.to) bits.push(det.from + ' → ' + det.to);
        if (det.count != null) bits.push(det.count + ' accounts');
        if (det.liveClassesEnded) bits.push(det.liveClassesEnded + ' live class(es) ended');
        if (det.course) bits.push(det.course);
        return '<div class="kv" style="display:block"><div><b>' + esc(x.adminEmail || 'admin') + '</b> ' + esc(ACTION_TEXT[x.action] || x.action) + '</div>' +
          (x.target ? '<div class="muted small" style="word-break:break-all">' + esc(x.target) + '</div>' : '') +
          (bits.length ? '<div class="small">' + esc(bits.join(' · ')) + '</div>' : '') +
          '<div class="muted small">' + esc(fmtDate(x.at)) + '</div></div>';
      }).join('');
    } catch (e) { list.innerHTML = '<div class="empty">Could not load.</div>'; fail(e); }
  }

  // ── wiring ───────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', function () {
    $('tabs').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-tab]'); if (b) showTab(b.getAttribute('data-tab'));
    });
    if (window.bindSwipeTabStrip) {
      var adminTabs = document.querySelectorAll('#tabs [data-tab]');
      bindSwipeTabStrip($('tabs'), adminTabs, function (tab) { tab.click(); }, document.querySelector('main'));
    }
    $('refreshBtn').addEventListener('click', function () { if (state.me && state.me.isAdmin) reload(); });
    $('healthBtn').addEventListener('click', runHealth);
    $('legacyBtn').addEventListener('click', approveExisting);

    document.addEventListener('click', function (ev) {
      var g = ev.target.closest('[data-goto]'); if (g) { showTab(g.getAttribute('data-goto')); return; }
      var lec = ev.target.closest('[data-lec]'); if (lec) { state.lecStatus = lec.getAttribute('data-lec'); loadLecturers(); return; }
      var uf = ev.target.closest('[data-uf]');
      if (uf) {
        var v = uf.getAttribute('data-uf');
        state.userSuspended = v === 'suspended'; state.userRole = (v === 'student' || v === 'lecturer') ? v : '';
        loadUsers(); return;
      }
      var act = ev.target.closest('[data-act]'); if (act) { lecturerAction(act.getAttribute('data-act'), act.getAttribute('data-uid')); return; }
      var rs = ev.target.closest('[data-rs]'); if (rs) { state.repStatus = rs.getAttribute('data-rs'); loadReports(); return; }
      var rep = ev.target.closest('[data-rep]'); if (rep) { openReportSheet(rep.getAttribute('data-rep')); return; }
      var repres = ev.target.closest('[data-repres]'); if (repres) { resolveReport(repres.getAttribute('data-repres')); return; }
      var repuser = ev.target.closest('[data-repuser]'); if (repuser) { openUser(repuser.getAttribute('data-repuser')); return; }
      var open = ev.target.closest('[data-open]'); if (open) { openUser(open.getAttribute('data-open')); return; }
      var end = ev.target.closest('[data-end]'); if (end) { endClass(end.getAttribute('data-end'), end.getAttribute('data-name')); return; }
    });

    $('lecSearch').addEventListener('input', debounce(loadLecturers, 350));
    $('userSearch').addEventListener('input', debounce(loadUsers, 350));
    $('roomSearch').addEventListener('input', debounce(loadRooms, 350));
    $('repSearch').addEventListener('input', debounce(loadReports, 350));
    boot();
  });
})();

/* LectureCast admin: "Send an announcement" card on the Overview tab. */
(function () {
  'use strict';

  function init() {
    var host = document.getElementById('tab-overview');
    if (!host || document.getElementById('announceCard')) return;

    var card = document.createElement('div');
    card.className = 'card';
    card.id = 'announceCard';
    card.innerHTML =
      '<h2>Send an announcement</h2>' +
      '<p class="muted small" style="margin:0 0 8px">Only people who turned Announcements on in their notification settings will receive it. Keep it to about one a week.</p>' +
      '<input id="annTitle" type="text" maxlength="80" placeholder="Title" style="width:100%;margin-bottom:6px">' +
      '<textarea id="annBody" maxlength="300" rows="3" placeholder="Message" style="width:100%;margin-bottom:6px"></textarea>' +
      '<select id="annAudience" style="width:100%;margin-bottom:8px">' +
        '<option value="all">Everyone</option><option value="students">Students only</option><option value="lecturers">Lecturers only</option>' +
      '</select>' +
      '<button id="annSend" class="primary">Send announcement</button>' +
      '<div id="annResult" class="muted small" style="margin-top:8px"></div>';
    host.appendChild(card);

    document.getElementById('annSend').addEventListener('click', async function () {
      var btn = this, out = document.getElementById('annResult');
      var title = document.getElementById('annTitle').value.trim();
      var body = document.getElementById('annBody').value.trim();
      var audience = document.getElementById('annAudience').value;
      if (title.length < 3 || body.length < 3) { out.textContent = 'Add a title and a message.'; return; }
      if (!window.confirm('Send this announcement now?')) return;
      btn.disabled = true; out.textContent = 'Sending…';
      try {
        var auth = window.LectureCastFirebase.auth;
        var token = await auth.currentUser.getIdToken();
        var res = await fetch('/api/admin/announcements', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: title, body: body, audience: audience })
        });
        var json = await res.json().catch(function () { return {}; });
        if (!res.ok || json.success === false) throw new Error(json.message || 'Could not send.');
        out.textContent = json.message || 'Sent.';
        document.getElementById('annTitle').value = '';
        document.getElementById('annBody').value = '';
      } catch (e) {
        out.textContent = e.message || 'Could not send.';
      } finally {
        btn.disabled = false;
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
