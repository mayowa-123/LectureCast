/* ============================================================
   LectureCast — profile.js
   Real profile load from Firestore, save preferences
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;
var serverTimestamp = window.LectureCastFirebase.serverTimestamp;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

var ProfileScreen = {
  profile: null,

  init: async function() {
    // Load fresh profile from Firestore if logged in
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (uid) {
      try {
        var snap = await db.collection(Collections.USERS).doc(uid).get();
        if (snap.exists) {
          this.profile = snap.data();
          sessionStorage.setItem('lc_demo_user', JSON.stringify(this.profile));
        }
      } catch(e) { this.profile = _currentUser; }
    } else {
      this.profile = _currentUser;
    }

    this._renderProfile();
    this._loadPreferences();
    this._buildBottomNav();
    this._bindUI();
  },

  _renderProfile: function() {
    var p = this.profile || {};
    var s = function(id,v){ var e=document.getElementById(id); if(e) e.textContent=v; };

    s('profileName',       p.fullName    || 'User');
    s('profileEmail',      p.email       || '');
    s('profileUniversity', p.university  || '');
    s('profileFaculty',    p.faculty     || '');
    s('profileDepartment', p.department  || '');

    var badge = document.getElementById('profileRoleBadge');
    if (badge) {
      badge.textContent = p.role === 'lecturer' ? 'Lecturer' : 'Student';
      badge.className   = 'badge ' + (p.role === 'lecturer' ? 'badge-primary' : 'badge-success');
      badge.style.visibility = 'visible';
    }

    var initials = document.getElementById('profileAvatarInitials');
    if (initials) {
      var name = p.fullName || 'U S';
      initials.textContent = name.split(' ').map(function(w){return w[0]||'';}).slice(0,2).join('').toUpperCase();
      var colors = ['#3b82f6','#8b5cf6','#f97316','#ef4444','#22c55e','#06b6d4','#f59e0b'];
      initials.style.background = colors[Math.abs(name.charCodeAt(0)||0) % colors.length];
    }
  },

  _loadPreferences: function() {
    var prefs = (this.profile && this.profile.preferences) || {};
    var setCheck = function(id, val) { var e=document.getElementById(id); if(e) e.checked=val; };
    setCheck('toggleScreenAwake',   prefs.screenAwake   !== false);
    setCheck('toggleNotifications', prefs.notifications !== false);
    setCheck('toggleDarkMode',      prefs.darkMode      || Theme.isDark());

    // Sliders
    this._setSlider('micVolSlider', prefs.micVolume    || 70);
    this._setSlider('spkVolSlider', prefs.speakerVolume|| 80);

    // Audio quality
    var quality = prefs.audioQuality || 'high';
    document.querySelectorAll('.seg-btn').forEach(function(btn) {
      btn.classList.toggle('active', btn.dataset.quality === quality);
    });
  },

  _buildBottomNav: function() {
    var role = this.profile && this.profile.role;
    var nav  = document.getElementById('bottomNav');
    if (!nav) return;

    if (role === 'lecturer') {
      nav.innerHTML =
        '<a href="lecturer-dashboard.html" class="nav-item"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>Home</a>' +
        '<a href="lecturer-rooms.html" class="nav-item"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>Rooms</a>' +
        '<a href="schedule.html" class="nav-item"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>Schedule</a>' +
        '<a href="analytics.html" class="nav-item"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>Analytics</a>' +
        '<a href="profile.html" class="nav-item active"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>Profile</a>';
    } else {
      nav.innerHTML =
        '<a href="student-dashboard.html" class="nav-item"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>Home</a>' +
        '<a href="student-classes.html" class="nav-item"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>Classes</a>' +
        '<a href="live-now.html" class="nav-item"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49M7.76 7.76a6 6 0 0 0 0 8.49"/></svg>Live</a>' +
        '<a href="attendance-history.html" class="nav-item"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>History</a>' +
        '<a href="profile.html" class="nav-item active"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>Profile</a>';
    }
  },

  _bindUI: function() {
    var self = this;

    // Dark mode
    var dmToggle = document.getElementById('toggleDarkMode');
    if (dmToggle) dmToggle.addEventListener('change', function(e) {
      Theme.apply(e.target.checked ? 'dark' : 'light');
      self._savePref('darkMode', e.target.checked);
    });

    // Other toggles
    var toggleMap = { toggleScreenAwake:'screenAwake', toggleNotifications:'notifications' };
    Object.keys(toggleMap).forEach(function(elId) {
      var el = document.getElementById(elId);
      if (el) el.addEventListener('change', function(e) {
        self._savePref(toggleMap[elId], e.target.checked);
      });
    });

    // Volume sliders
    this._bindSlider('micVolSlider','micVolPct','micVolume');
    this._bindSlider('spkVolSlider','spkVolPct','speakerVolume');

    // Audio quality
    var qBtns = document.getElementById('audioQualityBtns');
    if (qBtns) qBtns.addEventListener('click', function(e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      document.querySelectorAll('.seg-btn').forEach(function(b){ b.classList.remove('active'); });
      btn.classList.add('active');
      self._savePref('audioQuality', btn.dataset.quality);
    });

    // Change password
    var cpRow = document.getElementById('changePasswordRow');
    if (cpRow) cpRow.addEventListener('click', function() { Modal.open('changePwModal'); });
    var cancelPw = document.getElementById('cancelPwBtn');
    if (cancelPw) cancelPw.addEventListener('click', function() { Modal.close('changePwModal'); });
    var savePw = document.getElementById('savePwBtn');
    if (savePw) savePw.addEventListener('click', function() { self._changePassword(); });
    Modal.closeOnOverlay('changePwModal');

    // Edit profile (name)
    var editFull = document.getElementById('editProfileFullBtn');
    if (editFull) editFull.addEventListener('click', function() {
      var input = document.getElementById('editFullName');
      if (input) input.value = (self.profile && self.profile.fullName) || '';
      Modal.open('editProfileModal');
    });
    var cancelEdit = document.getElementById('cancelEditBtn');
    if (cancelEdit) cancelEdit.addEventListener('click', function() { Modal.close('editProfileModal'); });
    var saveEdit = document.getElementById('saveEditBtn');
    if (saveEdit) saveEdit.addEventListener('click', function() { self._saveProfileEdit(); });
    Modal.closeOnOverlay('editProfileModal');

    // Sign out
    var signOutBtn = document.getElementById('signOutBtn');
    if (signOutBtn) signOutBtn.addEventListener('click', async function() {
      if (window.confirm('Are you sure you want to sign out?')) {
        await signOut();
      }
    });
  },

  _bindSlider: function(sliderId, pctId, prefKey) {
    var self   = this;
    var slider = document.getElementById(sliderId);
    var pctEl  = document.getElementById(pctId);
    if (!slider) return;
    slider.addEventListener('input', function() {
      var val = slider.value;
      if (pctEl) pctEl.textContent = val + '%';
      slider.style.setProperty('--vol', val + '%');
      self._savePref(prefKey, parseInt(val, 10));
    });
  },

  _savePref: async function(key, value) {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;
    var update = {};
    update['preferences.' + key] = value;
    update['updatedAt'] = Date.now();
    try {
      if (window.LectureCastOffline) {
        var cached = Object.assign({}, this.profile || {});
        cached.preferences = Object.assign({}, cached.preferences || {});
        cached.preferences[key] = value;
        await window.LectureCastOffline.put('profile', uid, cached, { uid: uid });
      }
      if (navigator.onLine === false) {
        if (!window.LectureCastOfflineUI) throw new Error('Offline storage unavailable');
        await window.LectureCastOfflineUI.queueFirestoreUpdate(Collections.USERS, uid, update, 'profile-preference:' + uid + ':' + key);
        Toast.success('Preference saved on this device.');
        return;
      }
      try {
        await db.collection(Collections.USERS).doc(uid).update(update);
      } catch (networkError) {
        if (!window.LectureCastOfflineUI) throw networkError;
        await window.LectureCastOfflineUI.queueFirestoreUpdate(Collections.USERS, uid, update, 'profile-preference:' + uid + ':' + key);
        Toast.success('Preference saved locally. It will sync when online.');
      }
    } catch(e) { console.warn('Pref save failed:', e); }
  },

  _changePassword: async function() {
    var current = (document.getElementById('currentPw') || {}).value || '';
    var newPw   = (document.getElementById('newPw')     || {}).value || '';
    var confirm = (document.getElementById('confirmPw') || {}).value || '';

    if (!current || !newPw || !confirm) { Toast.error('Please fill all fields.'); return; }
    if (newPw.length < 8)              { Toast.error('New password must be at least 8 characters.'); return; }
    if (newPw !== confirm)             { Toast.error('Passwords do not match.'); return; }

    var btn = document.getElementById('savePwBtn');
    setLoading(btn, true);
    try {
      var user = auth.currentUser;
      var cred = firebase.auth.EmailAuthProvider.credential(user.email, current);
      await user.reauthenticateWithCredential(cred);
      await user.updatePassword(newPw);
      Modal.close('changePwModal');
      Toast.success('Password updated!');
    } catch(e) {
      Toast.error(e.code === 'auth/wrong-password' ? 'Current password is incorrect.' : 'Could not update password.');
    } finally {
      setLoading(btn, false);
    }
  },

  _saveProfileEdit: async function() {
    var name = ((document.getElementById('editFullName') || {}).value || '').trim();
    if (name.length < 2) { Toast.error('Please enter your full name.'); return; }

    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) { Toast.error('Please sign in again.'); return; }

    var btn = document.getElementById('saveEditBtn');
    setLoading(btn, true);
    try {
      await db.collection(Collections.USERS).doc(uid).update({ fullName: name, updatedAt: Date.now() });
      this.profile = Object.assign({}, this.profile || {}, { fullName: name });
      try { sessionStorage.setItem('lc_demo_user', JSON.stringify(this.profile)); } catch(e) {}
      this._renderProfile();
      Modal.close('editProfileModal');
      Toast.success('Profile updated!');
    } catch(e) {
      console.error('Profile update failed:', e);
      Toast.error('Could not update profile.');
    } finally {
      setLoading(btn, false);
    }
  },

  _setSlider: function(id, val) {
    var el = document.getElementById(id);
    if (!el) return;
    el.value = val;
    el.style.setProperty('--vol', val + '%');
    var pctId = id.replace('Slider','Pct');
    var pctEl = document.getElementById(pctId);
    if (pctEl) pctEl.textContent = val + '%';
  },
};

document.addEventListener('DOMContentLoaded', function() { ProfileScreen.init(); });
window.ProfileScreen = ProfileScreen;
