/* ============================================================
   LectureCast — lecturer-rooms.js
   "My Rooms" page: every room the lecturer created, live from Firestore.
   (auth, db, rtdb, Collections, RTPaths come from rooms.js)
   ============================================================ */

function lrEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var LecturerRooms = {
  rooms: [],
  filter: 'all',
  _unsub: null,
  _countRefs: [],
  _editId: null,

  init: function() {
    if (window.lcSweepStaleRooms) window.lcSweepStaleRooms();
    var self = this;
    var container = document.getElementById('roomsContainer');

    var user = null;
    try { user = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null'); } catch(e) {}
    var uid = (auth.currentUser && auth.currentUser.uid) || (user && user.uid);
    if (!uid) {
      container.innerHTML = '<div class="empty-state"><p>Please sign in to see your rooms.</p></div>';
      return;
    }

    this._bindUI();

    // Single equality filter: no Firestore index needed. Sorting is done below.
    this._unsub = db.collection(Collections.ROOMS).where('lecturerId', '==', uid)
      .onSnapshot(function(snap) {
        self.rooms = snap.docs.map(function(d) { return Object.assign({ id: d.id }, d.data()); });
        self._render();
      }, function(err) {
        console.error('[LecturerRooms] load failed:', err);
        container.innerHTML = '<div class="empty-state"><p>Could not load your rooms. Check your connection and try again.</p></div>';
      });
  },

  /* ---------- helpers ---------- */

  _statusOf: function(r) {
    return r.status === 'live' ? 'live' : (r.status === 'ended' ? 'ended' : 'idle');
  },

  _millis: function(ts) {
    if (!ts) return 0;
    if (ts.toMillis) return ts.toMillis();
    return typeof ts === 'number' ? ts : 0;
  },

  _date: function(ts) {
    var ms = this._millis(ts);
    return ms ? new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  },

  _duration: function(secs) {
    if (!secs) return '';
    return secs >= 3600 ? Math.floor(secs / 3600) + 'h ' + Math.floor((secs % 3600) / 60) + 'm' : Math.max(1, Math.floor(secs / 60)) + 'm';
  },

  _detachCounts: function() {
    this._countRefs.forEach(function(r) { try { r.off('value'); } catch(e) {} });
    this._countRefs = [];
  },

  /* ---------- rendering ---------- */

  _render: function() {
    var self = this;
    var container = document.getElementById('roomsContainer');
    this._detachCounts();

    if (!this.rooms.length) {
      container.innerHTML = '<div class="empty-state"><p>No rooms yet. Create your first room from the Home tab.</p>' +
        '<a href="lecturer-dashboard.html" class="btn btn-primary btn-sm" style="margin-top:12px">Go to Home</a></div>';
      return;
    }

    var order = { live: 0, idle: 1, ended: 2 };
    var shown = this.rooms.filter(function(r) { return self.filter === 'all' || self._statusOf(r) === self.filter; })
      .sort(function(a, b) {
        var d = order[self._statusOf(a)] - order[self._statusOf(b)];
        return d || (self._millis(b.createdAt) - self._millis(a.createdAt));
      });

    if (!shown.length) {
      container.innerHTML = '<div class="empty-state"><p>No rooms in this view.</p></div>';
      return;
    }

    container.innerHTML = shown.map(function(r) { return self._card(r); }).join('');

    // Live student counts for rooms on air
    shown.forEach(function(r) {
      if (self._statusOf(r) !== 'live') return;
      var ref = rtdb.ref(RTPaths.roomStudents(r.id));
      ref.on('value', function(snap) {
        var el = container.querySelector('[data-count-for="' + r.id + '"]');
        if (el) el.textContent = snap.numChildren ? snap.numChildren() : 0;
      });
      self._countRefs.push(ref);
    });
  },

  _card: function(r) {
    var status = this._statusOf(r);
    var meta = [r.university, r.faculty, r.department].filter(Boolean).map(lrEsc).join(' · ');
    var id = lrEsc(r.id);
    var s = r.lastSession || {};

    var badge = status === 'live'
      ? '<span class="badge badge-success" style="font-size:0.6875rem"><span class="dot dot-success" style="width:6px; height:6px"></span>LIVE</span>'
      : (status === 'ended'
          ? '<span class="badge badge-muted" style="font-size:0.6875rem">Ended</span>'
          : '<span class="badge badge-muted" style="font-size:0.6875rem">Not started</span>');

    var info;
    if (status === 'live') {
      info = '<span><strong data-count-for="' + id + '">0</strong> students in class now</span>';
    } else if (status === 'ended') {
      var parts = ['Last class ' + lrEsc(this._date(r.endedAt) || '')];
      if (s.peakStudents) parts.push('peak ' + s.peakStudents + ' students');
      if (s.durationSeconds) parts.push(lrEsc(this._duration(s.durationSeconds)));
      info = '<span>' + parts.join(' · ') + '</span>';
    } else {
      info = '<span>Created ' + lrEsc(this._date(r.createdAt) || '') + '</span>';
    }

    var primary = status === 'live'
      ? '<button class="btn btn-primary flex-1" data-action="open" data-id="' + id + '">Open Broadcast</button>'
      : '<button class="btn btn-primary flex-1" data-action="open" data-id="' + id + '">' + (status === 'ended' ? 'Start Again' : 'Start Room') + '</button>';

    var attendance = status === 'idle' ? '' :
      '<button class="btn btn-secondary" data-action="attendance" data-id="' + id + '">Attendance</button>';

    return '<div class="room-list-card">' +
      '<div class="room-list-header">' +
        '<div>' +
          '<div class="room-list-title">' + lrEsc(r.courseCode || '') + '</div>' +
          '<div class="room-list-subtitle">' + lrEsc(r.courseTitle || '') + '</div>' +
          (meta ? '<div class="text-muted" style="font-size:0.75rem; margin-top:2px">' + meta + '</div>' : '') +
          (ScheduleUtil.hasSchedule(r) ? '<div style="font-size:0.75rem; margin-top:4px; color:var(--primary)">📅 ' + lrEsc(ScheduleUtil.summary(r.schedule)) + '</div>' : '') +
        '</div>' +
        badge +
      '</div>' +
      '<div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin:10px 0; font-size:0.8125rem; color:var(--text-muted)">' +
        '<button class="room-code" data-action="copy" data-code="' + lrEsc(r.code || '') + '" title="Tap to copy" style="border:0; cursor:pointer">' + lrEsc(r.code || '') + '</button>' +
        info +
      '</div>' +
      '<div class="room-list-actions" style="flex-wrap:wrap">' +
        primary + attendance +
        '<button class="btn btn-secondary" data-action="edit" data-id="' + id + '">Edit</button>' +
        '<button class="btn btn-outline-danger" data-action="delete" data-id="' + id + '">Delete</button>' +
      '</div>' +
    '</div>';
  },

  /* ---------- actions ---------- */

  _find: function(id) {
    return this.rooms.filter(function(r) { return r.id === id; })[0] || null;
  },

  _bindUI: function() {
    var self = this;

    document.getElementById('roomFilters').addEventListener('click', function(e) {
      var btn = e.target.closest('[data-filter]');
      if (!btn) return;
      self.filter = btn.dataset.filter;
      Array.prototype.forEach.call(this.querySelectorAll('[data-filter]'), function(b) {
        b.className = 'btn btn-sm ' + (b.dataset.filter === self.filter ? 'btn-primary' : 'btn-secondary');
      });
      self._render();
    });

    document.getElementById('roomsContainer').addEventListener('click', function(e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.dataset.action, id = btn.dataset.id, room = id ? self._find(id) : null;

      if (action === 'open')       window.location.href = 'broadcaster.html?id=' + encodeURIComponent(id);
      if (action === 'attendance') window.location.href = 'lecturer-attendance.html?room=' + encodeURIComponent(id);
      if (action === 'copy')       self._copy(btn.dataset.code);
      if (action === 'edit' && room)   self._openEdit(room);
      if (action === 'delete' && room) self._delete(room);
    });

    document.getElementById('cancelEditRoomBtn').addEventListener('click', function() { Modal.close('editRoomModal'); });
    document.getElementById('saveEditRoomBtn').addEventListener('click', function() { self._saveEdit(); });
    Modal.closeOnOverlay('editRoomModal');
  },

  _copy: function(code) {
    if (!code) return;
    var done = function() { Toast.success('Room code ' + code + ' copied'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(done).catch(function() { window.prompt('Room code:', code); });
    } else {
      window.prompt('Room code:', code);
    }
  },

  _openEdit: function(room) {
    this._editId = room.id;
    document.getElementById('editCourseCode').value = room.courseCode || '';
    document.getElementById('editCourseTitle').value = room.courseTitle || '';

    // Weekly schedule
    var sched = ScheduleUtil.hasSchedule(room) ? room.schedule : { days: [], start: '', end: '', venue: '' };
    var order = [1, 2, 3, 4, 5, 6, 0];
    var wrap = document.getElementById('schedDays');
    wrap.innerHTML = order.map(function(d) {
      var on = sched.days.indexOf(d) !== -1;
      return '<button type="button" class="btn btn-sm ' + (on ? 'btn-primary' : 'btn-secondary') + '" data-day="' + d + '" data-on="' + (on ? '1' : '0') + '">' + ScheduleUtil.DAY_SHORT[d] + '</button>';
    }).join('');
    wrap.onclick = function(e) {
      var b = e.target.closest('[data-day]');
      if (!b) return;
      var on = b.dataset.on !== '1';
      b.dataset.on = on ? '1' : '0';
      b.className = 'btn btn-sm ' + (on ? 'btn-primary' : 'btn-secondary');
    };
    document.getElementById('schedStart').value = sched.start || '';
    document.getElementById('schedEnd').value   = sched.end || '';
    document.getElementById('schedVenue').value = sched.venue || '';

    Modal.open('editRoomModal');
  },

  _saveEdit: async function() {
    var code  = document.getElementById('editCourseCode').value.trim().toUpperCase();
    var title = document.getElementById('editCourseTitle').value.trim();
    if (code.length < 2 || title.length < 2) { Toast.error('Enter the course code and title.'); return; }
    if (!this._editId) return;

    // Weekly schedule: no days selected means "no schedule"
    var days = Array.prototype.filter.call(document.querySelectorAll('#schedDays [data-day]'), function(b) { return b.dataset.on === '1'; })
      .map(function(b) { return parseInt(b.dataset.day, 10); });
    var start = document.getElementById('schedStart').value;
    var end   = document.getElementById('schedEnd').value;
    var venue = document.getElementById('schedVenue').value.trim();
    var scheduleValue;
    if (days.length) {
      if (!start || !end) { Toast.error('Set the start and end time for your class days.'); return; }
      if (end <= start)   { Toast.error('The end time must be after the start time.'); return; }
      scheduleValue = { days: days, start: start, end: end, venue: venue };
    } else {
      scheduleValue = firebase.firestore.FieldValue.delete();
    }

    var btn = document.getElementById('saveEditRoomBtn');
    setLoading(btn, true);
    try {
      await db.collection(Collections.ROOMS).doc(this._editId).update({
        courseCode: code, courseTitle: title,
        schedule: scheduleValue,
        updatedAt: window.LectureCastFirebase.serverTimestamp()
      });
      // Keep the student-discovery copy in sync (best effort)
      rtdb.ref(RTPaths.room(this._editId)).update({ courseCode: code, courseTitle: title }).catch(function() {});
      Modal.close('editRoomModal');
      Toast.success('Room updated.');
    } catch(e) {
      console.error('[LecturerRooms] edit failed:', e);
      Toast.error('Could not update the room.');
    } finally {
      setLoading(btn, false);
    }
  },

  _delete: function(room) {
    if (this._statusOf(room) === 'live') {
      Toast.error('This class is live. End it before deleting the room.');
      return;
    }
    var msg = 'Delete "' + (room.courseCode || 'this room') + '"?\n\n' +
      (this._statusOf(room) === 'ended'
        ? 'Its attendance will no longer be viewable here. Download the CSV first if you need it.\n\n'
        : '') +
      'This cannot be undone.';
    if (window.confirm(msg)) RoomsModule.deleteRoom(room.id);
  },

  destroy: function() {
    if (this._unsub) this._unsub();
    this._detachCounts();
  }
};

document.addEventListener('DOMContentLoaded', function() { LecturerRooms.init(); });
window.addEventListener('beforeunload', function() { LecturerRooms.destroy(); });
window.LecturerRooms = LecturerRooms;
