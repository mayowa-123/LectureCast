/* ============================================================
   LectureCast — student-dashboard.js
   Real Firestore live room browse, join by code, hero stats
   ============================================================ */

var auth = window.LectureCastFirebase.auth;
var db   = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var _currentUser = null;
try {
  var _raw = sessionStorage.getItem('lc_demo_user');
  if (_raw) _currentUser = JSON.parse(_raw);
} catch(e) {}

var StudentDashboard = {
  _unsubRooms: null,
  filters: { university: '', faculty: '', department: '' },

  init: function() {
    var self = this;

    var role = _currentUser ? _currentUser.role : null;
    if (role && role !== 'student') {
      window.location.href = 'lecturer-dashboard.html';
      return;
    }

    this._updateHero();
    this._listenLiveRooms();
    this._bindJoinCode();
    this._bindFilters();
    this._loadStreak();
  },

  _updateHero: function() {
    var greet = getGreeting();
    var name  = _currentUser ? (_currentUser.fullName || 'Student').split(' ')[0] : 'Student';

    var heroEl  = document.getElementById('heroName');
    var greetEl = document.querySelector('.hero-greeting');
    if (heroEl)  heroEl.textContent  = name + ' 👋';
    if (greetEl) greetEl.textContent = greet + ',';

    // Pre-fill filters from profile
    if (_currentUser && _currentUser.university) {
      this.filters.university = _currentUser.university;
      this.filters.faculty    = _currentUser.faculty    || '';
      this.filters.department = _currentUser.department || '';

      var setF = function(id, val) {
        var el = document.getElementById(id);
        if (el && val) { el.textContent = val; el.classList.remove('placeholder'); }
      };
      setF('filterUniversityVal', _currentUser.university);
      setF('filterFacultyVal',    _currentUser.faculty);
      setF('filterDeptVal',       _currentUser.department);
    }
  },

  _listenLiveRooms: function() {
    var self = this;
    if (this._unsubRooms) this._unsubRooms();

    this._unsubRooms = RoomsModule.listenLiveRooms(this.filters, function(rooms) {
      self._renderRooms(rooms);
      var liveEl = document.getElementById('heroLiveNow');
      if (liveEl) liveEl.textContent = rooms.length;
    });
  },

  _renderRooms: function(rooms) {
    var container = document.getElementById('availableRoomsContainer');
    var empty     = document.getElementById('availableRoomsEmpty');
    if (!container) return;

    if (!rooms.length) {
      if (empty) empty.classList.remove('hidden');
      container.querySelectorAll('.available-room-card').forEach(function(el) { el.remove(); });
      return;
    }
    if (empty) empty.classList.add('hidden');
    container.innerHTML = rooms.map(function(r) {
      return RoomsModule.renderAvailableRoomCard(r);
    }).join('');
  },

  _bindJoinCode: function() {
    var self  = this;
    var input = document.getElementById('joinCodeInput');
    var btn   = document.getElementById('joinCodeBtn');

    if (input) {
      input.addEventListener('input', function() {
        input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      });
      input.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') self._joinByCode();
      });
    }
    if (btn) btn.addEventListener('click', function() { self._joinByCode(); });
  },

  _joinByCode: async function() {
    var input = document.getElementById('joinCodeInput');
    var code  = input ? input.value.trim().toUpperCase() : '';

    if (!code || code.length !== 6) {
      Toast.error('Please enter a valid 6-character room code.');
      return;
    }

    var btn = document.getElementById('joinCodeBtn');
    setLoading(btn, true);

    try {
      var room = await RoomsModule.findRoomByCode(code);
      if (!room) {
        Toast.error('Room not found. Check the code and try again.');
        setLoading(btn, false);
        return;
      }
      if (room.status !== 'live') {
        Toast.error('This room is not live right now.');
        setLoading(btn, false);
        return;
      }
      window.location.href = 'listening-room.html?id=' + room.id;
    } catch(err) {
      Toast.error('Could not find room.');
      setLoading(btn, false);
    }
  },

  joinRoom: async function(codeOrId) {
    if (!codeOrId) return;
    if (codeOrId.length === 6) {
      var input = document.getElementById('joinCodeInput');
      if (input) input.value = codeOrId;
      await this._joinByCode();
    } else {
      window.location.href = 'listening-room.html?id=' + codeOrId;
    }
  },

  _bindFilters: function() {
    ['filterUniversity','filterFaculty','filterDept'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', function() {
        Toast.info('Filter coming soon.');
      });
    });
  },

  _loadStreak: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;

    try {
      var snap = await db.collection(Collections.ATTENDANCE)
        .where('studentId', '==', uid)
        .orderBy('joinedAt', 'desc')
        .limit(30)
        .get();

      var days = new Set();
      snap.docs.forEach(function(d) {
        var joined = d.data().joinedAt;
        if (joined && joined.toDate) {
          days.add(joined.toDate().toISOString().slice(0, 10));
        }
      });

      var streak = 0;
      var check  = new Date();
      while (days.has(check.toISOString().slice(0, 10))) {
        streak++;
        check.setDate(check.getDate() - 1);
      }

      var streakEl = document.getElementById('heroStreak');
      if (streakEl) streakEl.textContent = streak + '🔥';

      var today = new Date().toISOString().slice(0, 10);
      var todayCount = snap.docs.filter(function(d) {
        var joined = d.data().joinedAt;
        return joined && joined.toDate && joined.toDate().toISOString().slice(0,10) === today;
      }).length;
      var classTodayEl = document.getElementById('heroClassesToday');
      if (classTodayEl) classTodayEl.textContent = todayCount;

    } catch(e) {
      console.warn('Streak load failed:', e);
    }
  },

  destroy: function() {
    if (this._unsubRooms) this._unsubRooms();
  },
};

document.addEventListener('DOMContentLoaded', function() {
  StudentDashboard.init();
});
window.addEventListener('beforeunload', function() {
  StudentDashboard.destroy();
});
window.StudentDashboard = StudentDashboard;
