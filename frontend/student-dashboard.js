/* ============================================================
   LectureCast — student-dashboard.js (FINAL)
   Show ALL live rooms → Click Join → Ask for code → Verify → Enter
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
  _selectedRoom: null,

  init: function() {
    var role = _currentUser ? _currentUser.role : null;
    if (role && role !== 'student') {
      window.location.href = 'lecturer-dashboard.html';
      return;
    }

    this._updateHero();
    this._loadLiveRooms();
    this._bindCodeInput();
    this._bindCodeDialog();
    this._loadStreak();
  },

  _updateHero: function() {
    var greet = getGreeting();
    var name  = _currentUser ? (_currentUser.fullName || 'Student').split(' ')[0] : 'Student';

    var heroEl  = document.getElementById('heroName');
    var greetEl = document.querySelector('.hero-greeting');
    if (heroEl)  heroEl.textContent  = name + ' 👋';
    if (greetEl) greetEl.textContent = greet + ',';
  },

  /**
   * Load all LIVE rooms
   */
  _loadLiveRooms: function() {
    var self = this;
    if (this._unsubRooms) this._unsubRooms();

    console.log('[Dashboard] Loading all live rooms...');

    this._unsubRooms = db.collection(Collections.ROOMS)
      .where('status', '==', 'live')
      .onSnapshot(function(snap) {
        var rooms = snap.docs.map(function(doc) {
          var data = doc.data();
          data.id = doc.id;
          return data;
        });

        console.log('[Dashboard] Found', rooms.length, 'live rooms');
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
        empty.querySelector('p').textContent = 'No live classes right now. Come back later!';
      }
      container.querySelectorAll('[data-room-id]').forEach(function(el) { el.remove(); });
      return;
    }

    if (empty) empty.classList.add('hidden');

    container.innerHTML = rooms.map(function(r) {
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
          </div>
          <div class="available-room-actions">
            <span class="room-code">${r.code || ''}</span>
            <button class="btn btn-primary btn-sm" onclick="StudentDashboard.askForCode('${r.id}', '${r.courseCode}', '${r.code}')">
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
  askForCode: function(roomId, courseCode, correctCode) {
    console.log('[Dashboard] Asking for code for room:', roomId);
    
    this._selectedRoom = {
      id: roomId,
      courseCode: courseCode,
      code: correctCode
    };

    // Show dialog
    var dialog = document.getElementById('codeVerifyDialog');
    if (!dialog) {
      console.error('Code dialog not found in HTML');
      Toast.error('Dialog not found');
      return;
    }

    // Update dialog content
    var titleEl = dialog.querySelector('[data-dialog-room-name]');
    if (titleEl) titleEl.textContent = courseCode;

    // Clear input
    var input = dialog.querySelector('[data-dialog-code-input]');
    if (input) input.value = '';

    // Show dialog
    dialog.classList.remove('hidden');
    dialog.classList.add('active');

    // Focus input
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

    // Verify button
    var verifyBtn = dialog.querySelector('[data-dialog-verify-btn]');
    if (verifyBtn) {
      verifyBtn.addEventListener('click', function() {
        self._verifyCode();
      });
    }

    // Cancel button
    var cancelBtn = dialog.querySelector('[data-dialog-cancel-btn]');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function() {
        self._closeCodeDialog();
      });
    }

    // Input - Enter key
    var input = dialog.querySelector('[data-dialog-code-input]');
    if (input) {
      input.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') self._verifyCode();
        if (e.key === 'Escape') self._closeCodeDialog();
      });
      // Format input
      input.addEventListener('input', function() {
        input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      });
    }

    // Click outside to close
    dialog.addEventListener('click', function(e) {
      if (e.target === dialog) {
        self._closeCodeDialog();
      }
    });
  },

  /**
   * Verify the code entered
   */
  _verifyCode: function() {
    var dialog = document.getElementById('codeVerifyDialog');
    var input = dialog.querySelector('[data-dialog-code-input]');
    var enteredCode = input ? input.value.trim().toUpperCase() : '';

    if (!enteredCode) {
      Toast.error('Please enter a code');
      return;
    }

    console.log('[Verify] Checking code:', enteredCode);
    console.log('[Verify] Expected code:', this._selectedRoom.code);

    if (enteredCode === this._selectedRoom.code) {
      console.log('[Verify] ✅ Code correct!');
      Toast.success('Code verified! Joining class...');
      
      setTimeout(function() {
        window.location.href = 'listening-room.html?id=' + StudentDashboard._selectedRoom.id;
      }, 500);
    } else {
      console.log('[Verify] ❌ Code incorrect');
      Toast.error('Wrong code. Try again.');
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
      dialog.classList.add('hidden');
    }
    this._selectedRoom = null;
  },

  /**
   * Bind top code entry (dashboard)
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
   * Join using top code input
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
      console.warn('[Streak] Load failed:', e);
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
