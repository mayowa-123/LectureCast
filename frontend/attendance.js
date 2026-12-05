/* ============================================================
   LectureCast — attendance.js
   Student attendance history, all from Firestore.
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

function atEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var AttendanceScreen = {
  records: [],
  _roomCache: {},

  init: async function() {
    this._bindUI();
    var monthLabel = document.getElementById('statMonthLabel');
    if (monthLabel) monthLabel.textContent = new Date().toLocaleDateString('en-GB', { month: 'long' });
    await this._loadRecords();
  },

  _toDate: function(ts) {
    if (!ts) return null;
    if (typeof ts.toDate === 'function') return ts.toDate();
    if (ts instanceof Date) return ts;
    if (typeof ts === 'object' && typeof ts.seconds === 'number') return new Date(ts.seconds * 1000 + Math.floor((ts.nanoseconds || 0) / 1000000));
    if (typeof ts === 'object' && typeof ts._seconds === 'number') return new Date(ts._seconds * 1000 + Math.floor((ts._nanoseconds || 0) / 1000000));
    if (typeof ts === 'number') return new Date(ts < 100000000000 ? ts * 1000 : ts);
    if (typeof ts === 'string') {
      var parsed = Date.parse(ts);
      return isNaN(parsed) ? null : new Date(parsed);
    }
    return null;
  },

  _localDayKey: function(d) {
    // Local date (Nigeria is UTC+1), so a class at 00:30 counts for the right day
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  },

  _showError: function(err) {
    console.error('[Attendance] load failed:', err);
    var container = document.getElementById('historyList');
    if (!container) return;
    var msg = (err && err.message) || '';
    var needsIndex = err && (err.code === 'failed-precondition' || /index/i.test(msg));
    var link = (msg.match(/https:\/\/console\.firebase\.google\.com\S*/) || [])[0];
    container.innerHTML = needsIndex
      ? '<div class="empty-state"><p>Setup needed: this page requires a Firestore index.</p>' +
        (link ? '<p><a href="' + atEsc(link.replace(/[.,)]+$/, '')) + '" target="_blank" rel="noopener" class="text-primary font-semibold">Tap here to create it</a>, wait a minute, then reload.</p>' : '') + '</div>'
      : '<div class="empty-state"><p>Could not load your attendance. Check your connection and try again.</p></div>';
  },

  _loadRecords: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    var container = document.getElementById('historyList');
    if (!uid) {
      if (container) container.innerHTML = '<div class="empty-state"><p>Please sign in to see your attendance.</p></div>';
      return;
    }

    try {
      var snap = await db.collection(Collections.ATTENDANCE)
        .where('studentId', '==', uid)
        .get();

      // Sorted here (newest first) so no Firestore index is required
      var ms = function(r) {
        var d = AttendanceScreen._toDate(r.joinedAt);
        return d ? d.getTime() : 0;
      };
      this.records = snap.docs.map(function(d) { return Object.assign({ id: d.id }, d.data()); })
        .sort(function(a, b) { return ms(b) - ms(a); })
        .slice(0, 200);
      await this._enrichOldRecords();
      this._calcStats();
      this._renderList();
    } catch(e) {
      this._showError(e);
    }
  },

  /**
   * Records saved before course details were stored only have a roomId.
   * Fill the gaps from the room documents (one read per room).
   */
  _enrichOldRecords: async function() {
    var self = this;
    var missing = {};
    this.records.forEach(function(r) {
      if (!r.courseCode && r.roomId && !self._roomCache[r.roomId]) missing[r.roomId] = true;
    });

    await Promise.all(Object.keys(missing).map(function(roomId) {
      return db.collection(Collections.ROOMS).doc(roomId).get().then(function(snap) {
        self._roomCache[roomId] = snap.exists ? snap.data() : {};
      }).catch(function() { self._roomCache[roomId] = {}; });
    }));

    this.records.forEach(function(r) {
      if (r.courseCode) return;
      var room = self._roomCache[r.roomId] || {};
      r.courseCode   = room.courseCode;
      r.courseTitle  = room.courseTitle;
      r.lecturerName = room.lecturerName;
      r.university   = room.university;
      r.faculty      = room.faculty;
      r.department   = room.department;
    });
  },

  /** Seconds attended, or null if it can't be known. */
  _durationSeconds: function(r) {
    if (typeof r.durationSeconds === 'number' && r.durationSeconds > 0) return r.durationSeconds;
    var joined = this._toDate(r.joinedAt), left = this._toDate(r.leftAt);
    if (joined && left) return Math.max(0, Math.round((left - joined) / 1000));
    return null;
  },

  _calcStats: function() {
    var self = this;
    var total = this.records.length;
    var seconds = this.records.reduce(function(sum, r) { return sum + (self._durationSeconds(r) || 0); }, 0);

    var now = new Date();
    var thisMonth = this.records.filter(function(r) {
      var d = self._toDate(r.joinedAt);
      return d && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    }).length;

    var set = function(id, v) { var e = document.getElementById(id); if (e) e.textContent = v; };
    set('statTotalClasses', total);
    set('statTotalHours',   (seconds / 3600).toFixed(1));
    set('statThisMonth',    thisMonth);
    set('statStreak',       this._calcStreak());
  },

  /** Consecutive days with at least one class, counting back from today (or yesterday). */
  _calcStreak: function() {
    var self = this;
    var days = {};
    this.records.forEach(function(r) {
      var d = self._toDate(r.joinedAt);
      if (d) days[self._localDayKey(d)] = true;
    });

    var check = new Date();
    if (!days[this._localDayKey(check)]) check.setDate(check.getDate() - 1); // today's class may not have happened yet
    var streak = 0;
    while (days[this._localDayKey(check)]) {
      streak++;
      check.setDate(check.getDate() - 1);
    }
    return streak;
  },

  _formatDuration: function(r) {
    var secs = this._durationSeconds(r);
    if (secs === null) {
      var joined = this._toDate(r.joinedAt);
      var recent = joined && (Date.now() - joined.getTime() < 6 * 3600 * 1000);
      return (!r.leftAt && recent) ? 'In progress' : 'Not recorded';
    }
    if (secs >= 3600) return Math.floor(secs / 3600) + 'h ' + Math.floor((secs % 3600) / 60) + 'm';
    return Math.max(1, Math.floor(secs / 60)) + 'm';
  },

  _locationBadge: function(r) {
    if (r.locationVerified === true) {
      var d = (typeof r.distanceKm === 'number')
        ? ' · ' + (r.distanceKm < 1 ? Math.round(r.distanceKm * 1000) + ' m' : r.distanceKm.toFixed(1) + ' km') + ' away'
        : '';
      return '<span class="badge badge-success" style="font-size:0.6875rem">📍 Location verified' + d + '</span>';
    }
    if (r.locationVerified === false) {
      return '<span class="badge badge-muted" style="font-size:0.6875rem">Location not verified</span>';
    }
    return '';  // older records saved before location checks existed
  },

  _renderList: function() {
    var self = this;
    var container = document.getElementById('historyList');
    if (!container) return;

    var selected = (document.getElementById('dateRangeSelect') || {}).value || 'month';
    var now = new Date();
    var startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    var startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
    var endOfLastMonth = startOfMonth;
    var rows = this.records.filter(function(r) {
      var d = self._toDate(r.joinedAt);
      if (!d) return false;
      var time = d.getTime();
      if (selected === 'today') return time >= startOfToday;
      if (selected === '7') return time >= Date.now() - 7 * 86400000;
      if (selected === '30') return time >= Date.now() - 30 * 86400000;
      if (selected === 'month') return time >= startOfMonth;
      if (selected === 'last-month') return time >= startOfLastMonth && time < endOfLastMonth;
      return true;
    });

    if (!rows.length) {
      container.innerHTML = '<div class="empty-state"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg><p>' +
        (this.records.length ? 'No classes in this period.' : 'No attendance history yet. Join a live class to get started!') + '</p></div>';
      return;
    }

    container.innerHTML = rows.map(function(r) {
      var joined  = self._toDate(r.joinedAt);
      var dateStr = joined.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      var timeStr = joined.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      var meta    = [r.lecturerName, r.university, r.faculty, r.department].filter(Boolean).map(atEsc).join(' · ');
      var badge   = self._locationBadge(r);

      return '<div class="attendance-item">' +
        '<div class="attendance-item-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg></div>' +
        '<div class="attendance-item-body">' +
          '<div class="attendance-item-code">' + atEsc(r.courseCode || 'Unknown class') + '</div>' +
          '<div class="attendance-item-name">' + atEsc(r.courseTitle || '') + '</div>' +
          (meta ? '<div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:4px">' + meta + '</div>' : '') +
          '<div class="attendance-item-meta">' +
            '<div class="attendance-meta-line"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg><span>' + dateStr + ' at ' + timeStr + '</span></div>' +
            '<div class="attendance-meta-line"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg><span>Duration: ' + atEsc(self._formatDuration(r)) + '</span></div>' +
          '</div>' +
          (badge ? '<div style="margin-top:6px">' + badge + '</div>' : '') +
        '</div>' +
      '</div>';
    }).join('');
  },

  _bindUI: function() {
    var self = this;
    var select = document.getElementById('dateRangeSelect');
    if (select) select.addEventListener('change', function() { self._renderList(); });
  },
};

document.addEventListener('DOMContentLoaded', function() { AttendanceScreen.init(); });
window.AttendanceScreen = AttendanceScreen;
