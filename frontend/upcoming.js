/* LectureCast: countdowns and the "Scheduled classes" list for students.
   - Keeps every [data-countdown] label up to date on any page.
   - On student pages, shows one-off classes lecturers have scheduled for the student's department. */
(function () {
  'use strict';

  function countdownText(ms, status) {
    var diff = ms - Date.now();
    if (diff <= 0) return status === 'live' ? 'Live now' : 'Awaiting lecturer';
    var mins = Math.floor(diff / 60000);
    var d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d > 0) return 'Starts in ' + d + 'd ' + h + 'h';
    if (h > 0) return 'Starts in ' + h + 'h ' + m + 'm';
    return 'Starts in ' + Math.max(m, 1) + 'm';
  }

  function tick() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-countdown]'), function (el) {
      var ms = parseInt(el.getAttribute('data-countdown'), 10);
      // lecturer cards show their own wording; only touch labels that start with "Starts" or "Starting"
      if (/^(Start|Awaiting)/.test(el.textContent)) {
        var roomStatus = el.getAttribute('data-room-status');
        el.textContent = countdownText(ms, roomStatus);
      }
    });
  }
  setInterval(tick, 30000);

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var fb = window.LectureCastFirebase;
  if (!fb || !fb.auth || !fb.db) return;

  var path = (location.pathname.split('/').pop() || '');
  var onDashboard = path === 'student-dashboard.html';
  var onClasses = path === 'student-classes.html';
  if (!onDashboard && !onClasses) return;

  var box = null, unsub = null;

  function mount() {
    if (box) return box;
    box = document.createElement('div');
    box.id = 'lcUpcoming';
    box.hidden = true;

    if (onClasses) {
      var list = document.getElementById('upcomingClassesList');
      if (!list || !list.parentNode) return null;
      list.parentNode.insertBefore(box, list);
    } else {
      var headers = document.querySelectorAll('.section-header');
      var target = null;
      Array.prototype.forEach.call(headers, function (h) {
        if (!target && /Available Rooms/i.test(h.textContent)) target = h;
      });
      if (!target || !target.parentNode) return null;
      target.parentNode.insertBefore(box, target);
    }
    return box;
  }

  function render(rooms) {
    var el = mount();
    if (!el) return;
    if (!rooms.length) { el.hidden = true; el.innerHTML = ''; return; }
    var shown = rooms.slice(0, 4);
    el.hidden = false;
    el.innerHTML =
      (onDashboard ? '<div class="section-header"><h3 class="section-title">Scheduled classes</h3></div>' : '') +
      '<div class="lc-up-list">' +
      shown.map(function (r) {
        var ms = r.scheduledAt.toMillis();
        var when = new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
        return '<div class="lc-up-row"><div class="lc-up-main"><strong>' + esc(r.courseCode) + '</strong> ' + esc(r.courseTitle) +
          '<div class="lc-up-sub">' + esc(when) + (r.lecturerName ? ' · ' + esc(r.lecturerName) : '') + '</div></div>' +
          '<span class="lc-countdown" data-countdown="' + ms + '" data-room-status="' + esc(r.status || 'idle') + '">' + esc(countdownText(ms, r.status)) + '</span></div>';
      }).join('') +
      (rooms.length > shown.length ? '<div class="lc-up-more">+' + (rooms.length - shown.length) + ' more</div>' : '') +
      '</div>';
  }

  function listen(profile) {
    if (!profile || profile.role === 'lecturer' || !profile.department) return;
    if (unsub) unsub();
    unsub = fb.db.collection('rooms')
      .where('scheduleStatus', '==', 'scheduled')
      .where('department', '==', profile.department)
      .onSnapshot(function (snap) {
        var cutoff = Date.now() - 30 * 60000;
        var rooms = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); })
          .filter(function (r) {
            return r.status === 'idle' && r.university === profile.university &&
                   r.scheduledAt && r.scheduledAt.toMillis && r.scheduledAt.toMillis() > cutoff;
          })
          .sort(function (a, b) { return a.scheduledAt.toMillis() - b.scheduledAt.toMillis(); });
        render(rooms);
      }, function () {});
  }

  var off = fb.auth.onAuthStateChanged(function (user) {
    if (!user) return;
    var cached = null;
    try { cached = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null'); } catch (e) {}
    if (cached && cached.department) { listen(cached); return; }
    fb.db.collection('users').doc(user.uid).get().then(function (snap) {
      if (snap.exists) listen(snap.data());
    }).catch(function () {});
  });
  void off;
})();
