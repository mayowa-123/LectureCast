/* ============================================================
   LectureCast — student-dashboard.js (WITH GEOFENCING + REAL DATA)
   Code verification + location check (1km radius)
   Real enrollment and live class data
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
  _unsubEnrollments: null,
  _selectedRoom: null,
  _enrolledClasses: [],
  _liveRooms: [],

  init: function() {
    var role = _currentUser ? _currentUser.role : null;
    if (role && role !== 'student') {
      window.location.href = 'lecturer-dashboard.html';
      return;
    }

    // Start location tracking
    if (LocationService && LocationService.isSupported()) {
      LocationService.startTracking();
      console.log('[Dashboard] Location tracking started');
    } else {
      Toast.warning('Location services not available. You may not be able to join classes.');
    }

    var self = this;
    
    // Always wait for auth state or use cached ID to fetch FRESH profile
    auth.onAuthStateChanged(function(user) {
      var uid = user ? user.uid : (_currentUser ? _currentUser.uid : null);
      
      if (uid) {
        console.log('[Dashboard] Fetching fresh profile for:', uid);
        db.collection(Collections.USERS).doc(uid).get().then(function(snap) {
          if (snap.exists) {
            _currentUser = snap.data();
            sessionStorage.setItem('lc_demo_user', JSON.stringify(_currentUser));
            console.log('[Dashboard] Profile loaded ✓', _currentUser.fullName);
            
            // Now run all dependent UI updates
            self._updateHero();
            self._updateProfileFilters();
            self._loadEnrolledClasses();
            self._loadLiveRooms();
            self._loadStreak();
          } else {
            console.warn('[Dashboard] No profile found in Firestore for UID:', uid);
            self._updateHero();
            self._loadLiveRooms();
          }
        }).catch(function(err) {
          console.error('[Dashboard] Error fetching profile:', err);
          self._updateHero();
          self._loadLiveRooms();
        });
      } else {
        console.log('[Dashboard] No user detected, redirecting...');
        window.location.href = 'login.html';
      }
    });
    this._bindCodeInput();
    this._bindCodeDialog();
  },

  _updateHero: function() {
    var greet = getGreeting();
    var name  = _currentUser ? (_currentUser.fullName || 'Student').split(' ')[0] : 'Student';

    var heroEl  = document.getElementById('heroName');
    var greetEl = document.querySelector('.hero-greeting');
    if (heroEl)  heroEl.textContent  = name + ' 👋';
    if (greetEl) greetEl.textContent = greet + ',';
  },

  _updateProfileFilters: function() {
    var p = _currentUser || {};
    var s = function(id, v) {
      var el = document.getElementById(id);
      if (el) {
        el.textContent = v || 'Select ' + id.replace('filter', '').replace('Val', '');
        if (v) el.classList.remove('placeholder');
        else el.classList.add('placeholder');
      }
    };

    s('filterUniversityVal', p.university);
    s('filterFacultyVal',    p.faculty);
    s('filterDeptVal',       p.department);
  },

  /**
   * Load student's enrolled classes
   */
  _loadEnrolledClasses: function() {
    var self = this;
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      console.log('[Dashboard] No user ID, skipping enrollment load');
      return;
    }

    if (this._unsubEnrollments) this._unsubEnrollments();

    console.log('[Dashboard] Loading enrolled classes for user:', uid);

    this._unsubEnrollments = db.collectionGroup(\'enrollments\')
      .where(\'studentId\', \'==\', uid)
      .where(\'status\', \'==\', \'active\')
      .onSnapshot(function(enrollmentSnap) {
        var self = StudentDashboard;
        var roomPromises = enrollmentSnap.docs.map(function(doc) {
          var roomRef = doc.ref.parent.parent;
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
          var enrollments = rooms.filter(r => r);

        console.log('[Dashboard] Found', enrollments.length, 'enrolled classes');
        self._enrolledClasses = enrollments;
        self._updateClassesToday();
        // Also update live rooms based on newly loaded enrollments
        self._loadLiveRooms();
      }, function(err) {
        console.error(\'[Dashboard] Error loading enrollments:\', err); // Changed to error for visibility
        Toast.error(\'Failed to load enrolled classes. Please try again.\'); // User-friendly error message
      });
  },

  /**
   * Update "Classes today" count based on enrolled classes schedule
   */
  _updateClassesToday: function() {
    var today = new Date().toISOString().slice(0, 10);
    var today_day = new Date().toLocaleDateString('en-US', { weekday: 'short' }).toLowerCase();
    
    var classesToday = this._enrolledClasses.filter(function(e) {
      var course = e;
      if (course.scheduleDays && course.scheduleDays.includes(today_day)) {
        return true;
      }
      return false;
    }).length;

    var el = document.getElementById('heroClassesToday');
    if (el) el.textContent = classesToday;
  },

  /**
   * Load all LIVE rooms
   */
  _loadLiveRooms: function() {
    var self = this;
    if (this._unsubRooms) this._unsubRooms();

    console.log('[Dashboard] Loading all live rooms...');

    var q = db.collection(Collections.ROOMS).where('status', '==', 'live');
    
    // Filter by user's profile if available
    if (_currentUser) {
      if (_currentUser.university) q = q.where('university', '==', _currentUser.university);
      // Note: Faculty and Dept filtering might require composite indexes, 
      // so we'll start with University for broad visibility and reliability.
    }

    this._unsubRooms = q.onSnapshot(function(snap) {
        var rooms = snap.docs.map(function(doc) {
          var data = doc.data();
          data.id = doc.id;
          return data;
        }).sort(function(a, b) {
          var tA = (a.startedAt && a.startedAt.toMillis) ? a.startedAt.toMillis() : 0;
          var tB = (b.startedAt && b.startedAt.toMillis) ? b.startedAt.toMillis() : 0;
          return tB - tA;
        });

        console.log('[Dashboard] Found', rooms.length, 'live rooms');
        self._liveRooms = rooms;
        self._renderRooms(rooms);
        
        var liveEl = document.getElementById('heroLiveNow');
        if (liveEl) liveEl.textContent = rooms.length;
      }, function(err) {
        console.warn('[Dashboard] Error loading rooms:', err);
      });
  },

  /**
   * Render all live rooms with JOIN button
   */
  _renderRooms: function(rooms) {
    var container = document.getElementById('availableRoomsContainer');
    var empty     = document.getElementById('availableRoomsEmpty');
    if (!container) return;

    if (!rooms.length) {
      if (empty) {
        empty.classList.remove('hidden');
        var uni = _currentUser && _currentUser.university ? ' at ' + _currentUser.university : '';
        empty.querySelector('p').textContent = 'No live classes right now' + uni + '. Come back later!';
      }
      container.querySelectorAll('[data-room-id]').forEach(function(el) { el.remove(); });
      return;
    }

    if (empty) empty.classList.add('hidden');

    container.innerHTML = rooms.map(function(r) {
      var startTime = r.startedAt && r.startedAt.toDate ? r.startedAt.toDate().toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'}) : 'Now';
      
      return `
        <div data-room-id="${r.id}" class="available-room-card">
          <div class="available-room-info">
            <div class="available-room-code-title">${r.courseCode || 'Course'}</div>
            <div class="available-room-name">${r.courseTitle || 'Untitled'}</div>
            <div class="available-room-meta">${[r.university, r.faculty, r.department].filter(Boolean).join(' · ')}</div>
            <div style="font-size:0.75rem;color:var(--text-muted);display:flex;align-items:center;gap:4px;margin-top:4px">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
              </svg>
              ${r.studentCount || 0} students online
            </div>
            <div style="font-size:0.75rem;color:var(--text-muted);display:flex;align-items:center;gap:4px;margin-top:4px">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"/>
              </svg>
              LIVE • Started ${startTime}
            </div>
          </div>
          <div class="available-room-actions">
            <span class="room-code">${r.code || ''}</span>
            <button class="btn btn-primary btn-sm" onclick="StudentDashboard.askForCode('${r.id}', '${r.courseCode}', '${r.code}', ${r.roomLat || 0}, ${r.roomLng || 0})">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
              </svg>
              Join
            </button>
          </div>
        </div>
      `;
    }).join('');
  },

  /**
   * Show code verification dialog
   */
  askForCode: function(roomId, courseCode, correctCode, roomLat, roomLng) {
    console.log('[Dashboard] Asking for code for room:', roomId);
    
    this._selectedRoom = {
      id: roomId,
      courseCode: courseCode,
      code: correctCode,
      roomLat: roomLat,
      roomLng: roomLng
    };

    var dialog = document.getElementById('codeVerifyDialog');
    if (!dialog) {
      console.error('Code dialog not found in HTML');
      Toast.error('Dialog not found');
      return;
    }

    var titleEl = dialog.querySelector('[data-dialog-room-name]');
    if (titleEl) titleEl.textContent = courseCode;

    var input = dialog.querySelector('[data-dialog-code-input]');
    if (input) input.value = '';

    dialog.classList.remove('hidden');
    dialog.style.opacity = '1';
    dialog.style.pointerEvents = 'auto';
    dialog.classList.add('active');

    setTimeout(function() {
      if (input) input.focus();
    }, 100);
  },

  /**
   * Bind code dialog buttons
   */
  _bindCodeDialog: function() {
    var self = this;
    var dialog = document.getElementById('codeVerifyDialog');
    if (!dialog) return;

    var verifyBtn = dialog.querySelector('[data-dialog-verify-btn]');
    if (verifyBtn) {
      verifyBtn.addEventListener('click', function() {
        self._verifyCodeAndLocation();
      });
    }

    var cancelBtn = dialog.querySelector('[data-dialog-cancel-btn]');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function() {
        self._closeCodeDialog();
      });
    }

    var input = dialog.querySelector('[data-dialog-code-input]');
    if (input) {
      input.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') self._verifyCodeAndLocation();
        if (e.key === 'Escape') self._closeCodeDialog();
      });
      input.addEventListener('input', function() {
        input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      });
    }

    dialog.addEventListener('click', function(e) {
      if (e.target === dialog) {
        self._closeCodeDialog();
      }
    });
  },

  /**
   * Verify code AND check location
   */
  _verifyCodeAndLocation: async function() {
    var dialog = document.getElementById('codeVerifyDialog');
    var input = dialog.querySelector('[data-dialog-code-input]');
    var enteredCode = input ? input.value.trim().toUpperCase() : '';

    if (!enteredCode) {
      Toast.error('Please enter a code');
      return;
    }

    // Step 1: Verify code
    console.log('[Verify] Checking code:', enteredCode);
    if (enteredCode !== this._selectedRoom.code) {
      console.log('[Verify] ❌ Code incorrect');
      Toast.error('Wrong code. Try again.');
      input.value = '';
      input.focus();
      return;
    }

    console.log('[Verify] ✅ Code correct!');

    // Step 2: Check location
    console.log('[Location] Checking if student within 1km...');
    
    var roomLat = this._selectedRoom.roomLat;
    var roomLng = this._selectedRoom.roomLng;

    // If room location not set, allow join (fallback)
    if (!roomLat || !roomLng) {
      console.log('[Location] Room location not set, allowing join');
      Toast.success('Code verified! Joining class...');
      setTimeout(function() {
        window.location.href = 'listening-room.html?id=' + StudentDashboard._selectedRoom.id;
      }, 500);
      return;
    }

    // Check proximity with LocationService
    var proximityResult = await LocationService.checkProximity(roomLat, roomLng, 1); // 1km

    if (proximityResult.allowed) {
      // ✅ Code correct AND within location
      console.log('[Verify] ✅ All checks passed!');
      Toast.success('Code verified! Joining class...');
      
      setTimeout(function() {
        window.location.href = 'listening-room.html?id=' + StudentDashboard._selectedRoom.id;
      }, 500);
    } else {
      // ❌ Code correct BUT too far away
      console.log('[Verify] ❌ Location check failed:', proximityResult.message);
      Toast.error(proximityResult.message);
      input.value = '';
      input.focus();
    }
  },

  /**
   * Close code dialog
   */
  _closeCodeDialog: function() {
    var dialog = document.getElementById('codeVerifyDialog');
    if (dialog) {
      dialog.classList.remove('active');
      dialog.style.opacity = '0';
      dialog.style.pointerEvents = 'none';
      dialog.classList.add('hidden');
    }
    this._selectedRoom = null;
  },

  /**
   * Bind top code entry
   */
  _bindCodeInput: function() {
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

  /**
   * Join using top code input (bypasses dialog)
   */
  _joinByCode: async function() {
    var input = document.getElementById('joinCodeInput');
    var code  = input ? input.value.trim().toUpperCase() : '';

    if (!code || code.length !== 6) {
      Toast.error('Please enter a valid 6-character code.');
      return;
    }

    var btn = document.getElementById('joinCodeBtn');
    setLoading(btn, true);

    try {
      console.log('[JoinCode] Finding room with code:', code);
      
      var room = await RoomsModule.findRoomByCode(code);
      
      if (!room) {
        Toast.error('Room code not found. Check the code and try again.');
        setLoading(btn, false);
        return;
      }

      console.log('[JoinCode] ✅ Found room:', room.id);
      Toast.success('Code found! Joining class...');
      
      input.value = '';
      setLoading(btn, false);

      setTimeout(function() {
        window.location.href = 'listening-room.html?id=' + room.id;
      }, 500);

    } catch(err) {
      console.error('[JoinCode] Error:', err);
      Toast.error('Error: ' + (err.message || 'Could not find room'));
      setLoading(btn, false);
    }
  },

  /**
   * Load attendance streak
   */
  _loadStreak: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      console.log('[Streak] No UID, skipping');
      return;
    }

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
      console.warn('[Streak] Load failed:', e);
    }
  },

  destroy: function() {
    if (this._unsubRooms) this._unsubRooms();
    if (this._unsubEnrollments) this._unsubEnrollments();
    if (LocationService) LocationService.stopTracking();
  },
};

document.addEventListener('DOMContentLoaded', function() {
  StudentDashboard.init();
});

window.addEventListener('beforeunload', function() {
  StudentDashboard.destroy();
});

window.StudentDashboard = StudentDashboard;
