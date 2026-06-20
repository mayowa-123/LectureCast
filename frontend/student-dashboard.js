/* ============================================================
   LectureCast — student-dashboard.js (UPDATED)
   Real Firestore live room browse + ENROLLMENT CHECK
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
    this._listenLiveEnrolledRooms(); // ✅ UPDATED: Now shows only enrolled + live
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

  _listenLiveEnrolledRooms: function() {
    var self = this;
    if (this._unsubRooms) this._unsubRooms();

    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      console.error('No user ID found');
      return;
    }

    console.log('[Dashboard] Loading enrolled classes for student:', uid);

    // Get enrolled classes + filter by live status
    var enrolledRooms = [];
    
    db.collectionGroup('enrollments')
      .where('studentId', '==', uid)
      .where('status', '==', 'active')
      .onSnapshot(function(enrollmentSnap) {
        
        // Get room details for each enrollment
        var roomPromises = enrollmentSnap.docs.map(function(doc) {
          var roomRef = doc.ref.parent.parent; // Navigate to room
          return roomRef.get().then(function(roomSnap) {
            if (roomSnap.exists) {
              var roomData = roomSnap.data();
              roomData.id = roomSnap.id;
              return roomData;
            }
            return null;
          });
        });

        Promise.all(roomPromises).then(function(rooms) {
          // Filter: only show LIVE rooms
          var liveRooms = rooms.filter(function(r) {
            return r && r.status === 'live';
          });

          console.log(`[Dashboard] Found ${liveRooms.length} live enrolled classes`);
          self._renderRooms(liveRooms);
          
          var liveEl = document.getElementById('heroLiveNow');
          if (liveEl) liveEl.textContent = liveRooms.length;
        });
      });
  },

  _renderRooms: function(rooms) {
    var container = document.getElementById('availableRoomsContainer');
    var empty     = document.getElementById('availableRoomsEmpty');
    if (!container) return;

    if (!rooms.length) {
      if (empty) {
        empty.classList.remove('hidden');
        empty.querySelector('p').textContent = 'No live classes right now. Check "My Classes" to see all your enrolled courses.';
      }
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

    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      Toast.error('Please sign in first.');
      return;
    }

    var btn = document.getElementById('joinCodeBtn');
    setLoading(btn, true);

    try {
      // ✅ NEW: Use enrollment system instead of direct join
      console.log('[Join Code] Attempting to enroll with code:', code);
      
      var result = await EnrollmentManager.enrollByCode(uid, code);
      
      if (result.success) {
        Toast.success('Enrolled successfully! Joining class...');
        setTimeout(function() {
          window.location.href = 'listening-room.html?id=' + result.roomId;
        }, 500);
      }
    } catch(err) {
      console.error('[Join Code] Error:', err);
      Toast.error(err.message || 'Could not find or join class. Check the code and try again.');
      setLoading(btn, false);
    }
  },

  joinRoom: async function(roomId) {
    if (!roomId) return;
    
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      Toast.error('Please sign in first.');
      return;
    }

    // Check enrollment before joining
    var isEnrolled = await EnrollmentManager.isEnrolled(uid, roomId);
    if (!isEnrolled) {
      Toast.error('You are not enrolled in this class.');
      return;
    }

    window.location.href = 'listening-room.html?id=' + roomId;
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
