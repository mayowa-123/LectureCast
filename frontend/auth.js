/* ============================================================
   LectureCast — auth.js
   Real Firebase login, signup, Google auth, password reset
   ============================================================ */

var auth            = window.LectureCastFirebase.auth;
var db              = window.LectureCastFirebase.db;
var googleProvider  = window.LectureCastFirebase.googleProvider;
var Collections     = window.LectureCastFirebase.Collections;
var serverTimestamp = window.LectureCastFirebase.serverTimestamp;

// University data is now in universities.js
// populateUniversities, populateFaculties, populateDepartments come from universities.js

// ── Error messages ────────────────────────────────────────────
function friendlyError(code) {
  var map = {
    'auth/user-not-found':        'No account was found for that email. Check the address or create an account.',
    'auth/wrong-password':        'Incorrect password. Please try again.',
    'auth/invalid-email':         'Please enter a valid email address.',
    'auth/user-disabled':         'This account has been disabled.',
    'auth/too-many-requests':     'Too many attempts. Please wait a moment.',
    'auth/network-request-failed':'You appear to be offline. Please reconnect and try again.',
    'auth/email-already-in-use':  'An account already exists with that email.',
    'auth/weak-password':         'Password must be at least 6 characters.',
    'auth/popup-closed-by-user':  'Sign-in was cancelled.',
    'auth/invalid-credential':    'We could not sign you in. Check your email and password, or create an account if you are new to LectureCast.',
    'lecturecast/profile-missing':'Your sign-in worked, but your LectureCast profile is missing. Please finish account setup or contact your university’s LectureCast administrator.',
    'permission-denied':          'Your sign-in worked, but Firebase did not allow LectureCast to save your profile. Check the Firestore user-profile rules, then retry account setup.',
    'firestore/permission-denied':'Your sign-in worked, but Firebase did not allow LectureCast to save your profile. Check the Firestore user-profile rules, then retry account setup.',
    'auth/unauthorized-domain':   'Google sign-in is not available here yet. Please use email and password, or contact your university’s LectureCast administrator.',
    'auth/operation-not-allowed': 'Google sign-in is temporarily unavailable. Please use email and password instead.',
    'auth/popup-blocked':         'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
    'auth/cancelled-popup-request':'Sign-in was cancelled.',
    'auth/account-exists-with-different-credential': 'An account with this email already exists. Sign in with your email and password instead.',
    'auth/web-storage-unsupported':'Your browser is blocking storage needed to sign in. Turn off private mode or try Chrome.',
  };
  if (map[code]) return map[code];
  if (code === 'unavailable') return 'The network is weak. Check your connection and try again.';
  return 'Something went wrong. Please try again.' + (code ? ' (' + code + ')' : '');
}

// Google blocks sign-in inside other apps' built-in browsers (WhatsApp, Facebook, etc.)
function isInAppBrowser() {
  return /FBAN|FBAV|Instagram|Line\/|MicroMessenger|; wv\)|WhatsApp|Snapchat|TikTok/i.test(navigator.userAgent || '');
}

