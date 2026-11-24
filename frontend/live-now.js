/* ============================================================
   LectureCast — live-now.js
   Live classes happening right now, from Firestore.
   Joining goes through the dashboard's verified flow
   (room code + location check + enrollment).
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var rtdb        = window.LectureCastFirebase.rtdb;
var Collections = window.LectureCastFirebase.Collections;
var RTPaths     = window.LectureCastFirebase.RTPaths;

function lnEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var LiveNow = {
  rooms: [],
  me: {},
  _unsub: null,
  _countRefs: [],

  init: function() {
    if (window.lcSweepStaleRooms) window.lcSweepStaleRooms();
    try { this.me = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null') || {}; } catch(e) { this.me = {}; }

    this._bindUI();
    this._listen();

    // Pick up any change an admin made to this student's university / faculty / department
    var self = this;
    var off = auth.onAuthStateChanged(function(user) {
      if (typeof off === 'function') off();
      if (!user) return;
      db.collection(Collections.USERS).doc(user.uid).get().then(function(snap) {
        if (!snap.exists) return;
        var fresh = snap.data();
        if (JSON.stringify(fresh) !== JSON.stringify(self.me)) {
          self.me = fresh;
          try { sessionStorage.setItem('lc_demo_user', JSON.stringify(fresh)); } catch (e) {}
          self._render();
        }
      }).catch(function() {});
    });
  },

  /* ---------- data ---------- */

  _listen: function() {
    var self = this;
    var container = document.getElementById('liveRoomsContainer');

    // One equality filter, so no Firestore index is needed. Sorting is done here.
    this._unsub = db.collection(Collections.ROOMS).where('status', '==', 'live')
      .onSnapshot(function(snap) {
        self.rooms = snap.docs.map(function(d) { return Object.assign({ id: d.id }, d.data()); })
          .sort(function(a, b) {
            var tA = (a.startedAt && a.startedAt.toMillis) ? a.startedAt.toMillis() : 0;
            var tB = (b.startedAt && b.startedAt.toMillis) ? b.startedAt.toMillis() : 0;
            return tB - tA;
          });
        self._render();
      }, function(err) {
        console.error('[LiveNow] load failed:', err);
        container.innerHTML = '<div class="empty-state"><p>Could not load live classes. Check your connection and try again.</p></div>';
      });
  },

  /** The student's own university + faculty + department, or null if any is missing. */
  _scope: function() {
    var m = this.me || {};
    return (m.university && m.faculty && m.department) ? m : null;
  },

  /** A student only SEES live classes of their own university, faculty and department. */
  _matchesFilter: function(r) {
    var s = this._scope();
    return !!s && r.university === s.university && r.faculty === s.faculty && r.department === s.department;
  },

  /* ---------- rendering ---------- */

  _detachCounts: function() {
    this._countRefs.forEach(function(r) { try { r.off('value'); } catch(e) {} });
    this._countRefs = [];
  },

  _render: function() {
    var self = this;
    var container = document.getElementById('liveRoomsContainer');
    if (!container) return;
    this._detachCounts();

    var shown = this.rooms.filter(function(r) { return self._matchesFilter(r); });

    if (!shown.length) {
      var msg = this._scope()
        ? 'No live classes in your department right now.'
        : 'Your university, faculty and department are not set on your account yet. To fix them, send us a report from Profile.';
      container.innerHTML = '<div class="empty-state"><p>' + msg + '</p>' +
        '<p class="text-muted" style="font-size:0.8125rem">Classes from another faculty or department are joined with their room code on the Home tab.</p></div>';
      return;
    }

    container.innerHTML = shown.map(function(r) {
      var id = lnEsc(r.id);
      var meta = [r.university, r.faculty, r.department].filter(Boolean).map(lnEsc).join(' · ');
      var needsLocation = typeof r.roomLat === 'number' && typeof r.roomLng === 'number';
      var started = (r.startedAt && r.startedAt.toDate)
        ? r.startedAt.toDate().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
        : '';

      return '<div class="available-room-card">' +
        '<div class="available-room-info">' +
          '<div class="available-room-code-title">' + lnEsc(r.courseCode || '') + '</div>' +
          '<div class="available-room-name">' + lnEsc(r.courseTitle || '') + '</div>' +
          (r.lecturerName ? '<div class="available-room-meta">' + lnEsc(r.lecturerName) + '</div>' : '') +
          (meta ? '<div class="available-room-meta">' + meta + '</div>' : '') +
          '<div style="display:flex; align-items:center; gap:6px; margin-top:4px; font-size:0.75rem; color:var(--text-muted)">' +
            '<strong data-count-for="' + id + '">0</strong> in class' + (started ? ' · started ' + lnEsc(started) : '') +
          '</div>' +
          (needsLocation ? '<div style="margin-top:4px; font-size:0.75rem; color:var(--text-muted)">📍 You must be at the class to join</div>' : '') +
        '</div>' +
        '<div class="available-room-actions">' +
          '<div style="display:flex; align-items:center; gap:4px; margin-bottom:4px">' +
            '<span class="dot dot-live dot-success"></span>' +
            '<span style="font-size:0.75rem; font-weight:700; color:var(--error)">LIVE</span>' +
          '</div>' +
          '<span class="room-code">' + lnEsc(r.code || '') + '</span>' +
          '<button class="btn btn-primary btn-sm w-full" data-action="join" data-id="' + id + '">Join Now</button>' +
        '</div>' +
      '</div>';
    }).join('');

    // Real-time student counts (the stored count can be out of date)
    shown.forEach(function(r) {
      var ref = rtdb.ref(RTPaths.roomStudents(r.id));
      ref.on('value', function(snap) {
        var el = container.querySelector('[data-count-for="' + r.id + '"]');
        if (el) el.textContent = snap.numChildren ? snap.numChildren() : 0;
      });
      self._countRefs.push(ref);
    });
  },

  _bindUI: function() {
    var self = this;

    document.getElementById('liveRoomsContainer').addEventListener('click', function(e) {
      var btn = e.target.closest('[data-action="join"]');
      if (btn) self.joinRoom(btn.dataset.id);
    });

    var notif = document.getElementById('notifBtn');
    if (notif) notif.addEventListener('click', function() { Toast.info('No notifications yet'); });
  },

  /** Hand over to the dashboard, which asks for the room code, checks location and enrolls the student. */
  joinRoom: function(roomId) {
    window.location.href = 'student-dashboard.html?join=' + encodeURIComponent(roomId);
  },

  destroy: function() {
    if (this._unsub) this._unsub();
    this._detachCounts();
  }
};

document.addEventListener('DOMContentLoaded', function() { LiveNow.init(); });
window.addEventListener('beforeunload', function() { LiveNow.destroy(); });
window.LiveNow = LiveNow;
