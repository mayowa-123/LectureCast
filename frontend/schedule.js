/* ============================================================
   LectureCast — schedule.js
   Weekly timetable from the rooms' real schedules.
   Students see classes they are enrolled in; lecturers see their own rooms.
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

function scdEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var ScheduleScreen = {
  role: null,
  uid: null,
  rooms: {},            // roomId -> room
  _unsubs: [],
  _roomUnsubs: {},      // student: roomId -> unsubscribe
  _timer: null,
  weekOffset: 0,
  selected: null,       // Date (local midnight) of the day being viewed
  _loadError: null,

  init: function() {
    var user = null;
    try { user = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null'); } catch(e) {}
    this.role = (user && user.role) || (window.AppShell && AppShell.role()) || null;
    this.uid  = (auth.currentUser && auth.currentUser.uid) || (user && user.uid) || null;

    var list = document.getElementById('dayList');
    if (!this.uid || !this.role) {
      list.innerHTML = '<div class="empty-state"><p>Please sign in to see your schedule.</p></div>';
      return;
    }

    var now = new Date();
    this.selected = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    if (this.role === 'lecturer') document.getElementById('editSchedulesLink').classList.remove('hidden');

    this._bindUI();
    this._render();
    this.role === 'lecturer' ? this._watchLecturerRooms() : this._watchStudentRooms();

    // keep "starts in" labels fresh
    this._timer = setInterval(function() { ScheduleScreen._renderDay(); }, 30000);
  },

  /* ---------- data ---------- */

  _fail: function(err) {
    console.error('[Schedule] load failed:', err);
    this._loadError = err;
    this._renderDay();
  },

  _watchLecturerRooms: function() {
    var self = this;
    var unsub = db.collection(Collections.ROOMS).where('lecturerId', '==', this.uid)
      .onSnapshot(function(snap) {
        self.rooms = {};
        snap.docs.forEach(function(d) { self.rooms[d.id] = Object.assign({ id: d.id }, d.data()); });
        self._loadError = null;
        self._render();
      }, function(err) { self._fail(err); });
    this._unsubs.push(unsub);
  },

  _watchStudentRooms: function() {
    var self = this;
    var unsub = db.collectionGroup('enrollments')
      .where('studentId', '==', this.uid)
      .where('status', '==', 'active')
      .onSnapshot(function(snap) {
        var ids = {};
        snap.docs.forEach(function(d) {
          var roomRef = d.ref.parent.parent;
          if (roomRef) ids[roomRef.id] = roomRef;
        });

        // stop watching classes the student dropped
        Object.keys(self._roomUnsubs).forEach(function(id) {
          if (!ids[id]) { self._roomUnsubs[id](); delete self._roomUnsubs[id]; delete self.rooms[id]; }
        });
        // watch new ones (live status updates as the lecturer starts / ends)
        Object.keys(ids).forEach(function(id) {
          if (self._roomUnsubs[id]) return;
          self._roomUnsubs[id] = ids[id].onSnapshot(function(roomSnap) {
            if (roomSnap.exists) self.rooms[id] = Object.assign({ id: id }, roomSnap.data());
            else delete self.rooms[id];
            self._render();
          }, function() {});
        });

        self._loadError = null;
        self._render();
      }, function(err) { self._fail(err); });
    this._unsubs.push(unsub);
  },

  /* ---------- week helpers ---------- */

  _weekStart: function() {
    // Monday of the viewed week
    var d = new Date(this.selected.getFullYear(), this.selected.getMonth(), this.selected.getDate());
    var today = new Date();
    var base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    var dow = (base.getDay() + 6) % 7;                       // Mon = 0
    base.setDate(base.getDate() - dow + this.weekOffset * 7);
    return base;
  },

  _sameDay: function(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  },

  _roomsOnDay: function(day) {
    var dow = day.getDay();
    return Object.keys(this.rooms).map(function(k) { return ScheduleScreen.rooms[k]; })
      .filter(function(r) { return ScheduleUtil.hasSchedule(r) && r.schedule.days.indexOf(dow) !== -1; })
      .sort(function(a, b) { return a.schedule.start.localeCompare(b.schedule.start); });
  },

  /* ---------- rendering ---------- */

  _render: function() {
    this._renderStrip();
    this._renderDay();
  },

  _renderStrip: function() {
    var self = this;
    var start = this._weekStart();
    var end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    var fmt = function(d, withYear) {
      return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: withYear ? 'numeric' : undefined });
    };
    document.getElementById('weekLabel').textContent = fmt(start, false) + ' – ' + fmt(end, true);

    var today = new Date();
    var html = '';
    for (var i = 0; i < 7; i++) {
      var d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      var isToday = this._sameDay(d, today);
      var isSel = this._sameDay(d, this.selected);
      var has = this._roomsOnDay(d).length > 0;
      html += '<div class="week-day' + (isToday ? ' today' : '') + (has ? ' has-events' : '') + '" data-ts="' + d.getTime() + '" ' +
        'style="cursor:pointer;' + (isSel && !isToday ? ' outline:2px solid var(--primary); outline-offset:-2px;' : '') + '">' +
        '<span class="week-day-name">' + ScheduleUtil.DAY_SHORT[d.getDay()] + '</span>' +
        '<span class="week-day-num">' + d.getDate() + '</span>' +
        '<span class="week-dot"></span>' +
      '</div>';
    }
    document.getElementById('weekStrip').innerHTML = html;
  },

  _statusFor: function(room, day) {
    var now = new Date();
    var isToday = this._sameDay(day, now);
    if (!isToday) return { badge: '', action: null };

    var s = room.schedule;
    var start = ScheduleUtil.startOn(s, day), end = ScheduleUtil.endOn(s, day);
    var lecturer = this.role === 'lecturer';

    if (room.status === 'live') {
      return {
        badge: '<span class="in-progress-badge"><span class="dot dot-success" style="width:6px; height:6px"></span>Live now</span>',
        action: lecturer
          ? { label: 'Open Broadcast', href: 'broadcaster.html?id=' + encodeURIComponent(room.id) }
          : { label: 'Join', href: 'student-dashboard.html?join=' + encodeURIComponent(room.id) }
      };
    }
    if (now < start) {
      var mins = Math.round((start - now) / 60000);
      var txt = mins >= 60 ? Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm' : mins + ' min';
      return {
        badge: '<span class="text-muted" style="font-size:0.75rem">Starts in ' + txt + '</span>',
        action: (lecturer && mins <= 30) ? { label: 'Start Class', href: 'broadcaster.html?id=' + encodeURIComponent(room.id) } : null
      };
    }
    if (now <= end) {
      return {
        badge: '<span class="text-muted" style="font-size:0.75rem">' + (lecturer ? 'Waiting to start' : 'Not started yet') + '</span>',
        action: lecturer ? { label: 'Start Class', href: 'broadcaster.html?id=' + encodeURIComponent(room.id) } : null
      };
    }
    return { badge: '<span class="text-muted" style="font-size:0.75rem">Finished</span>', action: null };
  },

  _renderDay: function() {
    var list = document.getElementById('dayList');
    if (!list || !this.selected) return;

    var now = new Date();
    var isToday = this._sameDay(this.selected, now);
    document.getElementById('dayTitle').textContent = isToday ? "Today's Classes" : ScheduleUtil.DAY_FULL[this.selected.getDay()] + ' Classes';
    document.getElementById('dayDate').textContent = this.selected.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

    if (this._loadError) {
      var msg = (this._loadError && this._loadError.message) || '';
      var needsIndex = this._loadError && (this._loadError.code === 'failed-precondition' || /index/i.test(msg));
      var link = (msg.match(/https:\/\/console\.firebase\.google\.com\S*/) || [])[0];
      list.innerHTML = needsIndex
        ? '<div class="empty-state"><p>Setup needed: your schedule requires a Firestore index.</p>' +
          (link ? '<p><a href="' + scdEsc(link.replace(/[.,)]+$/, '')) + '" target="_blank" rel="noopener" class="text-primary font-semibold">Tap here to create it</a>, wait a minute, then reload.</p>' : '') + '</div>'
        : '<div class="empty-state"><p>Could not load your schedule. Check your connection and try again.</p></div>';
      return;
    }

    var all = Object.keys(this.rooms).map(function(k) { return ScheduleScreen.rooms[k]; });
    var anyScheduled = all.some(function(r) { return ScheduleUtil.hasSchedule(r); });
    var items = this._roomsOnDay(this.selected);
    var lecturer = this.role === 'lecturer';

    if (!all.length) {
      list.innerHTML = '<div class="empty-state"><p>' + (lecturer
        ? 'You have no rooms yet. Create one from the Home tab.'
        : 'You are not enrolled in any classes yet. Join one from the Home tab.') + '</p></div>';
      return;
    }
    if (!anyScheduled) {
      list.innerHTML = '<div class="empty-state"><p>' + (lecturer
        ? 'None of your rooms have class times yet. Open Rooms, tap Edit on a room, and set its days and times.'
        : 'Your lecturers have not set class times yet.') + '</p></div>';
      return;
    }
    if (!items.length) {
      list.innerHTML = '<div class="empty-state"><p>No classes on this day.</p></div>';
      return;
    }

    var self = this;
    list.innerHTML = items.map(function(r) {
      var st = self._statusFor(r, self.selected);
      var sub = lecturer ? '' : (r.lecturerName ? '<div class="lecture-room-label">' + scdEsc(r.lecturerName) + '</div>' : '');
      return '<div class="lecture-item">' +
        '<div class="lecture-item-body">' +
          '<div style="display:flex; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:3px">' +
            '<span class="lecture-time-range">' + scdEsc(ScheduleUtil.range(r.schedule)) + '</span>' + st.badge +
          '</div>' +
          '<div class="lecture-course-link">' + scdEsc(r.courseCode || '') + ' – ' + scdEsc(r.courseTitle || '') + '</div>' +
          (r.schedule.venue ? '<div class="lecture-room-label">Venue: ' + scdEsc(r.schedule.venue) + '</div>' : '') + sub +
        '</div>' +
        (st.action ? '<a href="' + st.action.href + '" class="btn btn-primary btn-sm" style="flex-shrink:0">' + scdEsc(st.action.label) + '</a>' : '') +
      '</div>';
    }).join('');
  },

  /* ---------- interaction ---------- */

  _bindUI: function() {
    var self = this;

    document.getElementById('weekStrip').addEventListener('click', function(e) {
      var el = e.target.closest('.week-day');
      if (!el) return;
      var d = new Date(parseInt(el.dataset.ts, 10));
      self.selected = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      self._render();
    });

    var shiftWeek = function(delta) {
      self.weekOffset += delta;
      self.selected = new Date(self.selected.getFullYear(), self.selected.getMonth(), self.selected.getDate() + delta * 7);
      self._render();
    };
    document.getElementById('prevWeekBtn').addEventListener('click', function() { shiftWeek(-1); });
    document.getElementById('nextWeekBtn').addEventListener('click', function() { shiftWeek(1); });

    // Tapping the date range jumps back to today
    document.getElementById('weekLabel').addEventListener('click', function() {
      var n = new Date();
      self.weekOffset = 0;
      self.selected = new Date(n.getFullYear(), n.getMonth(), n.getDate());
      self._render();
    });
  },

  destroy: function() {
    this._unsubs.forEach(function(u) { try { u(); } catch(e) {} });
    Object.keys(this._roomUnsubs).forEach(function(k) { try { ScheduleScreen._roomUnsubs[k](); } catch(e) {} });
    if (this._timer) clearInterval(this._timer);
  }
};

document.addEventListener('DOMContentLoaded', function() { ScheduleScreen.init(); });
window.addEventListener('beforeunload', function() { ScheduleScreen.destroy(); });
window.ScheduleScreen = ScheduleScreen;