// ── LOGIN ─────────────────────────────────────────────────────
var AuthModule = {
  handleLogin: async function() {
    var emailEl  = document.getElementById('loginEmail');
    var passwdEl = document.getElementById('loginPassword');
    var btn      = document.getElementById('loginBtn');
    var errorBox = document.getElementById('loginError');
    var errorTxt = document.getElementById('loginErrorText');

    var email    = emailEl ? emailEl.value.trim() : '';
    var password = passwdEl ? passwdEl.value : '';

    // Basic validation
    var valid = true;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      var ee = document.getElementById('emailError');
      if (ee) ee.classList.remove('hidden');
      if (emailEl) emailEl.classList.add('error');
      valid = false;
    } else {
      var ee = document.getElementById('emailError');
      if (ee) ee.classList.add('hidden');
      if (emailEl) emailEl.classList.remove('error');
    }
    if (!password) {
      var pe = document.getElementById('passwordError');
      if (pe) pe.classList.remove('hidden');
      valid = false;
    } else {
      var pe = document.getElementById('passwordError');
      if (pe) pe.classList.add('hidden');
    }
    if (!valid) return;

    setLoading(btn, true);
    if (errorBox) errorBox.classList.add('hidden');

    var step = 'signing you in';
    try {
      var cred = await auth.signInWithEmailAndPassword(email, password);
      step = 'loading your profile';
      var snap = await db.collection(Collections.USERS).doc(cred.user.uid).get();
      // "Not found" from the offline copy does not prove the profile is missing
      if (!snap.exists && snap.metadata && snap.metadata.fromCache) throw { code: 'unavailable' };
      if (!snap.exists || !AuthModule._profileComplete(snap.data())) {
        sessionStorage.removeItem('lc_demo_user');
        localStorage.removeItem('lc_cached_profile');
        window.location.href = '/signup.html?resume=1';
        return;
      }
      var role = snap.data().role;

      // Save to sessionStorage so dashboards can use it
      if (snap.exists) {
        sessionStorage.setItem('lc_demo_user', JSON.stringify(snap.data()));
      }

      Toast.success('Welcome back!');
      setTimeout(function() {
        var defaultUrl = role === 'lecturer'
          ? 'lecturer-dashboard.html'
          : 'student-dashboard.html';
        window.location.href = window.AuthRedirect ? AuthRedirect.take(defaultUrl) : defaultUrl;
      }, 600);
    } catch(err) {
      setLoading(btn, false);
      if (errorBox) errorBox.classList.remove('hidden');
      if (errorTxt) errorTxt.textContent = friendlyError(err.code);
    }
  },

  /** Google popup first; if the browser blocks it, fall back to a full-page redirect. */
  _googleAuth: async function() {
    try {
      var result = await auth.signInWithPopup(googleProvider);
      return result.user;
    } catch (err) {
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment') {
        await auth.signInWithRedirect(googleProvider);
        return null;   // the page is navigating away
      }
      throw err;
    }
  },

  _profileComplete: function(data) {
    return !!(data && data.role && data.university && data.department);
  },

  /** After Google confirms who they are: sign them in, or collect the details we still need. */
  _afterGoogle: async function(user, page) {
    var snap = await db.collection(Collections.USERS).doc(user.uid).get();
    var data = snap.exists ? snap.data() : null;

    if (AuthModule._profileComplete(data)) {
      sessionStorage.setItem('lc_demo_user', JSON.stringify(data));
      var defaultUrl = data.role === 'lecturer' ? 'lecturer-dashboard.html' : 'student-dashboard.html';
      window.location.href = window.AuthRedirect ? AuthRedirect.take(defaultUrl) : defaultUrl;
      return;
    }

    // New (or unfinished) Google account: ask for role, name and school details
    if (page === 'signup') SignupModule.startGoogleMode(user, data);
    else {
      var returnTo = window.AuthRedirect && AuthRedirect.get();
      window.location.href = '/signup.html?google=1' + (returnTo ? '&returnTo=' + encodeURIComponent(returnTo) : '');
    }
  },

  _googleFlow: async function(btnId, page) {
    var btn = document.getElementById(btnId);
    if (isInAppBrowser()) {
      Toast.error('Google sign-in does not work inside this app. Open this page in Chrome or Safari.');
      return;
    }
    setLoading(btn, true);
    try {
      var user = await AuthModule._googleAuth();
      if (!user) return;
      await AuthModule._afterGoogle(user, page);
    } catch (err) {
      console.error('[Google] sign-in failed:', err.code, err.message);
      setLoading(btn, false);
      if (err.code === 'auth/popup-closed-by-user' || err.code === 'auth/cancelled-popup-request') {
        Toast.info('Sign-in was cancelled.');
      } else {
        Toast.error(LCExplain(err));
      }
    }
  },

  handleGoogleLogin: function() {
    try { sessionStorage.removeItem('lc_signup_role'); } catch(e) {}
    return AuthModule._googleFlow('googleLoginBtn', 'login');
  },

  handleGoogleSignup: function() {
    var roleEl = document.querySelector('input[name="role"]:checked');
    try { sessionStorage.setItem('lc_signup_role', roleEl ? roleEl.value : 'student'); } catch(e) {}
    return AuthModule._googleFlow('googleSignupBtn', 'signup');
  }
};

