/* ============================================================
   LectureCast — student-dashboard.js (FIXED - WITH DROPDOWN FILTERS)
   Complete dashboard with working university/faculty/department dropdowns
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
  _selectedUniversity: null,
  _selectedFaculty: null,
  _selectedDepartment: null,

  init: function() {
    if (window.lcSweepStaleRooms) window.lcSweepStaleRooms();
    StudentDashboard._ensureMatricNumber();
    StudentDashboard._handleJoinParam();
    var role = _currentUser ? _currentUser.role : null;
    if (role && role !== 'student') {
      window.location.href = 'lecturer-dashboard.html';
      return;
    }

    // Start location tracking
    if (LocationService && LocationService.isSupported()) {
      LocationService.startTracking();
      console.log('[Dashboard] Location tracking started');
    }

    var self = this;
    
    // Load all the data
    this._updateHero();
    this._updateProfileFilters();
    this._setupFilterHandlers();
    this._loadEnrolledClasses();
    this._loadLiveRooms();
    this._loadStreak();
    this._bindCodeInput();
    this._bindCodeDialog();

    // Background refresh
    auth.onAuthStateChanged(function(user) {
      var uid = user ? user.uid : (_currentUser ? _currentUser.uid : null);
      
      if (uid) {
        db.collection(Collections.USERS).doc(uid).get().then(function(snap) {
          if (snap.exists) {
            var freshData = snap.data();
            if (JSON.stringify(freshData) !== JSON.stringify(_currentUser)) {
              _currentUser = freshData;
              sessionStorage.setItem('lc_demo_user', JSON.stringify(_currentUser));
              
              self._updateHero();
              self._updateProfileFilters();
              self._loadEnrolledClasses();
              self._loadLiveRooms();
              self._loadStreak();
            }
          }
        }).catch(function(err) {
          console.warn('[Dashboard] Background refresh failed:', err);
        });
      }
    });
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
   * Setup click handlers for filter dropdowns
   */
  _setupFilterHandlers: function() {
    var self = this;

    // University filter
    var univFilter = document.getElementById('filterUniversity');
    if (univFilter) {
      univFilter.onclick = function(e) {
        e.stopPropagation();
        self._showUniversityDropdown();
      };
    }

    // Faculty filter
    var facultyFilter = document.getElementById('filterFaculty');
    if (facultyFilter) {
      facultyFilter.onclick = function(e) {
        e.stopPropagation();
        if (!self._selectedUniversity) {
          Toast.warning('Please select a university first');
          return;
        }
        self._showFacultyDropdown();
      };
    }

    // Department filter
    var deptFilter = document.getElementById('filterDept');
    if (deptFilter) {
      deptFilter.onclick = function(e) {
        e.stopPropagation();
        if (!self._selectedFaculty) {
          Toast.warning('Please select a faculty first');
          return;
        }
        self._showDepartmentDropdown();
      };
    }

    // Close dropdown on outside click
    document.addEventListener('click', function() {
      self._closeDropdown();
    });
  },

  /**
   * Show university dropdown
   */
  _showUniversityDropdown: function() {
    this._closeDropdown();
    
    var container = document.getElementById('filterUniversity');
    if (!container) return;

    var universities = Object.keys(window.NIGERIA_UNIVERSITIES || {}).sort();

    var dropdown = document.createElement('div');
    dropdown.className = 'filter-dropdown';
    dropdown.id = 'filterDropdown';
    dropdown.innerHTML = universities.map(function(u) {
      return '<div class="filter-dropdown-item" onclick="StudentDashboard._selectUniversity(\'' + u.replace(/'/g, "\\'") + '\')">' + u + '</div>';
    }).join('');

    container.appendChild(dropdown);
  },

  /**
   * Select university and filter faculties
   */
  _selectUniversity: function(university) {
    this._selectedUniversity = university;
    this._selectedFaculty = null;
    this._selectedDepartment = null;

    var el = document.getElementById('filterUniversityVal');
    if (el) {
      el.textContent = university;
      el.classList.remove('placeholder');
    }

    var facultyEl = document.getElementById('filterFacultyVal');
    if (facultyEl) {
      facultyEl.textContent = 'Select Faculty';
      facultyEl.classList.add('placeholder');
    }

    var deptEl = document.getElementById('filterDeptVal');
    if (deptEl) {
      deptEl.textContent = 'Select Department';
      deptEl.classList.add('placeholder');
    }

    this._closeDropdown();
    this._loadLiveRooms(); // Reload rooms filtered by university
  },

  /**
   * Show faculty dropdown
   */
  _showFacultyDropdown: function() {
    this._closeDropdown();
    
    var container = document.getElementById('filterFaculty');
    if (!container) return;

    var univData = (window.NIGERIA_UNIVERSITIES || {})[this._selectedUniversity];
    if (!univData) return;

    var faculties = Object.keys(univData.faculties);
    if (faculties.indexOf('Faculty of Computing') === -1) faculties.push('Faculty of Computing');
    faculties.sort();

    var dropdown = document.createElement('div');
    dropdown.className = 'filter-dropdown';
    dropdown.id = 'filterDropdown';
    dropdown.innerHTML = faculties.map(function(f) {
      return '<div class="filter-dropdown-item" onclick="StudentDashboard._selectFaculty(\'' + f.replace(/'/g, "\\'") + '\')">' + f + '</div>';
    }).join('');

    container.appendChild(dropdown);
  },

  /**
   * Select faculty and filter departments
   */
  _selectFaculty: function(faculty) {
    this._selectedFaculty = faculty;
    this._selectedDepartment = null;

    var el = document.getElementById('filterFacultyVal');
    if (el) {
      el.textContent = faculty;
      el.classList.remove('placeholder');
    }

    var deptEl = document.getElementById('filterDeptVal');
    if (deptEl) {
      deptEl.textContent = 'Select Department';
      deptEl.classList.add('placeholder');
    }

    this._closeDropdown();
    this._loadLiveRooms();
  },

  /**
   * Show department dropdown
   */
  _showDepartmentDropdown: function() {
    this._closeDropdown();
    
    var container = document.getElementById('filterDept');
    if (!container) return;

    var univData = (window.NIGERIA_UNIVERSITIES || {})[this._selectedUniversity];
    if (!univData) return;

    var facultyData = univData.faculties[this._selectedFaculty];
    if (!facultyData && this._selectedFaculty === 'Faculty of Computing' && typeof COMMON_FACULTIES !== 'undefined') {
      facultyData = COMMON_FACULTIES['Faculty of Computing'];
    }
    if (!facultyData) return;

    var departments = facultyData.slice().sort();

    var dropdown = document.createElement('div');
    dropdown.className = 'filter-dropdown';
    dropdown.id = 'filterDropdown';
    dropdown.innerHTML = departments.map(function(d) {
      return '<div class="filter-dropdown-item" onclick="StudentDashboard._selectDepartment(\'' + d.replace(/'/g, "\\'") + '\')">' + d + '</div>';
    }).join('');

    container.appendChild(dropdown);
  },

  /**
   * Select department
   */
  _selectDepartment: function(department) {
    this._selectedDepartment = department;

    var el = document.getElementById('filterDeptVal');
    if (el) {
      el.textContent = department;
      el.classList.remove('placeholder');
    }

    this._closeDropdown();
    this._loadLiveRooms();
  },

  /**
   * Close any open dropdown
   */
  _closeDropdown: function() {
    var dropdown = document.getElementById('filterDropdown');
    if (dropdown) dropdown.remove();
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

    this._unsubEnrollments = db.collectionGroup('enrollments')
      .where('studentId', '==', uid)
      .where('status', '==', 'active')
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
          self._loadLiveRooms();
        }, function(err) {
          console.error('[Dashboard] Error loading enrollments:', err);
          Toast.error('Failed to load enrolled classes.');
        });
      }, function(err) {
        console.error('[Dashboard] Enrollment snapshot error:', err);
      });
  },

  /**
   * Update "Classes today" count
   */
  _updateClassesToday: function() {
    var today = new Date().toISOString().slice(0, 10);
    var today_day = new Date().toLocaleDateString('en-US', { weekday: 'short' }).toLowerCase();
    
    var classesToday = this._enrolledClasses.filter(function(e) {
      if (e.scheduleDays && e.scheduleDays.includes(today_day)) {
        return true;
      }
      return false;
    }).length;

    var el = document.getElementById('heroClassesToday');
    if (el) el.textContent = classesToday;
  },

  /**
   * Load all LIVE rooms with filters
   */
  _loadLiveRooms: function() {
    var self = this;
    if (this._unsubRooms) this._unsubRooms();

    console.log('[Dashboard] Loading live rooms...');

    var q = db.collection(Collections.ROOMS).where('status', '==', 'live');
    
    if (this._selectedUniversity) {
      q = q.where('university', '==', this._selectedUniversity);
    }
    if (this._selectedFaculty) {
      q = q.where('faculty', '==', this._selectedFaculty);
    }
    if (this._selectedDepartment) {
      q = q.where('department', '==', this._selectedDepartment);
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
   * Render all live rooms
   */
  _renderRooms: function(rooms) {
    var container = document.getElementById('availableRoomsContainer');
    var empty     = document.getElementById('availableRoomsEmpty');
    if (!container) return;

    if (!rooms.length) {
      if (empty) {
        empty.classList.remove('hidden');
        empty.querySelector('p').textContent = 'No live classes. Select filters to browse or come back later!';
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
            <button class="btn btn-primary btn-sm" onclick="StudentDashboard.askForCode('${r.id}', '${r.courseCode}', '${r.code}', ${typeof r.roomLat === 'number' ? r.roomLat : 'null'}, ${typeof r.roomLng === 'number' ? r.roomLng : 'null'})">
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

  _loadStreak: function() {
    if (!_currentUser) return;
    var el = document.getElementById('heroStreak');
    if (el) el.textContent = (_currentUser.streak || 0) + '🔥';
  },

  _bindCodeInput: function() {
    var input = document.getElementById('joinCodeInput');
    var btn = document.getElementById('joinCodeBtn');
    if (!input || !btn) return;

    btn.onclick = function() {
      var code = input.value.trim().toUpperCase();
      if (code.length !== 6) {
        Toast.error('Code must be 6 characters');
        return;
      }
      StudentDashboard._joinByCode(code);
    };

    input.onkeypress = function(e) {
      if (e.key === 'Enter') btn.click();
    };
  },

  /**
   * Arriving from the Live tab (?join=ROOM_ID): open the same room-code and location check
   * used when joining from this page, so there is only one way into a class.
   */
  _handleJoinParam: async function() {
    var roomId = new URLSearchParams(window.location.search).get('join');
    if (!roomId) return;
    try { window.history.replaceState(null, '', window.location.pathname); } catch(e) {}

    var user = auth.currentUser;
    if (!user) {
      user = await new Promise(function(resolve) {
        var off = auth.onAuthStateChanged(function(u) { off(); resolve(u); });
      });
    }
    if (!user) return;

    try {
      var snap = await db.collection(Collections.ROOMS).doc(roomId).get();
      var d = snap.exists ? snap.data() : null;
      if (!d || d.status !== 'live') {
        Toast.error('That class is no longer live.');
        return;
      }
      StudentDashboard.askForCode(
        snap.id, d.courseCode, d.code,
        typeof d.roomLat === 'number' ? d.roomLat : null,
        typeof d.roomLng === 'number' ? d.roomLng : null
      );
    } catch(e) {
      console.error('[Join] could not open class:', e);
      Toast.error('Could not open that class. Try again.');
    }
  },

  /**
   * Attendance needs a matric number. New Google signups and older accounts have none, so ask once.
   */
  _ensureMatricNumber: async function() {
    if (!_currentUser || _currentUser.role !== 'student' || _currentUser.studentId) return;

    var user = auth.currentUser;
    if (!user) {
      user = await new Promise(function(resolve) {
        var off = auth.onAuthStateChanged(function(u) { off(); resolve(u); });
      });
    }
    if (!user) return;

    try {
      var snap = await db.collection(Collections.USERS).doc(user.uid).get();
      if (snap.exists && snap.data().studentId) {
        _currentUser.studentId = snap.data().studentId;
        try { sessionStorage.setItem('lc_demo_user', JSON.stringify(_currentUser)); } catch(e) {}
        return;
      }
    } catch(e) { return; }  // offline: ask next time

    var overlay = document.createElement('div');
    overlay.id = 'matricPrompt';
    overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:9999;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:20px;';
    overlay.innerHTML =
      '<div style="background:#fff;color:#111;border-radius:16px;padding:24px;max-width:360px;width:100%;text-align:center;">' +
        '<h3 style="margin:0 0 8px;">One more thing</h3>' +
        '<p style="font-size:14px;color:#444;margin:0 0 16px;">Enter your matric number so your lecturers can record your attendance.</p>' +
        '<input id="matricPromptInput" type="text" maxlength="30" autocapitalize="characters" placeholder="e.g. 20/52HA012" style="width:100%;box-sizing:border-box;padding:12px;border:1px solid #ccc;border-radius:10px;font-size:16px;margin-bottom:8px;">' +
        '<p id="matricPromptError" style="font-size:13px;color:#b00020;margin:0 0 12px;min-height:16px;"></p>' +
        '<button id="matricPromptSave" style="width:100%;padding:12px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-size:16px;">Save</button>' +
      '</div>';
    document.body.appendChild(overlay);

    document.getElementById('matricPromptSave').onclick = async function() {
      var val = document.getElementById('matricPromptInput').value.trim().toUpperCase();
      var err = document.getElementById('matricPromptError');
      if (val.length < 3) { err.textContent = 'Please enter your matric number.'; return; }
      this.disabled = true;
      try {
        await db.collection(Collections.USERS).doc(user.uid).update({ studentId: val, updatedAt: Date.now() });
        _currentUser.studentId = val;
        try { sessionStorage.setItem('lc_demo_user', JSON.stringify(_currentUser)); } catch(e) {}
        overlay.remove();
        Toast.success('Matric number saved.');
      } catch(e) {
        this.disabled = false;
        err.textContent = 'Could not save. Check your connection and try again.';
      }
    };
  },

  _bindCodeDialog: function() {
    // Implemented elsewhere
  },

  _joinByCode: function(code) {
    var self = this;
    db.collection(Collections.ROOMS).where('code', '==', code).limit(1).get().then(function(snap) {
      if (!snap.empty) {
        var room = snap.docs[0];
        var rd = room.data();
        self.askForCode(room.id, rd.courseCode, code,
          typeof rd.roomLat === 'number' ? rd.roomLat : null,
          typeof rd.roomLng === 'number' ? rd.roomLng : null);
      } else {
        Toast.error('Room not found');
      }
    }).catch(function(err) {
      Toast.error('Error joining room: ' + err.message);
    });
  },

  /* ============================================================
   LectureCast — Join Room Handler (COMPLETE)
   Add this to your student-dashboard-FIXED.js
   ============================================================ */

// Add this function to the StudentDashboard object (around line 400):

  /**
   * Ask for code verification + location check
   */
  askForCode: function(roomId, courseCode, expectedCode, lat, lng) {
    var self = this;
    console.log('[JOIN] Starting join for room:', roomId, 'code:', expectedCode);
    
    // Show dialog to confirm
    var dialog = document.createElement('div');
    dialog.className = 'modal-overlay';
    dialog.id = 'joinRoomDialog';
    dialog.innerHTML = `
      <div class="modal-content" style="max-width: 400px;">
        <div class="modal-header">
          <h3>Join ${courseCode}</h3>
          <button class="modal-close" onclick="this.closest('.modal-overlay').remove()">×</button>
        </div>
        <div class="modal-body">
          <div style="margin-bottom: 16px;">
            <label style="display: block; font-size: 12px; color: var(--text-muted); margin-bottom: 4px;">Room Code</label>
            <input type="text" id="codeInput" placeholder="Enter code" value="${expectedCode}" maxlength="6" style="width: 100%; padding: 8px 12px; border: 1px solid var(--border); border-radius: 6px; font-size: 16px;">
          </div>
          <div id="joinStatus" style="font-size: 13px; color: var(--text-muted); margin-bottom: 16px;">
            Verifying location...
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="this.closest('.modal-overlay').remove()">Cancel</button>
          <button class="btn btn-primary" id="joinConfirmBtn">Join Class</button>
        </div>
      </div>
    `;
    document.body.appendChild(dialog);

    // If the lecturer's location was never saved for this room, skip the distance check
    // (previously this fell back to 0,0 which caused "1046km away" errors)
    var hasRoomLocation = typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng);
    if (!hasRoomLocation) {
      document.getElementById('joinStatus').innerHTML = 'ℹ️ No class location set. Distance check skipped.';
      var noLocBtn = document.getElementById('joinConfirmBtn');
      noLocBtn.onclick = function() {
        var inputCode = document.getElementById('codeInput').value.toUpperCase();
        if (inputCode !== expectedCode) { alert('Invalid code'); return; }
        self._joinRoom(roomId, courseCode);
        document.getElementById('joinRoomDialog').remove();
      };
      return;
    }

    // Get user location
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        function(position) {
          var userLat = position.coords.latitude;
          var userLng = position.coords.longitude;
          
          // Check distance (1km = ~0.009 degrees)
          var toRad = function(d) { return d * Math.PI / 180; };
          var dLat = toRad(lat - userLat), dLng = toRad(lng - userLng);
          var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(toRad(userLat)) * Math.cos(toRad(lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
          var distance = 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h)); // km (haversine)
          var statusEl = document.getElementById('joinStatus');
          var joinBtn = document.getElementById('joinConfirmBtn');
          
          console.log('[JOIN] Distance:', distance.toFixed(2), 'km');
          
          // ✅ Keep 1km geofencing
          if (distance > (typeof LocationService !== 'undefined' ? LocationService.GEOFENCE_KM : 1)) {
            statusEl.innerHTML = `❌ Too far from class (${distance.toFixed(1)}km away)`;
            joinBtn.disabled = true;
            joinBtn.style.opacity = '0.5';
            return;
          }
          
          statusEl.innerHTML = `✅ Location verified (${distance.toFixed(2)}km away)`;
          joinBtn.disabled = false;
          joinBtn.style.opacity = '1';
          
          // Setup join button click
          joinBtn.onclick = function() {
            console.log('[JOIN] Join button clicked');
            var inputCode = document.getElementById('codeInput').value.toUpperCase();
            console.log('[JOIN] Input code:', inputCode, 'Expected:', expectedCode);
            
            if (inputCode !== expectedCode) {
              alert('Invalid code');
              return;
            }
            
            console.log('[JOIN] Code valid, joining room...');
            self._joinRoom(roomId, courseCode);
            document.getElementById('joinRoomDialog').remove();
          };
        },
        function(err) {
          console.warn('[JOIN] Geolocation error:', err);
          var statusEl = document.getElementById('joinStatus');
          statusEl.innerHTML = '❌ Location is required to join this class. Turn on location, allow it for this site, then reopen this dialog.';
          var joinBtn = document.getElementById('joinConfirmBtn');
          joinBtn.disabled = true;
          joinBtn.style.opacity = '0.5';
        }
      );
    } else {
      console.warn('[JOIN] Geolocation not supported');
      var statusEl = document.getElementById('joinStatus');
      statusEl.innerHTML = '❌ This device or browser does not support location, which is required to join this class.';
      var joinBtn = document.getElementById('joinConfirmBtn');
      joinBtn.disabled = true;
      joinBtn.style.opacity = '0.5';
    }
  },

  /**
   * Actually join the room
   */
  _joinRoom: async function(roomId, courseCode) {
    var self = this;
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    console.log('[JOIN] Joining room:', roomId, 'uid:', uid);
    if (!uid) {
      alert('Error: Not logged in. Please refresh and log in again.');
      return;
    }

    Toast.info('Joining class...');
    var now = new Date();
    var studentName = _currentUser ? _currentUser.fullName : 'Student';
    var enrollment = {
      studentId: uid,
      studentName: studentName,
      status: 'active',
      joinedAt: now,
      joinedAtTimestamp: now.getTime(),
      role: 'student'
    };
    var enrollmentPath = 'rooms/' + roomId + '/enrollments/' + uid;
    var presencePath = 'rooms/' + roomId + '/students/' + uid;
    var presence = { name: studentName, joinedAt: now.getTime(), online: true, role: 'student' };

    try {
      if (window.LectureCastOffline) {
        await window.LectureCastOffline.put('enrollment', roomId + ':' + uid, enrollment, { roomId: roomId, uid: uid });
      }
      if (navigator.onLine === false) {
        if (!window.LectureCastOfflineUI) throw new Error('Offline storage unavailable');
        await window.LectureCastOfflineUI.queueFirestorePathSet(enrollmentPath, enrollment, { merge: true }, 'enrollment:' + roomId + ':' + uid);
        await window.LectureCastOfflineUI.queueRtdbSet(presencePath, presence, 'presence:' + roomId + ':' + uid);
        alert('Joined locally. Your enrollment will sync when you are online.');
      } else {
        try {
          await db.collection(Collections.ROOMS).doc(roomId).collection('enrollments').doc(uid).set(enrollment, { merge: true });
          await window.LectureCastFirebase.rtdb.ref(presencePath).set(presence);
          alert('✅ Joined successfully! Redirecting...');
        } catch (networkError) {
          if (!window.LectureCastOfflineUI) throw networkError;
          await window.LectureCastOfflineUI.queueFirestorePathSet(enrollmentPath, enrollment, { merge: true }, 'enrollment:' + roomId + ':' + uid);
          await window.LectureCastOfflineUI.queueRtdbSet(presencePath, presence, 'presence:' + roomId + ':' + uid);
          alert('Joined locally. Your enrollment will sync when you are online.');
        }
      }
      setTimeout(function() {
        window.location.href = 'listening-room.html?roomId=' + roomId;
      }, 1000);
    } catch (err) {
      console.error('[JOIN] Failed to save enrollment:', err);
      alert('❌ Could not save your enrollment on this device.');
    }
  }
};

function getGreeting() {
  var h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

// Initialize on page load
document.addEventListener('DOMContentLoaded', function() {
  StudentDashboard.init();
});
