/* ============================================================
   LectureCast — attendance.js
   Real Firestore attendance history for students
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

var AttendanceScreen = {
  records: [],

  init: async function() {
    await this._loadRecords();
    this._bindUI();
  },

  _loadRecords: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      console.log('[Attendance] No user ID');
      return;
    }
    try {
      var snap = await db.collection(Collections.ATTENDANCE)
        .where('studentId', '==', uid)
        .orderBy('joinedAt', 'desc')
        .limit(100)
        .get();
      this.records = snap.docs.map(function(d){ return Object.assign({ id: d.id }, d.data()); });
      console.log('[Attendance] Loaded', this.records.length, 'records');
      this._calcStats();
      this._renderList();
    } catch(e) {
      console.warn('Attendance load failed:', e);
      Toast.error('Could not load attendance. Make sure Firestore indexes are set up.');
    }
  },

  _calcStats: function() {
    var total = this.records.length;
    var hours = this.records.reduce(function(s,r){ return s + ((r.durationSeconds||0)/3600); }, 0);
    var streak = this._calcStreak();
    var now = new Date();
    var thisMonth = this.records.filter(function(r) {
      var d = r.joinedAt && r.joinedAt.toDate ? r.joinedAt.toDate() : null;
      return d && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    }).length;

    var s = function(id,v){ var e=document.getElementById(id); if(e) e.textContent=v; };
    s('statTotalClasses', total);
    s('statTotalHours',   hours.toFixed(1));
    s('statThisMonth',    thisMonth);
    s('statStreak',       streak + ' 🔥');
  },

  _calcStreak: function() {
    var days = new Set(this.records.map(function(r) {
      var d = r.joinedAt && r.joinedAt.toDate ? r.joinedAt.toDate() : null;
      return d ? d.toISOString().slice(0,10) : null;
    }).filter(Boolean));
    var streak = 0;
    var check  = new Date();
    while (days.has(check.toISOString().slice(0,10))) {
      streak++;
      check.setDate(check.getDate()-1);
    }
    return streak;
  },

  _renderList: function() {
    var container = document.getElementById('historyList');
    if (!container) return;
    if (!this.records.length) {
      container.innerHTML = '<div class="empty-state"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg><p>No attendance history yet. Join a live class to get started!</p></div>';
      return;
    }
    container.innerHTML = this.records.map(function(r) {
      var joined  = r.joinedAt && r.joinedAt.toDate ? r.joinedAt.toDate() : new Date();
      var dateStr = joined.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',weekday:'short'});
      var timeStr = joined.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});
      var durSecs = r.durationSeconds || 0;
      var dur     = durSecs >= 3600
        ? Math.floor(durSecs/3600)+'h '+Math.floor((durSecs%3600)/60)+'m'
        : Math.floor(durSecs/60)+'m';

      return '<div class="attendance-item">' +
        '<div class="attendance-item-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg></div>' +
        '<div class="attendance-item-body">' +
          '<div class="attendance-item-code">' + (r.courseCode||'N/A') + '</div>' +
          '<div class="attendance-item-name">' + (r.courseTitle||'') + '</div>' +
          '<div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:4px">' + [r.university,r.faculty,r.department].filter(Boolean).join(' · ') + '</div>' +
          '<div class="attendance-item-meta">' +
            '<div class="attendance-meta-line"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg><span>' + dateStr + ' at ' + timeStr + '</span></div>' +
            '<div class="attendance-meta-line"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg><span>Duration: ' + dur + '</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="attendance-item-action"><button class="btn btn-primary btn-sm">View Details</button></div>' +
      '</div>';
    }).join('');
  },

  _bindUI: function() {
    var dateBtn = document.getElementById('dateRangeBtn');
    if (dateBtn) dateBtn.addEventListener('click', function() { Toast.info('Date filter coming soon.'); });
  },
};

document.addEventListener('DOMContentLoaded', function() { AttendanceScreen.init(); });
window.AttendanceScreen = AttendanceScreen;