// ── SIGNUP (multi-step) ───────────────────────────────────────
var SignupModule = {
  data: {
    role: 'student', email: '', password: '',
    fullName: '', studentId: '', staffId: '',
    university: '', faculty: '', department: '',
  },
  currentStep: 1,
  googleUser: null,
  _authUser: null,
  _existingProfile: null,
  _initialized: false,

  _bindConsentControls: function() {
    [['signupNotificationOptIn', 'signupNotificationOptInFinal']].forEach(function(ids) {
      var first = document.getElementById(ids[0]);
      var final = document.getElementById(ids[1]);
      if (!first || !final) return;
      first.addEventListener('change', function() { final.checked = first.checked; });
      final.addEventListener('change', function() { first.checked = final.checked; });
    });
  },

  init: function() {
    // The page asks for init twice (auth.js and an inline script); binding twice would
    // double every click, including the final "Create Account".
    if (this._initialized) return;
    this._initialized = true;

    this._bindStep1();
    this._bindStep2();
    this._bindStep3();
    this._bindConsentControls();

    // Role toggle
    var radios = document.querySelectorAll('input[name="role"]');
    var self = this;
    radios.forEach(function(radio) {
      radio.addEventListener('change', function(e) { self._applyRole(e.target.value); });
    });

    // Arrived from the login page after a first-time Google sign-in
    if (new URLSearchParams(window.location.search).get('google') === '1') {
      var off = auth.onAuthStateChanged(function(u) {
        off();
        if (!u) return;
        db.collection(Collections.USERS).doc(u.uid).get().then(function(snap) {
          self.startGoogleMode(u, snap.exists ? snap.data() : null);
        });
      });
    }

    // Resume a Firebase Auth account that exists without a complete Firestore profile.
    if (new URLSearchParams(window.location.search).get('resume') === '1') {
      var resumeOff = auth.onAuthStateChanged(function(u) {
        resumeOff();
        if (!u) return;
        db.collection(Collections.USERS).doc(u.uid).get().then(function(snap) {
          self.startResumeMode(u, snap.exists ? snap.data() : null);
        }).catch(function(err) {
          console.error('[Signup] Could not load profile for recovery:', err.code, err.message);
          self.startResumeMode(u, null);
        });
      });
    }

    // Password strength
    var pwEl = document.getElementById('signupPassword');
    if (pwEl) {
      pwEl.addEventListener('input', function(e) {
        SignupModule._updateStrength(e.target.value);
      });
    }

    // Toggle password show/hide
    var toggleBtn = document.getElementById('toggleSignupPw');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function() {
        var inp = document.getElementById('signupPassword');
        if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
      });
    }
  },

  _applyRole: function(role) {
    this.data.role = role;
    var radio = document.querySelector('input[name="role"][value="' + role + '"]');
    if (radio) radio.checked = true;
    var isLecturer = role === 'lecturer';
    var sg = document.getElementById('studentIdGroup');
    var stg = document.getElementById('staffIdGroup');
    if (sg)  sg.classList.toggle('hidden', isLecturer);
    if (stg) stg.classList.toggle('hidden', !isLecturer);
  },

  /** Google has verified the person. We only still need role, name, matric/staff ID and school. */
  startGoogleMode: function(user, existing) {
    this.googleUser = user;
    this._authUser = user;
    this._existingProfile = existing;
    this.data.email = user.email || '';

    var savedRole = null;
    try { savedRole = sessionStorage.getItem('lc_signup_role'); } catch(e) {}
    this._applyRole((existing && existing.role) || savedRole || this.data.role || 'student');

    var nameEl = document.getElementById('signupFullName');
    if (nameEl && !nameEl.value) nameEl.value = (existing && existing.fullName) || user.displayName || '';

    // Email and password are not needed with Google
    ['signupEmail', 'signupPassword', 'signupConfirmPassword'].forEach(function(id) {
      var el = document.getElementById(id);
      var group = el && el.closest('.form-group');
      if (group) group.classList.add('hidden');
    });
    ['googleSignupBtn', 'googleDivider'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });
    var note = document.getElementById('googleNote');
    if (note) {
      note.textContent = existing
        ? 'Signed in with Google as ' + (user.email || 'your Google account') + '. Finish setting up your account.'
        : 'Your Google sign-in worked, but your LectureCast profile is missing or incomplete. Finish setup to restore access.';
      note.classList.remove('hidden');
    }

    // Role already chosen before the Google window? Skip straight to the details.
    this._goToStep(savedRole ? 2 : 1);
    try { sessionStorage.removeItem('lc_signup_role'); } catch(e) {}
  },

  /** Keep an existing authenticated account signed in while its profile is completed. */
  startResumeMode: function(user, existing) {
    this._authUser = user;
    this._existingProfile = existing;
    this.data.email = user.email || '';
    this._applyRole((existing && existing.role) || 'student');
    var nameEl = document.getElementById('signupFullName');
    if (nameEl && !nameEl.value) nameEl.value = (existing && existing.fullName) || user.displayName || '';
    ['signupEmail', 'signupPassword', 'signupConfirmPassword'].forEach(function(id) {
      var el = document.getElementById(id);
      var group = el && el.closest('.form-group');
      if (group) group.classList.add('hidden');
    });
    ['googleSignupBtn', 'googleDivider'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });
    var note = document.getElementById('googleNote');
    if (note) {
      note.textContent = 'Your sign-in is already created. Finish your LectureCast profile below; you do not need to create the sign-in again.';
      note.classList.remove('hidden');
    }
    this._goToStep(1);
  },

  _updateStrength: function(password) {
    var container = document.getElementById('passwordStrength');
    if (!container) return;
    container.style.display = password.length > 0 ? 'flex' : 'none';
    var score = 0;
    if (password.length >= 8)           score++;
    if (/[A-Z]/.test(password))         score++;
    if (/[0-9]/.test(password))         score++;
    if (/[^A-Za-z0-9]/.test(password)) score++;
    var segs  = ['seg1','seg2','seg3','seg4'];
    var clses = ['weak','weak','medium','strong'];
    segs.forEach(function(id, i) {
      var el = document.getElementById(id);
      if (!el) return;
      el.className = 'strength-segment';
      if (i < score) el.classList.add(clses[score - 1]);
    });
    var label = document.getElementById('strengthLabel');
    if (label) label.textContent = ['','Weak','Fair','Good','Strong'][score] || '';
  },

  _bindStep1: function() {
    var self = this;
    var btn = document.getElementById('step1Next');
    if (!btn) return;
    btn.addEventListener('click', function() {
      if (self._authUser || self.googleUser) {
        var r = document.querySelector('input[name="role"]:checked');
        self._applyRole(r ? r.value : 'student');
        self._goToStep(2);
        return;
      }
      var email   = (document.getElementById('signupEmail') || {}).value || '';
      var pw      = (document.getElementById('signupPassword') || {}).value || '';
      var confirm = (document.getElementById('signupConfirmPassword') || {}).value || '';
      email = email.trim();

      var valid = true;
      var ee = document.getElementById('emailError2');
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        if (ee) { ee.textContent = 'Enter a valid email.'; ee.classList.remove('hidden'); }
        valid = false;
      } else {
        if (ee) ee.classList.add('hidden');
      }
      if (pw.length < 8) { Toast.error('Password must be at least 8 characters.'); valid = false; }
      else if (pw !== confirm) {
        var ce = document.getElementById('confirmError');
        if (ce) { ce.textContent = 'Passwords do not match.'; ce.classList.remove('hidden'); }
        valid = false;
      } else {
        var ce = document.getElementById('confirmError');
        if (ce) ce.classList.add('hidden');
      }
      if (!valid) return;

      var roleEl = document.querySelector('input[name="role"]:checked');
      self.data.email    = email;
      self.data.password = pw;
      self.data.role     = roleEl ? roleEl.value : 'student';
      self._goToStep(2);
    });
  },

  _bindStep2: function() {
    var self = this;
    var backBtn = document.getElementById('step2Back');
    var nextBtn = document.getElementById('step2Next');
    if (backBtn) backBtn.addEventListener('click', function() { self._goToStep(1); });
    if (nextBtn) nextBtn.addEventListener('click', function() {
      var name = ((document.getElementById('signupFullName') || {}).value || '').trim();
      var ne = document.getElementById('nameError');
      if (!name) {
        if (ne) { ne.textContent = 'Full name is required.'; ne.classList.remove('hidden'); }
        return;
      }
      if (ne) ne.classList.add('hidden');

      // Students must give a matric number so lecturers can take proper attendance
      var matric = ((document.getElementById('signupStudentId') || {}).value || '').trim().toUpperCase();
      var me = document.getElementById('studentIdError');
      if (self.data.role === 'student' && matric.length < 3) {
        if (me) { me.textContent = 'Matric number is required.'; me.classList.remove('hidden'); }
        return;
      }
      if (me) me.classList.add('hidden');

      self.data.fullName  = name;
      self.data.studentId = (self.data.role === 'student') ? matric : '';
      self.data.staffId   = ((document.getElementById('signupStaffId')   || {}).value || '').trim();
      self._goToStep(3);
      self._setupUniversitySelects();
    });
  },

  _bindStep3: function() {
    var self = this;
    var backBtn   = document.getElementById('step3Back');
    var submitBtn = document.getElementById('step3Submit');
    if (backBtn)   backBtn.addEventListener('click', function() { self._goToStep(2); });
    if (submitBtn) submitBtn.addEventListener('click', function() { self._submit(); });
  },

  _setupUniversitySelects: function() {
    var self    = this;
    var uniSel  = document.getElementById('signupUniversity');
    var facSel  = document.getElementById('signupFaculty');
    var deptSel = document.getElementById('signupDepartment');
    var submitBtn = document.getElementById('step3Submit');

    if (!uniSel) return;
    populateUniversities(uniSel);

    uniSel.addEventListener('change', function() {
      self.data.university = uniSel.value;
      self.data.faculty    = '';
      self.data.department = '';
      populateFaculties(uniSel.value, facSel);
      if (deptSel) { deptSel.innerHTML = '<option value="">Select department…</option>'; deptSel.disabled = true; }
      if (submitBtn) submitBtn.disabled = true;
    });

    if (facSel) facSel.addEventListener('change', function() {
      self.data.faculty    = facSel.value;
      self.data.department = '';
      populateDepartments(self.data.university, facSel.value, deptSel);
      if (submitBtn) submitBtn.disabled = true;
    });

    if (deptSel) deptSel.addEventListener('change', function() {
      self.data.department = deptSel.value;
      if (submitBtn) submitBtn.disabled = !deptSel.value;
    });
  },

  _submit: async function() {
    var btn     = document.getElementById('step3Submit');
    var errBox  = document.getElementById('signupError');
    var errTxt  = document.getElementById('signupErrorText');
    var wantsNotifications = !!((document.getElementById('signupNotificationOptInFinal') || {}).checked);
    var notificationPermission = 'default';
    var permissionRequest = null;
    // Ask only from this explicit Create Account click after an opt-in.
    if (wantsNotifications && window.Notification && Notification.permission === 'default') {
      try { permissionRequest = Notification.requestPermission(); } catch (permissionError) {}
    } else if (wantsNotifications && window.Notification) {
      notificationPermission = Notification.permission;
    }
    setLoading(btn, true);
    if (errBox) errBox.classList.add('hidden');

    var step = 'creating your login';
    try {
      if (permissionRequest) {
        try { notificationPermission = await permissionRequest; } catch (permissionError) { notificationPermission = 'denied'; }
      }
      var uid, email, authUser = this._authUser || this.googleUser;
      if (!authUser && auth.currentUser && String(auth.currentUser.email || '').trim().toLowerCase() === String(this.data.email || '').trim().toLowerCase()) {
        authUser = auth.currentUser;
        this._authUser = authUser;
      }
      if (authUser) {
        uid   = authUser.uid;
        email = authUser.email || this.data.email;
        try { await authUser.updateProfile({ displayName: this.data.fullName }); } catch(e) {}
      } else {
        // Create Firebase Auth account
        var cred;
        try {
          cred = await auth.createUserWithEmailAndPassword(this.data.email, this.data.password);
        } catch (createError) {
          if (createError.code !== 'auth/email-already-in-use') throw createError;
          // An earlier attempt may have stopped halfway: continue if the password matches
          try {
            cred = await auth.signInWithEmailAndPassword(this.data.email, this.data.password);
          } catch (signInError) { throw createError; }
          var oldSnap = await db.collection(Collections.USERS).doc(cred.user.uid).get();
          if (oldSnap.exists && AuthModule._profileComplete(oldSnap.data())) {
            sessionStorage.setItem('lc_demo_user', JSON.stringify(oldSnap.data()));
            window.location.href = oldSnap.data().role === 'lecturer'
              ? 'lecturer-dashboard.html' : 'student-dashboard.html';
            return;
          }
          this._existingProfile = oldSnap.exists ? oldSnap.data() : null;
        }
        authUser = this._authUser = cred.user;
        uid   = cred.user.uid;
        email = cred.user.email || this.data.email;
        try { await authUser.updateProfile({ displayName: this.data.fullName }); } catch(e) {}
      }

      // Make sure "email verified" is up to date before the database rules check it
      try { await authUser.reload(); await authUser.getIdToken(true); } catch(e) {}

      // Build profile object
      var profile = {
        uid:        uid,
        email:      email,
        fullName:   this.data.fullName,
        role:       this.data.role,
        studentId:  this.data.studentId,
        staffId:    this.data.staffId,
        university: this.data.university,
        faculty:    this.data.faculty,
        department: this.data.department,
        createdAt:  serverTimestamp(),
        provider:   authUser && (authUser.providerData || []).some(function(p) { return p.providerId === 'google.com'; }) ? 'google' : 'email',
        photoURL:   authUser && authUser.photoURL ? authUser.photoURL : '',
        optionalNotificationsOptIn: wantsNotifications && notificationPermission === 'granted',
        preferences: {
          darkMode: false, screenAwake: true,
          notifications: wantsNotifications && notificationPermission === 'granted', audioQuality: 'high',
          micVolume: 70, speakerVolume: 80,
        }
      };

      // Institutional university addresses are trusted for initial lecturer access.
      // Public domains such as gmail.com remain pending manual review. Existing
      // Google profiles are never reset here.
      if (this.data.role === 'lecturer' && !this._existingProfile) {
        var lecturerEmail = String(email || '').trim().toLowerCase();
        var lecturerDomain = lecturerEmail.split('@').pop();
        var trustedInstitutionalEmail = !!(lecturerDomain && lecturerDomain.endsWith('.edu.ng') && authUser && authUser.emailVerified === true);
        profile.lecturerApproved = !!trustedInstitutionalEmail;
        profile.lecturerStatus = trustedInstitutionalEmail ? 'approved' : 'pending';
        if (trustedInstitutionalEmail) {
          profile.lecturerReviewNote = 'Approved automatically from institutional email domain';
        }
      }

      // Keep an existing Google profile's settings and join date
      if (this.googleUser && this._existingProfile) {
        delete profile.preferences;
        delete profile.createdAt;
      }

      // Save to Firestore
      step = 'saving your profile';
      await db.collection(Collections.USERS).doc(uid).set(profile, { merge: !!this._existingProfile });

      if (wantsNotifications && notificationPermission === 'granted' && window.LectureCastNotifications) {
        try { await Promise.race([window.LectureCastNotifications.enablePush(true), new Promise(function (done) { setTimeout(done, 8000); })]); } catch (pushError) { console.warn('[Signup] Push setup skipped:', pushError.message); }
      }

      // Save to sessionStorage for immediate use
      // The account is already saved here, so a failed re-read must not show an error
      var saved = profile;
      try {
        var fresh = await db.collection(Collections.USERS).doc(uid).get();
        if (fresh.exists) saved = fresh.data();
      } catch (readError) { console.warn('[Signup] Re-read skipped:', readError.code); }
      sessionStorage.setItem('lc_demo_user', JSON.stringify(saved));

      var verificationNeeded = this.data.role === 'lecturer'
        && String(email || '').trim().toLowerCase().endsWith('.edu.ng')
        && authUser && authUser.emailVerified !== true;
      var verificationSent = false;
      if (verificationNeeded && typeof authUser.sendEmailVerification === 'function') {
        try {
          await authUser.sendEmailVerification();
          verificationSent = true;
        } catch (verificationError) {
          console.warn('[Signup] Email verification could not be sent:', verificationError.code, verificationError.message);
        }
      }

      if (verificationSent) {
        Toast.info('Account created. Open the link we sent to your school email (check spam).', 6000);
      } else {
        Toast.success('Account created! Welcome to LectureCast');
      }
      setTimeout(function() {
        var defaultUrl = SignupModule.data.role === 'lecturer'
          ? 'lecturer-dashboard.html'
          : 'student-dashboard.html';
        window.location.href = window.AuthRedirect ? AuthRedirect.take(defaultUrl) : defaultUrl;
      }, 800);
    } catch(err) {
      console.error('[Signup] failed:', err.code, err.message);
      setLoading(btn, false);
      if (errBox) errBox.classList.remove('hidden');
      if (errTxt) { errTxt.style.whiteSpace = 'pre-line'; errTxt.textContent = LCExplain(err, step); }
    }
  },

  _goToStep: function(step) {
    [1,2,3].forEach(function(n) {
      var el = document.getElementById('step' + n);
      if (el) el.classList.toggle('hidden', n !== step);
      var ind  = document.getElementById('step' + n + 'Indicator');
      var line = document.getElementById('line' + n);
      if (!ind) return;
      ind.classList.remove('active','done');
      if (n < step)  { ind.classList.add('done');   if (line) line.classList.add('done'); }
      if (n === step){ ind.classList.add('active'); }
    });
    this.currentStep = step;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  },
};

