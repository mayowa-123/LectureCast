/* ============================================================
   LectureCast — lecturer-attendance.js
   Lecturer view of who attended each class. Live (Firestore snapshot),
   one row per student per day, with CSV download.
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

function laEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var LecturerAttendance = {
  rooms: [],
  room: null,
  records: [],
  rows: [],            // one per student per day (after grouping)
  _userCache: {},      // studentId -> { fullName, studentId }
  _unsub: null,
  _renderToken: 0,

  /* ---------- startup ---------- */

  init: async function() {
    var list = document.getElementById('attendanceList');
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      list.innerHTML = '<div class="empty-state"><p>Please sign in to see attendance.</p></div>';
      return;
    }

    var self = this;
    document.getElementById('roomSelect').addEventListener('change', function() { self._selectRoom(this.value); });
    document.getElementById('dateSelect').addEventListener('change', function() { self._render(); });
    document.getElementById('downloadCsvBtn').addEventListener('click', function() { self._downloadCsv(); });

    try {
      var snap = await db.collection(Collections.ROOMS).where('lecturerId', '==', uid).get();
      this.rooms = snap.docs.map(function(d) { return Object.assign({ id: d.id }, d.data()); });
    } catch(e) {
      console.error('[LecturerAttendance] rooms failed:', e);
      list.innerHTML = '<div class="empty-state"><p>Could not load your classes. Check your connection and try again.</p></div>';
      return;
    }

    if (!this.rooms.length) {
      document.getElementById('roomSelect').innerHTML = '<option>No classes yet</option>';
      document.getElementById('dateSelect').innerHTML = '<option>-</option>';
      list.innerHTML = '<div class="empty-state"><p>You have not created any classes yet. Create one from the Rooms tab and attendance will show up here.</p></div>';
      return;
    }

    // Newest first (createdAt may be a Timestamp, a number, or missing)
    var t = function(r) { var c = r.createdAt; return c && c.toMillis ? c.toMillis() : (typeof c === 'number' ? c : 0); };
    this.rooms.sort(function(a, b) { return t(b) - t(a); });

    document.getElementById('roomSelect').innerHTML = this.rooms.map(function(r) {
      return '<option value="' + laEsc(r.id) + '">' + laEsc((r.courseCode || 'Class') + (r.courseTitle ? ' · ' + r.courseTitle : '')) + '</option>';
    }).join('');

    var wanted = new URLSearchParams(window.location.search).get('room');
    var first = this.rooms.some(function(r) { return r.id === wanted; }) ? wanted : this.rooms[0].id;
    document.getElementById('roomSelect').value = first;
    this._selectRoom(first);
  },

  /* ---------- live data for the selected class ---------- */

  _selectRoom: function(roomId) {
    var self = this;
    this.room = this.rooms.filter(function(r) { return r.id === roomId; })[0] || null;
    if (this._unsub) { this._unsub(); this._unsub = null; }
    this.records = [];
    document.getElementById('attendanceList').innerHTML = '<div class="empty-state"><p>Loading...</p></div>';

    // Equality filters only, so no Firestore index is needed. Sorting happens here.
    var lecturerUid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    this._unsub = db.collection(Collections.ATTENDANCE)
      .where('roomId', '==', roomId)
      .where('lecturerId', '==', lecturerUid)   // required by the security rules
      .onSnapshot(function(snap) {
        self.records = snap.docs.map(function(d) { return Object.assign({ id: d.id }, d.data()); });
        self._enrichAndRender();
      }, function(err) {
        console.error('[LecturerAttendance] attendance failed:', err);
        document.getElementById('attendanceList').innerHTML = '<div class="empty-state"><p>Could not load attendance. Check your connection and try again.</p></div>';
      });
  },

  /** Older records have no name or matric number. Look those students up once each. */
  _enrichAndRender: async function() {
    var self = this;
    var token = ++this._renderToken;
    var need = {};
    this.records.forEach(function(r) {
      if ((!r.studentName || !r.matricNumber) && r.studentId && !self._userCache[r.studentId]) need[r.studentId] = true;
    });

    await Promise.all(Object.keys(need).map(function(uid) {
      return db.collection(Collections.USERS).doc(uid).get().then(function(snap) {
        self._userCache[uid] = snap.exists ? snap.data() : {};
      }).catch(function() { self._userCache[uid] = {}; });
    }));

    if (token !== this._renderToken) return;   // a newer snapshot or class change arrived
    this._render();
  },

  /* ---------- helpers ---------- */

  _toDate: function(ts) {
    if (!ts) return null;
    if (ts.toDate) return ts.toDate();
    if (ts instanceof Date) return ts;
    if (typeof ts === 'number') return new Date(ts);
    return null;
  },

  _dayKey: function(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  },

  _dayLabel: function(key) {
    var p = key.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  },

  _seconds: function(r) {
    if (typeof r.durationSeconds === 'number' && r.durationSeconds > 0) return r.durationSeconds;
    var j = this._toDate(r.joinedAt), l = this._toDate(r.leftAt);
    return (j && l) ? Math.max(0, Math.round((l - j) / 1000)) : null;
  },

  _fmtDuration: function(secs) {
    if (secs === null || secs === undefined) return 'Not recorded';
    if (secs >= 3600) return Math.floor(secs / 3600) + 'h ' + Math.floor((secs % 3600) / 60) + 'm';
    return Math.max(1, Math.floor(secs / 60)) + 'm';
  },

  _fmtTime: function(d) {
    return d ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
  },

  /** Group raw records into one row per student per day. */
  _buildRows: function() {
    var self = this;
    var map = {};

    this.records.forEach(function(r) {
      var joined = self._toDate(r.joinedAt);
      if (!joined) return;                       // server timestamp not resolved yet
      var day = self._dayKey(joined);
      var key = day + '|' + r.studentId;
      var u = self._userCache[r.studentId] || {};

      var row = map[key];
      if (!row) {
        row = map[key] = {
          day: day, studentId: r.studentId,
          name: r.studentName || u.fullName || 'Unknown student',
          matric: r.matricNumber || u.studentId || '',
          firstJoin: joined, lastLeft: null, inClass: false,
          seconds: 0, anySeconds: false,
          verified: null, distanceKm: null
        };
      }
      if (!row.matric && (r.matricNumber || u.studentId)) row.matric = r.matricNumber || u.studentId;
      if (joined < row.firstJoin) row.firstJoin = joined;

      var left = self._toDate(r.leftAt);
      if (left) { if (!row.lastLeft || left > row.lastLeft) row.lastLeft = left; }
      else if (Date.now() - joined.getTime() < 6 * 3600 * 1000) row.inClass = true;   // still in the room

      var secs = self._seconds(r);
      if (secs !== null) { row.seconds += secs; row.anySeconds = true; }

      if (r.locationVerified === false) row.verified = false;
      else if (r.locationVerified === true && row.verified !== false) row.verified = true;
      if (typeof r.distanceKm === 'number' && row.distanceKm === null) row.distanceKm = r.distanceKm;
    });

    var rows = Object.keys(map).map(function(k) { return map[k]; });
    rows.sort(function(a, b) {
      if (a.day !== b.day) return a.day < b.day ? 1 : -1;      // newest day first
      return a.name.localeCompare(b.name);
    });
    return rows;
  },

  /* ---------- rendering ---------- */

  _render: function() {
    var self = this;
    var list = document.getElementById('attendanceList');
    var dateSel = document.getElementById('dateSelect');
    var csvBtn = document.getElementById('downloadCsvBtn');
    var summary = document.getElementById('attSummary');

    this.rows = this._buildRows();

    // Date picker: keep the lecturer's choice if it still exists
    var previous = dateSel.value;
    var days = {};
    this.rows.forEach(function(r) { days[r.day] = (days[r.day] || 0) + 1; });
    var dayKeys = Object.keys(days).sort().reverse();
    dateSel.innerHTML = '<option value="all">All dates (' + this.rows.length + ' attendances)</option>' +
      dayKeys.map(function(k) { return '<option value="' + k + '">' + laEsc(self._dayLabel(k)) + ' (' + days[k] + ')</option>'; }).join('');
    dateSel.value = (previous === 'all' || days[previous]) ? previous : 'all';

    var chosen = dateSel.value;
    var shown = chosen === 'all' ? this.rows : this.rows.filter(function(r) { return r.day === chosen; });
    this._shown = shown;

    var unique = {};
    shown.forEach(function(r) { unique[r.studentId] = true; });
    summary.textContent = shown.length
      ? Object.keys(unique).length + ' student' + (Object.keys(unique).length === 1 ? '' : 's') + (chosen === 'all' ? ' · ' + dayKeys.length + ' day' + (dayKeys.length === 1 ? '' : 's') : '')
      : '';
    csvBtn.style.display = shown.length ? '' : 'none';

    if (!shown.length) {
      list.innerHTML = '<div class="empty-state"><p>No students have attended this class yet.</p></div>';
      return;
    }

    list.innerHTML = shown.map(function(r) {
      var time = self._fmtTime(r.firstJoin) + ' – ' + (r.inClass ? 'now' : (r.lastLeft ? self._fmtTime(r.lastLeft) : 'not recorded'));
      var status = r.inClass
        ? '<span class="badge badge-success" style="font-size:0.6875rem"><span class="dot dot-success" style="width:6px; height:6px"></span>In class now</span>'
        : '';
      var loc = '';
      if (r.verified === true) {
        var d = (typeof r.distanceKm === 'number') ? ' · ' + (r.distanceKm < 1 ? Math.round(r.distanceKm * 1000) + ' m' : r.distanceKm.toFixed(1) + ' km') : '';
        loc = '<span class="badge badge-success" style="font-size:0.6875rem">📍 Verified' + d + '</span>';
      } else if (r.verified === false) {
        loc = '<span class="badge badge-muted" style="font-size:0.6875rem">Location not verified</span>';
      }

      return '<div class="attendance-item">' +
        '<div class="attendance-item-body">' +
          '<div class="attendance-item-code">' + laEsc(r.name) + '</div>' +
          '<div class="attendance-item-name">' + (r.matric ? 'Matric: ' + laEsc(r.matric) : '<span class="text-muted">No matric number</span>') + '</div>' +
          '<div class="attendance-item-meta">' +
            (chosen === 'all' ? '<div class="attendance-meta-line"><span>' + laEsc(self._dayLabel(r.day)) + '</span></div>' : '') +
            '<div class="attendance-meta-line"><span>' + laEsc(time) + '</span></div>' +
            '<div class="attendance-meta-line"><span>Stayed: ' + laEsc(self._fmtDuration(r.anySeconds ? r.seconds : null)) + '</span></div>' +
          '</div>' +
          ((status || loc) ? '<div style="margin-top:6px; display:flex; gap:6px; flex-wrap:wrap">' + status + loc + '</div>' : '') +
        '</div>' +
      '</div>';
    }).join('');
  },

  /* ---------- CSV ---------- */

  _csvCell: function(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;      // stop spreadsheet formula injection
    return '"' + s.replace(/"/g, '""') + '"';
  },

  _downloadCsv: function() {
    var self = this;
    var rows = this._shown || [];
    if (!rows.length || !this.room) return;

    var header = ['Full Name', 'Matric Number', 'Course Code', 'Course Title', 'Date', 'Time In', 'Time Out', 'Minutes Attended', 'Location Verified', 'Distance (m)'];
    var lines = [header.map(this._csvCell).join(',')];

    rows.forEach(function(r) {
      lines.push([
        r.name,
        r.matric,
        self.room.courseCode || '',
        self.room.courseTitle || '',
        self._dayLabel(r.day),
        self._fmtTime(r.firstJoin),
        r.inClass ? 'In class' : (r.lastLeft ? self._fmtTime(r.lastLeft) : ''),
        r.anySeconds ? Math.round(r.seconds / 60) : '',
        r.verified === true ? 'Yes' : (r.verified === false ? 'No' : ''),
        typeof r.distanceKm === 'number' ? Math.round(r.distanceKm * 1000) : ''
      ].map(self._csvCell).join(','));
    });

    var chosen = document.getElementById('dateSelect').value;
    var name = 'attendance_' + (this.room.courseCode || 'class') + '_' + (chosen === 'all' ? 'all-dates' : chosen);
    name = name.replace(/[^A-Za-z0-9_\-]+/g, '-') + '.csv';

    // BOM so Excel reads names with accents correctly
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function() { URL.revokeObjectURL(url); }, 2000);
    Toast.success('Downloaded ' + name);
  },

  destroy: function() { if (this._unsub) this._unsub(); }
};

document.addEventListener('DOMContentLoaded', function() { LecturerAttendance.init(); });
window.addEventListener('beforeunload', function() { LecturerAttendance.destroy(); });
window.LecturerAttendance = LecturerAttendance;
