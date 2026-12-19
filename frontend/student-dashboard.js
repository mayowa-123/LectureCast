/* ============================================================
   LectureCast — student-dashboard.js
   Student home: live classes of the student's own university / faculty / department,
   join any other class by room code.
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
  _liveRoomsProvisional: false,
  _roomsServerSnapshotSeen: false,
  _roomsLoadError: false,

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

    // Paint the last known state immediately. Firestore listeners then merge
    // server changes without making reconnect feel like a cold start.
    var cacheUid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (window.LectureCastOfflineUI && cacheUid) {
      window.LectureCastOfflineUI.getPageCache('student-dashboard:enrolled:' + cacheUid).then(function(cached) {
        if (!cached || !Array.isArray(cached.rooms)) return;
        self._enrolledClasses = cached.rooms;
        self._updateClassesToday();
      }).catch(function() {});
      window.LectureCastOfflineUI.getPageCache('student-dashboard:live:' + cacheUid).then(function(cached) {
        if (!cached || !Array.isArray(cached.rooms) || self._roomsServerSnapshotSeen) return;
        self._liveRooms = cached.rooms;
        self._liveRoomsProvisional = true;
        self._renderRooms(cached.rooms);
        var liveEl = document.getElementById('heroLiveNow');
        if (liveEl) liveEl.textContent = cached.rooms.length;
      }).catch(function() {});
    }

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
        el.textContent = v || 'Not set';
        if (v) el.classList.remove('placeholder');
        else el.classList.add('placeholder');
      }
    };

    s('filterUniversityVal', p.university);
    s('filterFacultyVal',    p.faculty);
    s('filterDeptVal',       p.department);
  },

  /**
   * The three boxes only DISPLAY the student's own university, faculty and department.
   * They are not dropdowns: a student cannot switch to another department. To see a class from
   * another faculty or department, the student types its room code instead. If their details are
   * wrong, they send a report and the admin changes them.
   */
  _setupFilterHandlers: function() {
    ['filterUniversity', 'filterFaculty', 'filterDept'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.classList.add('filter-item-static');
    });
  },

  /** The student's own university + faculty + department, or null if any of them is missing. */
  _scope: function() {
    var p = _currentUser || {};
    return (p.university && p.faculty && p.department)
      ? { university: p.university, faculty: p.faculty, department: p.department }
      : null;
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
        var previous = self._enrollmentIds || {};
        var current = {};
        enrollmentSnap.docs.forEach(function(doc) { current[doc.id] = doc; });
        var changes = enrollmentSnap.docChanges();
        var changed = changes.filter(function(change) {
          return change.type === 'added' || change.type === 'modified';
        }).map(function(change) { return change.doc; });
        var removed = changes.filter(function(change) { return change.type === 'removed'; })
          .map(function(change) { return change.doc.id; });
        if (!self._enrollmentIds || (!changed.length && !removed.length && Object.keys(previous).length !== enrollmentSnap.docs.length)) {
          changed = enrollmentSnap.docs;
        }
        self._enrollmentIds = current;
        var known = self._enrolledClasses || [];
        var roomPromises = changed.map(function(doc) {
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
          var byId = {};
          known.forEach(function(r) { if (r && r.id) byId[r.id] = r; });
          rooms.filter(function(r) { return r; }).forEach(function(r) { byId[r.id] = r; });
          removed.forEach(function(enrollmentId) {
            var doc = previous[enrollmentId];
            if (doc && doc.ref && doc.ref.parent && doc.ref.parent.parent) delete byId[doc.ref.parent.parent.id];
          });
          var enrollments = Object.keys(byId).map(function(id) { return byId[id]; });
          console.log('[Dashboard] Found', enrollments.length, 'enrolled classes');
          self._enrolledClasses = enrollments;
          self._updateClassesToday();
          if (window.LectureCastOfflineUI) window.LectureCastOfflineUI.cachePage('student-dashboard:enrolled:' + uid, { rooms: enrollments }).catch(function() {});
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

    // A student SEES only the live classes of their own university, faculty and department.
    // A class from anywhere else is joined by typing its room code.
    var scope = this._scope();
    if (!scope) {
      this._liveRooms = [];
      this._renderRooms([], 'Your university, faculty and department are not set on your account yet. You can still join any class with its room code. To fix your details, send us a report from Profile.');
      var none = document.getElementById('heroLiveNow');
      if (none) none.textContent = 0;
      return;
    }
    var q = db.collection(Collections.ROOMS).where('status', '==', 'live')
      .where('university', '==', scope.university)
      .where('faculty',    '==', scope.faculty)
      .where('department', '==', scope.department);

    this._roomsServerSnapshotSeen = false;
    this._unsubRooms = q.onSnapshot(function(snap) {
      var hasCacheMetadata = snap.metadata && typeof snap.metadata.fromCache === 'boolean';
      var serverBacked = hasCacheMetadata ? !snap.metadata.fromCache : !self._roomsSnapshotSeen;
      // A server-backed snapshot is authoritative, including an empty result.
      // Before that point retain locally cached cards but mark them provisional.
      var rooms = snap.docs.map(function(doc) { return Object.assign({ id: doc.id }, doc.data()); });
      if (!serverBacked) self._liveRoomsProvisional = true;
      if (!serverBacked && self._liveRoomsProvisional) {
        var byId = {};
        self._liveRooms.forEach(function(room) { if (room && room.id) byId[room.id] = room; });
        rooms.forEach(function(room) { byId[room.id] = room; });
        rooms = Object.keys(byId).map(function(id) { return byId[id]; });
      }
      if (serverBacked) {
        self._roomsServerSnapshotSeen = true;
        self._liveRoomsProvisional = false;
      }
      self._roomsLoadError = false;
      self._roomsSnapshotSeen = true;
      rooms.sort(function(a, b) {
        var tA = (a.startedAt && a.startedAt.toMillis) ? a.startedAt.toMillis() : 0;
        var tB = (b.startedAt && b.startedAt.toMillis) ? b.startedAt.toMillis() : 0;
        return tB - tA;
      });

      console.log('[Dashboard] Found', rooms.length, 'live rooms');
      self._liveRooms = rooms;
      self._renderRooms(rooms);
      
      var liveEl = document.getElementById('heroLiveNow');
      if (liveEl) liveEl.textContent = rooms.length;
      if (serverBacked && window.LectureCastOfflineUI) window.LectureCastOfflineUI.cachePage('student-dashboard:live:' + ((auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid)), { rooms: rooms }).catch(function() {});
    }, function(err) {
      console.warn('[Dashboard] Error loading rooms:', err);
      self._roomsLoadError = true;
      self._liveRoomsProvisional = true;
      self._renderRooms(self._liveRooms || []);
    });
  },

  /**
   * Render all live rooms
   */
  _renderRooms: function(rooms, emptyMessage) {
    var container = document.getElementById('availableRoomsContainer');
    var empty     = document.getElementById('availableRoomsEmpty');
    if (!container) return;

    if (!rooms.length) {
      if (empty) {
        empty.classList.remove('hidden');
        empty.querySelector('p').textContent = this._roomsLoadError
          ? (navigator.onLine === false ? 'You’re offline. No saved live classes are available on this device.' : 'Couldn’t load live classes. Check your connection and try again.')
          : this._liveRoomsProvisional
          ? (navigator.onLine === false
              ? 'You’re offline. No saved live classes are available on this device.'
              : 'Checking for live classes…')
          : (emptyMessage || 'No live classes for your department right now. Is your class from another faculty or department? Join it with its room code above.');
      }
      container.querySelectorAll('[data-room-id]').forEach(function(el) { el.remove(); });
      return;
    }

    if (empty) empty.classList.add('hidden');

    container.innerHTML = (this._liveRoomsProvisional ? '<div class="empty-state" role="status"><p>' + (this._roomsLoadError ? (navigator.onLine === false ? 'You’re offline. Showing saved live classes, which may be out of date.' : 'Couldn’t refresh live classes. Showing saved data, which may be out of date.') : (navigator.onLine === false ? 'Showing saved live classes. This list may be out of date.' : 'Checking for updates to saved live classes…')) + '</p></div>' : '') + rooms.map(function(r) {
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
            <button class="btn btn-primary btn-sm" onclick="StudentDashboard.askForCode('${r.id}', '${r.courseCode}', '${r.code}', ${typeof r.roomLat === 'number' ? r.roomLat : 'null'}, ${typeof r.roomLng === 'number' ? r.roomLng : 'null'}, ${Number(r.geofenceRadiusKm || 1)})">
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
    var joinParams = new URLSearchParams(window.location.search);
    var roomId = joinParams.get('join');
    var expectedCode = String(joinParams.get('joinCode') || '').trim().toUpperCase();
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
      if (!d || d.status !== 'live' || (expectedCode && String(d.code || '').toUpperCase() !== expectedCode)) {
        Toast.error('That class is no longer live.');
        return;
      }
      StudentDashboard.askForCode(
        snap.id, d.courseCode, expectedCode || d.code,
        typeof d.roomLat === 'number' ? d.roomLat : null,
        typeof d.roomLng === 'number' ? d.roomLng : null, Number(d.geofenceRadiusKm || 1)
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
          typeof rd.roomLng === 'number' ? rd.roomLng : null, Number(rd.geofenceRadiusKm || 1));
      } else {
        Toast.error('Room not found');
      }
    }).catch(function(err) {
      console.error('[Join] room lookup failed:', err);
      Toast.error(userFriendlyError(err, 'We could not find or join that class. Please check the code and try again.'));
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
  askForCode: function(roomId, courseCode, expectedCode, lat, lng, radiusKm) {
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

    // Use the shared location service so the verified coordinates are
    // cached for the classroom page and the same accuracy policy is applied.
    if (typeof LocationService !== 'undefined' && LocationService.isSupported()) {
      var statusEl = document.getElementById('joinStatus');
      var joinBtn = document.getElementById('joinConfirmBtn');
      statusEl.innerHTML = '📍 Checking your precise location...';
      joinBtn.disabled = true;
      joinBtn.style.opacity = '0.5';

      LocationService.getCurrentLocation().then(function(position) {
        if (!document.getElementById('joinRoomDialog')) return;

        if (typeof position.accuracy !== 'number' ||
            !isFinite(position.accuracy) ||
            position.accuracy > LocationService.MAX_ACCURACY_METERS) {
          statusEl.innerHTML = '❌ Location accuracy is too low (' +
            (position.accuracy ? Math.round(position.accuracy) + 'm' : 'unknown') +
            '). Enable precise location/GPS and try again in an open area.';
          return;
        }

        var distance = LocationService.calculateDistance(
          position.lat, position.lng, lat, lng
        );
        console.log('[JOIN] Distance:', distance.toFixed(2), 'km; accuracy:', position.accuracy, 'm');

        var allowedRadius = LocationService.normalizeRadius(radiusKm || LocationService.DEFAULT_RADIUS_KM);
        if (distance > allowedRadius) {
          statusEl.innerHTML = '❌ You are outside the location range set for this class. Move closer to the classroom or contact the lecturer.';
          return;
        }

        statusEl.innerHTML = `✅ Location verified (${distance.toFixed(2)}km away; accuracy ±${Math.round(position.accuracy)}m)`;
        joinBtn.disabled = false;
        joinBtn.style.opacity = '1';

        joinBtn.onclick = function() {
          console.log('[JOIN] Join button clicked');
          var inputCode = document.getElementById('codeInput').value.toUpperCase();
          if (inputCode !== expectedCode) {
            alert('Invalid code');
            return;
          }
          self._joinRoom(roomId, courseCode);
          document.getElementById('joinRoomDialog').remove();
        };
      }).catch(function(err) {
        console.warn('[JOIN] Geolocation error:', err);
        if (!document.getElementById('joinRoomDialog')) return;
        statusEl.innerHTML = '❌ ' + (err && err.message ? err.message : 'Could not get your location. Check GPS and precise location permission.');
      });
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
    // NOTE: no live "presence" is written here. Enrolling is not the same as being in class.
    // Presence is written by the audio engine only once the student's audio actually connects
    // (and it is removed automatically when they disconnect).

    try {
      if (window.LectureCastOffline) {
        await window.LectureCastOffline.put('enrollment', roomId + ':' + uid, enrollment, { roomId: roomId, uid: uid });
      }
      if (navigator.onLine === false) {
        if (!window.LectureCastOfflineUI) throw new Error('Offline storage unavailable');
        await window.LectureCastOfflineUI.queueFirestorePathSet(enrollmentPath, enrollment, { merge: true }, 'enrollment:' + roomId + ':' + uid);
        Toast.info('Joined locally. Your enrollment will sync when you are online.');
      } else {
        try {
          await db.collection(Collections.ROOMS).doc(roomId).collection('enrollments').doc(uid).set(enrollment, { merge: true });
          Toast.success('Joined successfully. Redirecting...');
        } catch (networkError) {
          if (!window.LectureCastOfflineUI) throw networkError;
          await window.LectureCastOfflineUI.queueFirestorePathSet(enrollmentPath, enrollment, { merge: true }, 'enrollment:' + roomId + ':' + uid);
          Toast.info('Joined locally. Your enrollment will sync when you are online.');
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