// ── Sign out ──────────────────────────────────────────────────
async function signOut() {
  try {
    await auth.signOut();
    sessionStorage.removeItem('lc_demo_user');
    window.location.href = 'index.html';
  } catch(err) {
    Toast.error('Could not sign out. Please try again.');
  }
}

// ── Password reset ────────────────────────────────────────────
var PasswordReset = {
  sendResetEmail: async function(email) {
    try {
      await auth.sendPasswordResetEmail(email);
      Toast.success('Password reset email sent. Check your inbox.');
      return true;
    } catch(err) {
      Toast.error(LCExplain(err));
      return false;
    }
  }
};

window.AuthModule    = AuthModule;
window.SignupModule  = SignupModule;
window.PasswordReset = PasswordReset;
window.signOut       = signOut;

// ── Auto-init signup page ─────────────────────────────────────
document.addEventListener('DOMContentLoaded', function() {
  var returnTo = window.AuthRedirect && AuthRedirect.get();
  if (returnTo) {
    var signupLink = document.querySelector('a[href="signup.html"]');
    var loginLink = document.querySelector('a[href="login.html"]');
    if (signupLink) signupLink.href = '/signup.html?returnTo=' + encodeURIComponent(returnTo);
    if (loginLink) loginLink.href = '/login.html?returnTo=' + encodeURIComponent(returnTo);
  }
  if (document.getElementById('step1')) {
    SignupModule.init();
  }
  // Toggle password on login page
  var toggleBtn = document.getElementById('togglePassword');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', function() {
      var inp = document.getElementById('loginPassword');
      if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
    });
  }
  // Login form submit
  var loginForm = document.getElementById('loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', function(e) {
      e.preventDefault();
      AuthModule.handleLogin();
    });
  }
  if (loginForm && new URLSearchParams(location.search).get('why') === 'signedout') {
    document.getElementById('loginErrorText').textContent = 'You are not signed in on this browser. Please sign in. If you did not log out, tap "Check my app" below.';
    document.getElementById('loginError').classList.remove('hidden');
  }
  // Google login
  var googleBtn = document.getElementById('googleLoginBtn');
  if (googleBtn) {
    googleBtn.addEventListener('click', function() {
      AuthModule.handleGoogleLogin();
    });
  }
  // Google sign up
  var googleSignupBtn = document.getElementById('googleSignupBtn');
  if (googleSignupBtn) {
    googleSignupBtn.addEventListener('click', function() {
      AuthModule.handleGoogleSignup();
    });
  }
  // Finish a Google sign-in that had to use the full-page redirect
  if (googleBtn || googleSignupBtn) {
    auth.getRedirectResult().then(function(result) {
      if (result && result.user) {
        AuthModule._afterGoogle(result.user, googleSignupBtn ? 'signup' : 'login');
      }
    }).catch(function(err) {
      console.error('[Google] redirect sign-in failed:', err.code, err.message);
      Toast.error(LCExplain(err));
    });
  }
});
