/* ============================================================
   LectureCast — lecturer-dashboard.js
   Real Firestore room list, create room, live hero stats
   ============================================================ */

var auth = window.LectureCastFirebase.auth;
var db   = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

// ── Load demo/session user ────────────────────────────────────
var _currentUser = null;
try {
  var _raw = sessionStorage.getItem('lc_demo_user');
  if (_raw) _currentUser = JSON.parse(_raw);
} catch(e) {}

var LecturerDashboard = {
  _unsubRooms: null,

  init: function() {
    if (window.lcSweepStaleRooms) window.lcSweepStaleRooms();
    var self = this;

    // Redirect if not a lecturer
    var role = _currentUser ? _currentUser.role : null;
    if (role && role !== 'lecturer') {
      window.location.href = 'student-dashboard.html';
      return;
    }

    this._updateHero();
    this._listenRooms();
    this._bindCreateRoom();
    this._bindFilterDropdowns();
    this._setupUniversityDropdowns();
    this._warmUpLocationPermission();
  },

  /**
   * Ask for location permission as soon as the lecturer opens the dashboard,
   * not only when they hit "start broadcast". This just primes the browser
   * permission prompt early; it is NOT used as the room's geofence location —
   * a fresh reading is always taken when a broadcast actually starts, in case
   * the lecturer has moved to a different room since logging in.
   */
  _warmUpLocationPermission: function() {
    if (typeof LocationService === 'undefined' || !LocationService.isSupported()) {
      console.warn('[Location] LocationService not available for warm-up');
      return;
    }
    LocationService.getCurrentLocation().then(function(loc) {
      console.log('[Location] Warm-up permission granted:', loc.lat, loc.lng);
    }).catch(function(err) {
      console.warn('[Location] Warm-up permission not granted yet:', err.message);
      // Not fatal — we'll ask again when they actually start a broadcast.
    });
  },

  _updateHero: function() {
    var greet = getGreeting();
    var name  = _currentUser ? (_currentUser.fullName || 'Lecturer').split(' ')[0] : 'Lecturer';

    var heroEl  = document.getElementById('heroName');
    var greetEl = document.querySelector('.hero-greeting');
    if (heroEl)  heroEl.textContent  = name + ' 👋';
    if (greetEl) greetEl.textContent = greet + ',';

    // Pre-fill filter labels from profile
    if (_currentUser) {
      var setFilter = function(id, val) {
        var el = document.getElementById(id);
        if (el && val) { el.textContent = val; el.classList.remove('placeholder'); }
      };
      setFilter('filterUniversityVal', _currentUser.university);
      setFilter('filterFacultyVal',    _currentUser.faculty);
      setFilter('filterDeptVal',       _currentUser.department);
    }
  },

  _listenRooms: function() {
    var self = this;

    // Get UID from Firebase auth or session
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      // Wait for auth state
      auth.onAuthStateChanged(function(user) {
        if (user) {
          self._uid = user.uid;
          self._startRoomListener(user.uid);
        }
      });
      return;
    }
    this._startRoomListener(uid);
  },

  _startRoomListener: function(uid) {
    var self = this;
    this._unsubRooms = RoomsModule.listenLecturerRooms(uid, function(rooms) {
      var active = rooms.filter(function(r) { return r.status === 'idle' || r.status === 'live'; });
      var past   = rooms.filter(function(r) { return r.status === 'ended'; });
      self._renderActiveRooms(active);
      self._renderPastRooms(past);
      self._updateHeroStats(rooms);
    });
  },

  _renderActiveRooms: function(rooms) {
    var container = document.getElementById('activeRoomsContainer');
    var empty     = document.getElementById('activeRoomsEmpty');
    if (!container) return;

    if (!rooms.length) {
      if (empty) empty.classList.remove('hidden');
      container.querySelectorAll('.room-card').forEach(function(el) { el.remove(); });
      return;
    }
    if (empty) empty.classList.add('hidden');
    container.innerHTML = rooms.map(function(r) {
      return RoomsModule.renderActiveRoomCard(r);
    }).join('');
  },

  _renderPastRooms: function(rooms) {
    var container = document.getElementById('pastRoomsContainer');
    if (!container) return;
    container.innerHTML = rooms.slice(0, 3).map(function(r) {
      return RoomsModule.renderPastRoomCard(r);
    }).join('');
  },

  _updateHeroStats: function(rooms) {
    var live     = rooms.filter(function(r) { return r.status === 'live'; }).length;
    var students = rooms.filter(function(r) { return r.status === 'live'; })
      .reduce(function(s, r) { return s + (r.studentCount || 0); }, 0);

    var s = function(id, v) { var e = document.getElementById(id); if(e) e.textContent = v; };
    s('heroTotalLectures',  live);
    s('heroActiveStudents', students);
    s('heroTotalRooms',     rooms.length);
  },

  _setupUniversityDropdowns: function() {
    var uniSel  = document.getElementById('newUniversity');
    var facSel  = document.getElementById('newFaculty');
    var deptSel = document.getElementById('newDepartment');
    if (!uniSel) return;

    populateUniversities(uniSel);
    uniSel.addEventListener('change', function() {
      populateFaculties(uniSel.value, facSel);
      if (deptSel) { deptSel.innerHTML = '<option value="">Select department…</option>'; deptSel.disabled = true; }
    });
    if (facSel) facSel.addEventListener('change', function() {
      populateDepartments(uniSel.value, facSel.value, deptSel);
    });
  },

  _bindCreateRoom: function() {
    var self = this;

    var createBtn = document.getElementById('createRoomBtn');
    if (createBtn) createBtn.addEventListener('click', function() {
      // Show generated code preview
      var codeDisplay = document.getElementById('generatedCodeValue');
      if (codeDisplay) codeDisplay.textContent = RoomsModule._generateCode();
      Modal.open('createRoomModal');
    });

    var cancelBtn = document.getElementById('cancelCreateRoom');
    if (cancelBtn) cancelBtn.addEventListener('click', function() {
      Modal.close('createRoomModal');
    });

    var confirmBtn = document.getElementById('confirmCreateRoom');
    if (confirmBtn) confirmBtn.addEventListener('click', function() {
      self._submitCreateRoom();
    });

    Modal.closeOnOverlay('createRoomModal');
  },

  _submitCreateRoom: async function() {
    var courseCode  = (document.getElementById('newCourseCode')  || {}).value || '';
    var courseTitle = (document.getElementById('newCourseTitle') || {}).value || '';
    var university  = (document.getElementById('newUniversity')  || {}).value || '';
    var faculty     = (document.getElementById('newFaculty')     || {}).value || '';
    var department  = (document.getElementById('newDepartment')  || {}).value || '';

    courseCode  = courseCode.trim();
    courseTitle = courseTitle.trim();

    if (!courseCode)  { Toast.error('Course code is required.');      return; }
    if (!courseTitle) { Toast.error('Course title is required.');     return; }
    if (!university)  { Toast.error('Please select a university.');   return; }
    if (!faculty)     { Toast.error('Please select a faculty.');      return; }
    if (!department)  { Toast.error('Please select a department.');   return; }
    if (navigator.onLine === false) {
      Toast.error('No internet connection. Connect to create a class.', 3500);
      return;
    }

    var btn = document.getElementById('confirmCreateRoom');
    setLoading(btn, true);

    try {
      var result = await RoomsModule.createRoom({
        courseCode, courseTitle, university, faculty, department
      });
      Modal.close('createRoomModal');
      Toast.success('Room created! Code: ' + result.code);

      // Clear form
      ['newCourseCode','newCourseTitle'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.value = '';
      });
    } catch(err) {
      var message = err && err.message || '';
      if (navigator.onLine === false || /failed to fetch|network|offline|internet/i.test(message)) {
        Toast.error('No internet connection. Connect to create a class.', 3500);
      } else {
        console.error('[Rooms] create failed:', err);
        Toast.error(userFriendlyError(err, 'We could not create this class. Please check the details and try again.'));
      }
    } finally {
      setLoading(btn, false);
    }
  },

  _bindFilterDropdowns: function() {
    ['filterUniversity','filterFaculty','filterDept'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('click', function() {
        Toast.info('Filter coming soon.');
      });
    });
  },

  destroy: function() {
    if (this._unsubRooms) this._unsubRooms();
  },
};

document.addEventListener('DOMContentLoaded', function() {
  LecturerDashboard.init();
});
window.addEventListener('beforeunload', function() {
  LecturerDashboard.destroy();
});
window.LecturerDashboard = LecturerDashboard;
