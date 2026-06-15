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
    'auth/user-not-found':        'No account found with that email.',
    'auth/wrong-password':        'Incorrect password. Please try again.',
    'auth/invalid-email':         'Please enter a valid email address.',
    'auth/user-disabled':         'This account has been disabled.',
    'auth/too-many-requests':     'Too many attempts. Please wait a moment.',
    'auth/network-request-failed':'Network error. Check your connection.',
    'auth/email-already-in-use':  'An account already exists with that email.',
    'auth/weak-password':         'Password must be at least 6 characters.',
    'auth/popup-closed-by-user':  'Sign-in was cancelled.',
    'auth/invalid-credential':    'Email or password is incorrect.',
  };
  return map[code] || 'Something went wrong. Please try again.';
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

    try {
      var cred = await auth.signInWithEmailAndPassword(email, password);
      var snap = await db.collection(Collections.USERS).doc(cred.user.uid).get();
      var role = snap.exists ? snap.data().role : 'student';

      // Save to sessionStorage so dashboards can use it
      if (snap.exists) {
        sessionStorage.setItem('lc_demo_user', JSON.stringify(snap.data()));
      }

      Toast.success('Welcome back!');
      setTimeout(function() {
        window.location.href = role === 'lecturer'
          ? 'lecturer-dashboard.html'
          : 'student-dashboard.html';
      }, 600);
    } catch(err) {
      setLoading(btn, false);
      if (errorBox) errorBox.classList.remove('hidden');
      if (errorTxt) errorTxt.textContent = friendlyError(err.code);
    }
  },

  handleGoogleLogin: async function() {
    var btn = document.getElementById('googleLoginBtn');
    setLoading(btn, true);
    try {
      var result = await auth.signInWithPopup(googleProvider);
      var user   = result.user;
      var snap   = await db.collection(Collections.USERS).doc(user.uid).get();

      if (!snap.exists) {
        // New Google user — create profile
        var profile = {
          uid:        user.uid,
          email:      user.email,
          fullName:   user.displayName || '',
          role:       'student',
          photoURL:   user.photoURL || '',
          university: '',
          faculty:    '',
          department: '',
          createdAt:  serverTimestamp(),
          provider:   'google',
          preferences: {
            darkMode: false, screenAwake: true,
            notifications: true, audioQuality: 'high',
            micVolume: 70, speakerVolume: 80,
          }
        };
        await db.collection(Collections.USERS).doc(user.uid).set(profile);
        sessionStorage.setItem('lc_demo_user', JSON.stringify(profile));
        window.location.href = 'student-dashboard.html';
      } else {
        var data = snap.data();
        sessionStorage.setItem('lc_demo_user', JSON.stringify(data));
        window.location.href = data.role === 'lecturer'
          ? 'lecturer-dashboard.html' : 'student-dashboard.html';
      }
    } catch(err) {
      setLoading(btn, false);
      Toast.error(friendlyError(err.code));
    }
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

  init: function() {
    this._bindStep1();
    this._bindStep2();
    this._bindStep3();

    // Role toggle
    var radios = document.querySelectorAll('input[name="role"]');
    var self = this;
    radios.forEach(function(radio) {
      radio.addEventListener('change', function(e) {
        self.data.role = e.target.value;
        var isLecturer = e.target.value === 'lecturer';
        var sg = document.getElementById('studentIdGroup');
        var stg = document.getElementById('staffIdGroup');
        if (sg)  sg.classList.toggle('hidden', isLecturer);
        if (stg) stg.classList.toggle('hidden', !isLecturer);
      });
    });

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
      self.data.fullName  = name;
      self.data.studentId = ((document.getElementById('signupStudentId') || {}).value || '').trim();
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
    setLoading(btn, true);
    if (errBox) errBox.classList.add('hidden');

    try {
      // Create Firebase Auth account
      var cred = await auth.createUserWithEmailAndPassword(
        this.data.email, this.data.password
      );

      // Set display name
      await cred.user.updateProfile({ displayName: this.data.fullName });

      // Build profile object
      var profile = {
        uid:        cred.user.uid,
        email:      this.data.email,
        fullName:   this.data.fullName,
        role:       this.data.role,
        studentId:  this.data.studentId,
        staffId:    this.data.staffId,
        university: this.data.university,
        faculty:    this.data.faculty,
        department: this.data.department,
        createdAt:  serverTimestamp(),
        provider:   'email',
        preferences: {
          darkMode: false, screenAwake: true,
          notifications: true, audioQuality: 'high',
          micVolume: 70, speakerVolume: 80,
        }
      };

      // Save to Firestore
      await db.collection(Collections.USERS).doc(cred.user.uid).set(profile);

      // Save to sessionStorage for immediate use
      sessionStorage.setItem('lc_demo_user', JSON.stringify(profile));

      Toast.success('Account created! Welcome to LectureCast 🎉');
      setTimeout(function() {
        window.location.href = SignupModule.data.role === 'lecturer'
          ? 'lecturer-dashboard.html'
          : 'student-dashboard.html';
      }, 800);
    } catch(err) {
      setLoading(btn, false);
      if (errBox) errBox.classList.remove('hidden');
      if (errTxt) errTxt.textContent = friendlyError(err.code);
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
      Toast.error(friendlyError(err.code));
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
  // Google login
  var googleBtn = document.getElementById('googleLoginBtn');
  if (googleBtn) {
    googleBtn.addEventListener('click', function() {
      AuthModule.handleGoogleLogin();
    });
  }
});
