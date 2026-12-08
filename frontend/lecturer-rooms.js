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

    // Add an "Upcoming" filter chip (no HTML change needed)
    var bar = document.getElementById('roomFilters');
    if (bar && !bar.querySelector('[data-filter="upcoming"]')) {
      var chip = document.createElement('button');
      chip.className = 'btn btn-sm btn-secondary';
      chip.setAttribute('data-filter', 'upcoming');
      chip.textContent = 'Upcoming';
      var idleChip = bar.querySelector('[data-filter="idle"]');
      bar.insertBefore(chip, idleChip || null);
    }

    this._bindUI();
    this._ticker = setInterval(function() { self._tickCountdowns(); }, 30000);

    if (window.LectureCastOfflineUI) {
      window.LectureCastOfflineUI.getPageCache('lecturer-rooms:' + uid).then(function(cached) {
        if (!cached || !Array.isArray(cached.rooms)) return;
        self.rooms = cached.rooms;
        self._render();
      }).catch(function() {});
    }

    // Single equality filter: no Firestore index needed. Sorting is done below.
    this._unsub = db.collection(Collections.ROOMS).where('lecturerId', '==', uid)
      .onSnapshot(function(snap) {
        var byId = {};
        (self.rooms || []).forEach(function(room) { if (room && room.id) byId[room.id] = room; });
        var changes = snap.docChanges();
        if (!self._roomsSnapshotSeen) {
          byId = {};
          snap.docs.forEach(function(d) { byId[d.id] = Object.assign({ id: d.id }, d.data()); });
        }
        changes.forEach(function(change) {
          if (change.type === 'removed') delete byId[change.doc.id];
          else byId[change.doc.id] = Object.assign({ id: change.doc.id }, change.doc.data());
        });
        self._roomsSnapshotSeen = true;
        self.rooms = Object.keys(byId).map(function(id) { return byId[id]; });
        self._render();
        if (window.LectureCastOfflineUI) window.LectureCastOfflineUI.cachePage('lecturer-rooms:' + uid, { rooms: self.rooms }).catch(function() {});
        // Arrived from the dashboard's "Schedule" button: open the schedule sheet once
        if (!self._deepLinkDone) {
          self._deepLinkDone = true;
          try {
            var wanted = new URLSearchParams(window.location.search).get('schedule');
            var target = wanted && self._find(wanted);
            if (target && self._statusOf(target) !== 'live' && self._statusOf(target) !== 'ended') self._openSchedule(target);
          } catch (e) {}
        }
      }, function(err) {
        console.error('[LecturerRooms] load failed:', err);
        if (!self.rooms || !self.rooms.length) {
          container.innerHTML = '<div class="empty-state"><p>Could not load your rooms right now. Your saved rooms will remain available when the connection returns.</p></div>';
        }
      });
  },

  /* ---------- helpers ---------- */

  // live | upcoming (scheduled, not started) | idle (not started) | ended
  _statusOf: function(r) {
    if (r.status === 'live') return 'live';
    if (r.status === 'ended') return 'ended';
    return r.scheduleStatus === 'scheduled' ? 'upcoming' : 'idle';
  },

  _hiddenKey: 'lc_hidden_rooms',
  _hidden: function() {
    try { return JSON.parse(localStorage.getItem(this._hiddenKey) || '[]'); } catch (e) { return []; }
  },
  _hide: function(id) {
    var list = this._hidden();
    if (list.indexOf(id) === -1) list.push(id);
    try { localStorage.setItem(this._hiddenKey, JSON.stringify(list)); } catch (e) {}
    this._render();
  },

  _whenText: function(ms) {
    return new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  },

  _countdown: function(ms) {
    var diff = ms - Date.now();
    if (diff <= 0) {
      var late = Math.floor(-diff / 60000);
      return late < 30 ? 'Time to start. Tap Start now' : 'Missed. Start now or reschedule';
    }
    var mins = Math.floor(diff / 60000);
    var d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d > 0) return 'Starts in ' + d + 'd ' + h + 'h';
    if (h > 0) return 'Starts in ' + h + 'h ' + m + 'm';
    return 'Starts in ' + Math.max(m, 1) + 'm';
  },

  _tickCountdowns: function() {
    var self = this;
    Array.prototype.forEach.call(document.querySelectorAll('[data-countdown]'), function(el) {
      el.textContent = self._countdown(parseInt(el.getAttribute('data-countdown'), 10));
    });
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

    var order = { live: 0, upcoming: 1, idle: 2, ended: 3 };
    var hidden = this._hidden();
    var shown = this.rooms.filter(function(r) {
        if (hidden.indexOf(r.id) !== -1 && self._statusOf(r) === 'ended') return false;
        return self.filter === 'all' || self._statusOf(r) === self.filter;
      })
      .sort(function(a, b) {
        var sa = self._statusOf(a), sb = self._statusOf(b);
        var d = order[sa] - order[sb];
        if (d) return d;
        if (sa === 'upcoming') return self._millis(a.scheduledAt) - self._millis(b.scheduledAt);
        return self._millis(b.createdAt) - self._millis(a.createdAt);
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
    var at = this._millis(r.scheduledAt);

    var badge = status === 'live'
      ? '<span class="badge badge-success" style="font-size:0.6875rem"><span class="dot dot-success" style="width:6px; height:6px"></span>LIVE</span>'
      : (status === 'ended'
          ? '<span class="badge badge-muted" style="font-size:0.6875rem">Ended</span>'
          : (status === 'upcoming'
              ? '<span class="badge badge-muted" style="font-size:0.6875rem">Upcoming</span>'
              : '<span class="badge badge-muted" style="font-size:0.6875rem">' + (r.scheduleStatus === 'missed' ? 'Missed' : 'Not started') + '</span>'));

    var info;
    if (status === 'live') {
      info = '<span><strong data-count-for="' + id + '">0</strong> students in class now</span>';
    } else if (status === 'ended') {
      var parts = [lrEsc(this._date(r.endedAt) || '')];
      if (s.peakStudents) parts.push('peak ' + s.peakStudents);
      if (s.durationSeconds) parts.push(lrEsc(this._duration(s.durationSeconds)));
      info = '<span>' + parts.filter(Boolean).join(' · ') + '</span>';
    } else if (status === 'upcoming' && at) {
      info = '<span><strong>' + lrEsc(this._whenText(at)) + '</strong>' + (r.repeatWeekly ? ' · repeats weekly' : '') + '</span>';
    } else {
      info = '<span>Created ' + lrEsc(this._date(r.createdAt) || '') + '</span>';
    }

    var countdown = status === 'upcoming' && at
      ? '<div class="lc-countdown" data-countdown="' + at + '">' + lrEsc(this._countdown(at)) + '</div>'
      : '';

    var btn = function(cls, action, label) {
      return '<button class="btn btn-sm ' + cls + '" data-action="' + action + '" data-id="' + id + '">' + label + '</button>';
    };

    var actions;
    if (status === 'live') {
      actions = btn('btn-primary flex-1', 'open', 'Open Broadcast') + btn('btn-secondary', 'attendance', 'Attendance');
    } else if (status === 'upcoming') {
      actions = btn('btn-primary', 'open', 'Start now') + btn('btn-secondary', 'schedule', 'Reschedule') +
                btn('btn-secondary', 'unschedule', 'Cancel') + btn('btn-secondary', 'edit', 'Edit') +
                btn('btn-outline-danger', 'delete', 'Delete');
    } else if (status === 'ended') {
      actions = btn('btn-secondary', 'attendance', 'Attendance') + btn('btn-primary', 'next', 'Next class') +
                btn('btn-secondary', 'hide', 'Hide');
    } else {
      actions = btn('btn-primary', 'open', 'Start now') + btn('btn-secondary', 'schedule', 'Schedule') +
                btn('btn-secondary', 'edit', 'Edit') + btn('btn-outline-danger', 'delete', 'Delete');
    }

    return '<div class="room-list-card lc-compact-card">' +
      '<div class="room-list-header">' +
        '<div>' +
          '<div class="room-list-title">' + lrEsc(r.courseCode || '') + ' <span class="room-list-subtitle" style="font-weight:400">' + lrEsc(r.courseTitle || '') + '</span></div>' +
          (meta ? '<div class="text-muted" style="font-size:0.75rem; margin-top:2px">' + meta + '</div>' : '') +
        '</div>' +
        badge +
      '</div>' +
      '<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin:6px 0; font-size:0.8125rem; color:var(--text-muted)">' +
        '<button class="room-code" data-action="copy" data-code="' + lrEsc(r.code || '') + '" title="Tap to copy" style="border:0; cursor:pointer">' + lrEsc(r.code || '') + '</button>' +
        info +
      '</div>' +
      countdown +
      '<div class="room-list-actions" style="flex-wrap:wrap; gap:6px">' + actions + '</div>' +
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

      if (action === 'schedule' && room) {
        if (navigator.onLine === false) { Toast.error('No internet connection. Connect to schedule this class.', 3500); return; }
        self._openSchedule(room);
      }
      if (action === 'unschedule' && room) self._unschedule(room);
      if (action === 'next' && room)       self._nextClass(room, btn);
      if (action === 'hide')               self._hide(id);
      if (action === 'open') {
        if (navigator.onLine === false) { Toast.error('No internet connection. Connect before starting this class.', 3500); return; }
        window.location.href = 'broadcaster.html?id=' + encodeURIComponent(id);
      }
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
    if (room.status === 'ended' || room.status === 'live') { Toast.error('A class cannot be edited once it has started.'); return; }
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
    if (navigator.onLine === false) { Toast.error('No internet connection. Connect before editing this class.', 3500); return; }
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

  _delete: async function(room) {
    var st = this._statusOf(room);
    if (st === 'live') { Toast.error('This class is live. End it first.'); return; }
    if (st === 'ended') { Toast.error('Ended classes are kept for attendance. Use Hide instead.'); return; }
    var msg = 'Delete "' + (room.courseCode || 'this room') + '"?' +
      (st === 'upcoming' ? '\n\nStudents will be told the class is cancelled.' : '') +
      '\n\nThis cannot be undone.';
    if (!window.confirm(msg)) return;
    if (st === 'upcoming') { try { await RoomsModule.callApi('/' + encodeURIComponent(room.id) + '/unschedule', 'POST'); } catch (e) {} }
    RoomsModule.deleteRoom(room.id);
  },

  /* ---------- scheduling ---------- */

  _ensureScheduleModal: function() {
    if (document.getElementById('scheduleModal')) return;
    var self = this;
    var wrap = document.createElement('div');
    wrap.className = 'modal-overlay hidden';
    wrap.id = 'scheduleModal';
    wrap.innerHTML =
      '<div class="modal-sheet">' +
        '<div class="modal-handle"></div>' +
        '<h3 class="modal-title" id="scheduleTitle">Schedule class</h3>' +
        '<div class="flex flex-col gap-16">' +
          '<div class="form-group"><label class="form-label" for="schedWhen">Date and time</label>' +
            '<input type="datetime-local" id="schedWhen" class="form-input"></div>' +
          '<label style="display:flex; align-items:center; gap:8px; font-size:0.875rem">' +
            '<input type="checkbox" id="schedRepeat"> Repeat every week</label>' +
          '<p class="text-muted" style="font-size:0.75rem; margin:0">Students in your department are told. You will get reminders before it starts, then tap Start.</p>' +
          '<div class="flex gap-12">' +
            '<button class="btn btn-secondary flex-1" id="schedCancelBtn">Cancel</button>' +
            '<button class="btn btn-primary flex-1" id="schedSaveBtn">Save</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(wrap);
    Modal.closeOnOverlay('scheduleModal');
    document.getElementById('schedCancelBtn').addEventListener('click', function() { Modal.close('scheduleModal'); });
    document.getElementById('schedSaveBtn').addEventListener('click', function() { self._saveSchedule(); });
  },

  _localInputValue: function(ms) {
    var d = new Date(ms - new Date().getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 16);
  },

  _openSchedule: function(room) {
    this._ensureScheduleModal();
    this._scheduleId = room.id;
    var at = this._millis(room.scheduledAt);
    var input = document.getElementById('schedWhen');
    input.min = this._localInputValue(Date.now() + 5 * 60000);
    input.value = at && at > Date.now() ? this._localInputValue(at) : '';
    document.getElementById('schedRepeat').checked = !!room.repeatWeekly;
    document.getElementById('scheduleTitle').textContent = (room.scheduleStatus === 'scheduled' ? 'Reschedule ' : 'Schedule ') + (room.courseCode || 'class');
    Modal.open('scheduleModal');
  },

  _saveSchedule: async function() {
    if (navigator.onLine === false) { Toast.error('No internet connection. Connect before saving this schedule.', 3500); return; }
    var value = document.getElementById('schedWhen').value;
    if (!value) { Toast.error('Pick a date and time.'); return; }
    var when = new Date(value);
    if (isNaN(when.getTime()) || when.getTime() < Date.now() + 2 * 60000) { Toast.error('Pick a time in the future.'); return; }
    var btn = document.getElementById('schedSaveBtn');
    setLoading(btn, true);
    try {
      await RoomsModule.callApi('/' + encodeURIComponent(this._scheduleId) + '/schedule', 'POST', {
        scheduledAt: when.toISOString(),
        repeatWeekly: document.getElementById('schedRepeat').checked,
        tzOffsetMin: -new Date().getTimezoneOffset()
      });
      Modal.close('scheduleModal');
      Toast.success('Class scheduled. Students have been told.');
    } catch (e) {
      console.error('[Schedule] save failed:', e);
      Toast.error(userFriendlyError(e, 'We could not schedule this class. Please try again.'));
    } finally {
      setLoading(btn, false);
    }
  },

  _unschedule: async function(room) {
    if (!window.confirm('Cancel the schedule for "' + (room.courseCode || 'this class') + '"?\n\nStudents will be told it is cancelled.')) return;
    if (navigator.onLine === false) { Toast.error('No internet connection. Connect before cancelling this schedule.', 3500); return; }
    try {
      await RoomsModule.callApi('/' + encodeURIComponent(room.id) + '/unschedule', 'POST');
      Toast.success('Schedule cancelled.');
    } catch (e) {
      console.error('[Schedule] cancel failed:', e);
      Toast.error(userFriendlyError(e, 'We could not cancel this schedule. Please try again.'));
    }
  },

  // An ended class is final. "Next class" makes a fresh, separate one with the same details.
  _nextClass: async function(room, btn) {
    if (navigator.onLine === false) {
      Toast.error('No internet connection. Connect to create a class.', 3500);
      return;
    }
    setLoading(btn, true);
    try {
      await RoomsModule.createRoom({
        courseCode: room.courseCode, courseTitle: room.courseTitle,
        university: room.university, faculty: room.faculty, department: room.department
      });
      Toast.success('New class created. Start it or schedule it.');
      this.filter = 'idle';
      this._syncChips();
      this._render();
    } catch (e) {
      if (navigator.onLine === false || /failed to fetch|network|offline|internet/i.test((e && e.message) || '')) {
        Toast.error('No internet connection. Connect to create a class.', 3500);
      } else {
        Toast.error('Could not create the next class.');
      }
    } finally {
      setLoading(btn, false);
    }
  },

  _syncChips: function() {
    var self = this;
    var bar = document.getElementById('roomFilters');
    if (!bar) return;
    Array.prototype.forEach.call(bar.querySelectorAll('[data-filter]'), function(b) {
      b.className = 'btn btn-sm ' + (b.dataset.filter === self.filter ? 'btn-primary' : 'btn-secondary');
    });
  },

  destroy: function() {
    if (this._ticker) clearInterval(this._ticker);
    if (this._unsub) this._unsub();
    this._detachCounts();
  }
};

document.addEventListener('DOMContentLoaded', function() { LecturerRooms.init(); });
window.addEventListener('beforeunload', function() { LecturerRooms.destroy(); });
window.LecturerRooms = LecturerRooms;
