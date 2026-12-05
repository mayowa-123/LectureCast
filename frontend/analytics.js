/* ============================================================
   LectureCast — analytics.js
   Lecturer analytics computed from real attendance records,
   enrollments and rooms. No placeholder numbers.

   A "class" below means one room on one calendar day.
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

function anEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var AnalyticsScreen = {
  rooms: [],
  _att: {},        // roomId -> attendance records
  _enrolled: {},   // roomId -> [studentId]
  _users: {},      // uid -> profile

  init: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    var bars = document.getElementById('anBars');
    if (!uid) {
      bars.innerHTML = '<div class="empty-state"><p>Please sign in to see analytics.</p></div>';
      return;
    }

    var self = this;
    document.getElementById('anRoom').addEventListener('change', function() { self._refresh(); });
    document.getElementById('anPeriod').addEventListener('change', function() { self._refresh(); });

    try {
      var snap = await db.collection(Collections.ROOMS).where('lecturerId', '==', uid).get();
      this.rooms = snap.docs.map(function(d) { return Object.assign({ id: d.id }, d.data()); })
        .sort(function(a, b) { return (a.courseCode || '').localeCompare(b.courseCode || ''); });
    } catch(e) {
      console.error('[Analytics] rooms failed:', e);
      bars.innerHTML = '<div class="empty-state"><p>Could not load your classes. Check your connection and try again.</p></div>';
      return;
    }

    if (!this.rooms.length) {
      document.getElementById('anRoom').innerHTML = '<option>No classes yet</option>';
      bars.innerHTML = '<div class="empty-state"><p>No classes yet. Create a room and hold a class to see analytics.</p></div>';
      document.getElementById('anDetail').innerHTML = '';
      return;
    }

    document.getElementById('anRoom').innerHTML = '<option value="all">All classes</option>' +
      this.rooms.map(function(r) {
        return '<option value="' + anEsc(r.id) + '">' + anEsc((r.courseCode || 'Class') + (r.courseTitle ? ' · ' + r.courseTitle : '')) + '</option>';
      }).join('');

    this._refresh();
  },

  /* ---------- loading ---------- */

  _loadRoom: async function(roomId) {
    var self = this;
    if (!this._att[roomId]) {
      var an_uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
      var a = await db.collection(Collections.ATTENDANCE).where('roomId', '==', roomId).where('lecturerId', '==', an_uid).get();
      this._att[roomId] = a.docs.map(function(d) { return d.data(); });
    }
    if (!this._enrolled[roomId]) {
      var e = await db.collection(Collections.ROOMS).doc(roomId).collection('enrollments').where('status', '==', 'active').get();
      this._enrolled[roomId] = e.docs.map(function(d) { return d.id; });
    }
  },

  _loadUsers: async function(uids) {
    var self = this;
    var need = uids.filter(function(u) { return u && !self._users[u]; });
    await Promise.all(need.map(function(u) {
      return db.collection(Collections.USERS).doc(u).get().then(function(s) {
        self._users[u] = s.exists ? s.data() : {};
      }).catch(function() { self._users[u] = {}; });
    }));
  },

  /* ---------- helpers ---------- */

  _toDate: function(ts) {
    if (!ts) return null;
    if (ts.toDate) return ts.toDate();
    if (typeof ts === 'number') return new Date(ts);
    return null;
  },

  _dayKey: function(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  },

  _seconds: function(r) {
    if (typeof r.durationSeconds === 'number' && r.durationSeconds > 0) return r.durationSeconds;
    var j = this._toDate(r.joinedAt), l = this._toDate(r.leftAt);
    return (j && l) ? Math.max(0, Math.round((l - j) / 1000)) : null;
  },

  _set: function(id, v) { var e = document.getElementById(id); if (e) e.textContent = v; },

  /* ---------- compute + render ---------- */

  _refresh: async function() {
    var self = this;
    var selected = document.getElementById('anRoom').value;
    var period = document.getElementById('anPeriod').value;
    var bars = document.getElementById('anBars');
    bars.innerHTML = '<div class="empty-state"><p>Loading...</p></div>';

    var rooms = selected === 'all' ? this.rooms : this.rooms.filter(function(r) { return r.id === selected; });

    try {
      await Promise.all(rooms.map(function(r) { return self._loadRoom(r.id); }));
    } catch(e) {
      console.error('[Analytics] load failed:', e);
      bars.innerHTML = '<div class="empty-state"><p>Could not load attendance. Check your connection and try again.</p></div>';
      return;
    }

    var now = new Date();
    var startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    var startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
    var endOfLastMonth = startOfMonth;
    var cutoff = period === 'all' ? 0
      : period === 'today' ? startOfToday
      : period === 'month' ? startOfMonth
      : period === 'last-month' ? startOfLastMonth
      : Date.now() - parseInt(period, 10) * 86400000;

    // Build "classes" (room + day) with who came
    var sessions = {};      // key -> { roomId, day, students: {uid: seconds|null} }
    var records = [];
    rooms.forEach(function(room) {
      (self._att[room.id] || []).forEach(function(r) {
        var j = self._toDate(r.joinedAt);
        if (!j || j.getTime() < cutoff || (period === 'last-month' && j.getTime() >= endOfLastMonth)) return;
        records.push(r);
        var day = self._dayKey(j);
        var key = room.id + '|' + day;
        var s = sessions[key] || (sessions[key] = { roomId: room.id, day: day, students: {} });
        var secs = self._seconds(r);
        var prev = s.students[r.studentId];
        s.students[r.studentId] = (secs === null && prev === undefined) ? null : ((prev || 0) + (secs || 0));
      });
    });

    var list = Object.keys(sessions).map(function(k) { return sessions[k]; });
    var enrolledCount = function(roomId) { return (self._enrolled[roomId] || []).length; };

    // --- KPIs ---
    var counts = list.map(function(s) { return Object.keys(s.students).length; });
    var uniq = {};
    records.forEach(function(r) { uniq[r.studentId] = true; });

    var stays = [];
    list.forEach(function(s) {
      Object.keys(s.students).forEach(function(u) { if (s.students[u] !== null) stays.push(s.students[u]); });
    });

    var rates = list.filter(function(s) { return enrolledCount(s.roomId) > 0; }).map(function(s) {
      return Math.min(1, Object.keys(s.students).length / enrolledCount(s.roomId));
    });

    var known = records.filter(function(r) { return r.locationVerified === true || r.locationVerified === false; });
    var verified = known.filter(function(r) { return r.locationVerified === true; }).length;

    var mean = function(a) { return a.length ? a.reduce(function(x, y) { return x + y; }, 0) / a.length : null; };

    this._set('anSessions', list.length);
    this._set('anReached',  Object.keys(uniq).length);
    this._set('anAvg',      counts.length ? Math.round(mean(counts)) : '–');
    this._set('anStay',     stays.length ? Math.max(1, Math.round(mean(stays) / 60)) + ' min' : '–');
    this._set('anRate',     rates.length ? Math.round(mean(rates) * 100) + '%' : '–');
    this._set('anVerified', known.length ? Math.round(verified / known.length * 100) + '%' : '–');

    this._renderBars(list);
    if (selected === 'all') this._renderClassTable(rooms, list, enrolledCount);
    else await this._renderStudents(rooms[0], list);
  },

  _renderBars: function(list) {
    var bars = document.getElementById('anBars');
    if (!list.length) {
      bars.innerHTML = '<div class="empty-state"><p>No attendance in this period yet.</p></div>';
      return;
    }

    var byDay = {};
    list.forEach(function(s) { byDay[s.day] = (byDay[s.day] || 0) + Object.keys(s.students).length; });
    var days = Object.keys(byDay).sort().slice(-14);
    var max = Math.max.apply(null, days.map(function(d) { return byDay[d]; })) || 1;

    bars.innerHTML = '<div style="display:flex; align-items:flex-end; gap:8px; height:150px; overflow-x:auto; padding-top:8px">' +
      days.map(function(d) {
        var h = Math.max(4, Math.round(byDay[d] / max * 100));
        var p = d.split('-');
        var label = new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
        return '<div style="flex:1 0 34px; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; height:100%">' +
          '<div style="font-size:0.6875rem; font-weight:700; margin-bottom:2px">' + byDay[d] + '</div>' +
          '<div style="width:100%; max-width:36px; height:' + h + '%; background:var(--primary); border-radius:6px 6px 0 0"></div>' +
          '<div style="font-size:0.625rem; color:var(--text-muted); margin-top:4px; white-space:nowrap">' + anEsc(label) + '</div>' +
        '</div>';
      }).join('') + '</div>';
  },

  _renderClassTable: function(rooms, list, enrolledCount) {
    document.getElementById('anDetailTitle').textContent = 'By Class';
    var detail = document.getElementById('anDetail');

    var rows = rooms.map(function(room) {
      var mine = list.filter(function(s) { return s.roomId === room.id; });
      var counts = mine.map(function(s) { return Object.keys(s.students).length; });
      var uniq = {};
      mine.forEach(function(s) { Object.keys(s.students).forEach(function(u) { uniq[u] = true; }); });
      var enrolled = enrolledCount(room.id);
      var avg = counts.length ? Math.round(counts.reduce(function(a, b) { return a + b; }, 0) / counts.length) : 0;
      return { room: room, sessions: mine.length, avg: avg, unique: Object.keys(uniq).length, enrolled: enrolled };
    }).filter(function(r) { return r.sessions > 0 || r.enrolled > 0; })
      .sort(function(a, b) { return b.sessions - a.sessions; });

    if (!rows.length) { detail.innerHTML = '<div class="empty-state"><p>No attendance in this period yet.</p></div>'; return; }

    detail.innerHTML = rows.map(function(r) {
      var rate = (r.enrolled > 0 && r.sessions > 0) ? Math.min(100, Math.round(r.avg / r.enrolled * 100)) + '%' : '–';
      return '<div class="attendance-item"><div class="attendance-item-body">' +
        '<div class="attendance-item-code">' + anEsc(r.room.courseCode || '') + '</div>' +
        '<div class="attendance-item-name">' + anEsc(r.room.courseTitle || '') + '</div>' +
        '<div class="text-muted" style="font-size:0.75rem">' + r.sessions + ' class' + (r.sessions === 1 ? '' : 'es') +
          ' · avg ' + r.avg + ' students · ' + r.unique + ' unique · ' + r.enrolled + ' enrolled · rate ' + rate + '</div>' +
      '</div></div>';
    }).join('');
  },

  _renderStudents: async function(room, list) {
    document.getElementById('anDetailTitle').textContent = 'Attendance by Student (lowest first)';
    var detail = document.getElementById('anDetail');
    var total = list.length;

    if (!total) { detail.innerHTML = '<div class="empty-state"><p>No classes held in this period yet.</p></div>'; return; }

    // who attended how many classes
    var perStudent = {};
    list.forEach(function(s) {
      Object.keys(s.students).forEach(function(u) { perStudent[u] = (perStudent[u] || 0) + 1; });
    });
    var enrolled = this._enrolled[room.id] || [];
    enrolled.forEach(function(u) { if (perStudent[u] === undefined) perStudent[u] = 0; });   // enrolled but never came

    // prefer the name/matric saved on attendance records, else look the student up
    var fromRecords = {};
    (this._att[room.id] || []).forEach(function(r) {
      if (r.studentName || r.matricNumber) fromRecords[r.studentId] = { name: r.studentName, matric: r.matricNumber };
    });
    var uids = Object.keys(perStudent);
    await this._loadUsers(uids.filter(function(u) { return !(fromRecords[u] && fromRecords[u].name && fromRecords[u].matric); }));

    var self = this;
    var rows = uids.map(function(u) {
      var rec = fromRecords[u] || {};
      var prof = self._users[u] || {};
      return {
        name: rec.name || prof.fullName || 'Unknown student',
        matric: rec.matric || prof.studentId || '',
        attended: perStudent[u],
        pct: Math.round(perStudent[u] / total * 100)
      };
    }).sort(function(a, b) { return (a.pct - b.pct) || a.name.localeCompare(b.name); });

    detail.innerHTML = rows.map(function(r) {
      var cls = r.pct >= 75 ? 'badge-success' : 'badge-muted';
      var color = r.pct >= 75 ? '' : (r.pct >= 50 ? ' style="background:#fef3c7; color:#92400e"' : ' style="background:#fee2e2; color:#991b1b"');
      return '<div class="attendance-item" style="align-items:center"><div class="attendance-item-body">' +
        '<div class="attendance-item-code">' + anEsc(r.name) + '</div>' +
        '<div class="attendance-item-name">' + (r.matric ? 'Matric: ' + anEsc(r.matric) : '<span class="text-muted">No matric number</span>') + '</div>' +
        '<div class="text-muted" style="font-size:0.75rem">' + r.attended + ' of ' + total + ' class' + (total === 1 ? '' : 'es') + '</div>' +
      '</div><span class="badge ' + cls + '"' + color + '>' + r.pct + '%</span></div>';
    }).join('');
  }
};

document.addEventListener('DOMContentLoaded', function() { AnalyticsScreen.init(); });
window.AnalyticsScreen = AnalyticsScreen;
