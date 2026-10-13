/* ============================================================
   LectureCast — app.js
   Global utilities: Toast, Theme, AuthState, Guard, Utils, Modal
   ============================================================ */

// ── Toast ─────────────────────────────────────────────────────
var Toast = {
  show: function(message, type, duration) {
    type     = type     || 'info';
    duration = duration || 3000;
    var container = document.getElementById('toast-container');
    if (!container) return;
    var toast = document.createElement('div');
    toast.className   = 'toast toast-' + type;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(function() {
      toast.style.opacity   = '0';
      toast.style.transform = 'translateY(-6px)';
      toast.style.transition= 'opacity 0.3s, transform 0.3s';
      setTimeout(function() { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 300);
    }, duration);
  },
  success: function(msg, d) { this.show(msg, 'success', d); },
  error:   function(msg, d) { this.show(msg, 'error',   d); },
  warning: function(msg, d) { this.show(msg, 'warning', d); },
  info:    function(msg, d) { this.show(msg, 'info',    d); },
};

// ── Theme ─────────────────────────────────────────────────────
var Theme = {
  init: function() {
    var saved      = localStorage.getItem('lc_theme');
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    this.apply(saved || (prefersDark ? 'dark' : 'light'));
  },
  apply: function(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('lc_theme', theme);
  },
  toggle: function() {
    var current = document.documentElement.getAttribute('data-theme');
    this.apply(current === 'dark' ? 'light' : 'dark');
  },
  isDark: function() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  },
};

// ── AuthState ─────────────────────────────────────────────────
var AuthState = {
  userProfile: null,
  getDisplayName: function() {
    var p = this.userProfile;
    return (p && p.fullName) || 'User';
  },
  getRole:      function() { return this.userProfile ? this.userProfile.role : null; },
  isLecturer:   function() { return this.getRole() === 'lecturer'; },
  isStudent:    function() { return this.getRole() === 'student'; },
  isLoggedIn:   function() { return !!this.userProfile; },
};

// Load from sessionStorage on startup
(function() {
  try {
    var raw = sessionStorage.getItem('lc_demo_user');
    if (raw) AuthState.userProfile = JSON.parse(raw);
  } catch(e) {}
})();

// ── Guard — preview-safe auth checks ─────────────────────────
var Guard = {
  requireAuth: function() {
    var firebase_ready = window._lcFirebaseConfigured;
    if (!firebase_ready) return;
    window.LectureCastFirebase.auth.onAuthStateChanged(function(user) {
      if (!user && !sessionStorage.getItem('lc_demo_user')) {
        window.location.href = 'login.html';
      }
    });
  },
  redirectIfLoggedIn: function() {
    // Check sessionStorage first (faster)
    var cached = sessionStorage.getItem('lc_demo_user');
    if (cached) {
      try {
        var u = JSON.parse(cached);
        window.location.href = u.role === 'lecturer'
          ? 'lecturer-dashboard.html' : 'student-dashboard.html';
        return;
      } catch(e) {}
    }
    if (!window._lcFirebaseConfigured) return;
    window.LectureCastFirebase.auth.onAuthStateChanged(async function(user) {
      if (!user) return;
      try {
        var snap = await window.LectureCastFirebase.db
          .collection(window.LectureCastFirebase.Collections.USERS)
          .doc(user.uid).get();
        var role = snap.exists ? snap.data().role : 'student';
        sessionStorage.setItem('lc_demo_user', JSON.stringify(snap.data()));
        window.location.href = role === 'lecturer'
          ? 'lecturer-dashboard.html' : 'student-dashboard.html';
      } catch(e) {
        window.location.href = 'student-dashboard.html';
      }
    });
  },
  requireRole: function(role) {
    var cached = sessionStorage.getItem('lc_demo_user');
    if (cached) {
      try {
        var u = JSON.parse(cached);
        if (u.role && u.role !== role) {
          window.location.href = role === 'lecturer'
            ? 'student-dashboard.html' : 'lecturer-dashboard.html';
        }
      } catch(e) {}
    }
  },
};

// ── URL Params ────────────────────────────────────────────────
var URLParams = {
  get: function(key) {
    return new URLSearchParams(window.location.search).get(key);
  },
};

// ── DOM helpers ───────────────────────────────────────────────
function $(sel, ctx) { return (ctx||document).querySelector(sel); }
function $$(sel, ctx){ return Array.prototype.slice.call((ctx||document).querySelectorAll(sel)); }
function showEl(el)  { if (el) el.classList.remove('hidden'); }
function hideEl(el)  { if (el) el.classList.add('hidden'); }

function setLoading(btn, loading) {
  if (!btn) return;
  if (loading) {
    btn.disabled = true;
    btn._orig    = btn.innerHTML;
    btn.innerHTML= btn.innerHTML + ' <span style="display:inline-block;width:14px;height:14px;border:2px solid rgba(255,255,255,0.4);border-top-color:#fff;border-radius:50%;animation:spin 0.6s linear infinite;vertical-align:middle"></span>';
  } else {
    btn.disabled = false;
    if (btn._orig) { btn.innerHTML = btn._orig; delete btn._orig; }
  }
}

// ── Utilities ─────────────────────────────────────────────────
var Utils = {
  generateRoomCode: function() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var code  = '';
    for (var i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  },
  getInitials: function(name) {
    return (name||'').trim().split(' ')
      .map(function(w){ return w[0] ? w[0].toUpperCase() : ''; })
      .slice(0,2).join('');
  },
  formatDuration: function(seconds) {
    var h = Math.floor(seconds / 3600);
    var m = Math.floor((seconds % 3600) / 60);
    return h > 0 ? h+'h '+m+'m' : m+'m';
  },
  formatDate: function(ts) {
    if (!ts) return '';
    var d = ts.toDate ? ts.toDate() : new Date(ts);
    return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  },
  timeAgo: function(ts) {
    if (!ts) return '';
    var d = ts.toDate ? ts.toDate() : (ts instanceof Date ? ts : new Date(ts));
    var s = Math.floor((Date.now() - d.getTime()) / 1000);
    if (s < 10)   return 'just now';
    if (s < 60)   return s+'s ago';
    if (s < 3600) return Math.floor(s/60)+'m ago';
    if (s < 86400)return Math.floor(s/3600)+'h ago';
    return this.formatDate(ts);
  },
  formatCountdown: function(totalSeconds) {
    var h = Math.floor(totalSeconds / 3600);
    var m = Math.floor((totalSeconds % 3600) / 60);
    var s = totalSeconds % 60;
    return [h,m,s].map(function(v){ return String(v).padStart(2,'0'); }).join(':');
  },
  avatarColor: function(name) {
    var colors = ['#3b82f6','#8b5cf6','#f97316','#ef4444','#22c55e','#06b6d4','#f59e0b','#ec4899'];
    var hash = 0;
    for (var i = 0; i < (name||'').length; i++) hash = name.charCodeAt(i) + ((hash<<5)-hash);
    return colors[Math.abs(hash) % colors.length];
  },
  truncate: function(str, max) {
    max = max || 60;
    return str && str.length > max ? str.slice(0, max)+'…' : str;
  },
  isValidEmail: function(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  },
  debounce: function(fn, delay) {
    var timer;
    return function() {
      var args = arguments;
      clearTimeout(timer);
      timer = setTimeout(function(){ fn.apply(null, args); }, delay || 300);
    };
  },
};

// ── Modal ─────────────────────────────────────────────────────
var Modal = {
  open: function(id) {
    var el = document.getElementById(id);
    if (el) { el.classList.remove('hidden'); document.body.style.overflow = 'hidden'; }
  },
  close: function(id) {
    var el = document.getElementById(id);
    if (el) { el.classList.add('hidden'); document.body.style.overflow = ''; }
  },
  closeOnOverlay: function(id) {
    var self = this;
    var el   = document.getElementById(id);
    if (el) el.addEventListener('click', function(e) {
      if (e.target === el) self.close(id);
    });
  },
};

// ── Nav helper ────────────────────────────────────────────────
function setActiveNav(page) {
  document.querySelectorAll('.nav-item').forEach(function(el) {
    el.classList.toggle('active', el.dataset.page === page);
  });
}

// ── Greeting ──────────────────────────────────────────────────
function getGreeting() {
  var h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

// ── Tab switching ─────────────────────────────────────────────
function initTabs(barId) {
  var bar = document.getElementById(barId);
  if (!bar) return;
  bar.querySelectorAll('.tab-item').forEach(function(tab) {
    tab.addEventListener('click', function() {
      bar.querySelectorAll('.tab-item').forEach(function(t){ t.classList.remove('active'); });
      tab.classList.add('active');
      var panelId = 'panel' + tab.dataset.tab.charAt(0).toUpperCase() + tab.dataset.tab.slice(1);
      document.querySelectorAll('.tab-panel').forEach(function(p){ p.classList.remove('active'); });
      var panel = document.getElementById(panelId);
      if (panel) panel.classList.add('active');
    });
  });
}

// ── Sign out (called from profile.js) ────────────────────────
async function signOut() {
  try {
    if (window._lcFirebaseConfigured) {
      await window.LectureCastFirebase.auth.signOut();
    }
    sessionStorage.removeItem('lc_demo_user');
    sessionStorage.removeItem('lc_active_room');
    window.location.href = 'index.html';
  } catch(e) {
    sessionStorage.removeItem('lc_demo_user');
    window.location.href = 'index.html';
  }
}

// ── Global init ───────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', function() {
  Theme.init();

  var darkToggle = document.getElementById('toggleDarkMode');
  if (darkToggle) {
    darkToggle.checked = Theme.isDark();
    darkToggle.addEventListener('change', function() { Theme.toggle(); });
  }

  // Keep Firebase auth in sync with sessionStorage
  if (window._lcFirebaseConfigured && window.LectureCastFirebase) {
    window.LectureCastFirebase.auth.onAuthStateChanged(async function(user) {
      if (user && !sessionStorage.getItem('lc_demo_user')) {
        try {
          var snap = await window.LectureCastFirebase.db
            .collection(window.LectureCastFirebase.Collections.USERS)
            .doc(user.uid).get();
          if (snap.exists) {
            sessionStorage.setItem('lc_demo_user', JSON.stringify(snap.data()));
            AuthState.userProfile = snap.data();
          }
        } catch(e) {}
      }
    });
  }
});

// ── Expose globals ────────────────────────────────────────────
window.Toast       = Toast;
window.Theme       = Theme;
window.AuthState   = AuthState;
window.Guard       = Guard;
window.URLParams   = URLParams;
window.Utils       = Utils;
window.Modal       = Modal;
window.$           = $;
window.$$          = $$;
window.showEl      = showEl;
window.hideEl      = hideEl;
window.setLoading  = setLoading;
window.setActiveNav= setActiveNav;
window.getGreeting = getGreeting;
window.initTabs    = initTabs;
window.signOut     = signOut;


/* ── Keep screen awake during lectures (respects the Profile toggle) ── */
var ScreenAwake = {
  _lock: null,
  _bound: false,

  enableIfPreferred: function() {
    var prefs = {};
    try {
      var u = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null');
      prefs = (u && u.preferences) || {};
    } catch(e) {}
    if (prefs.screenAwake === false) return;

    this._request();
    if (!this._bound) {
      this._bound = true;
      document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'visible' && !ScreenAwake._lock) ScreenAwake._request();
      });
    }
  },

  _request: function() {
    if (!('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(function(lock) {
      ScreenAwake._lock = lock;
      lock.addEventListener('release', function() { ScreenAwake._lock = null; });
    }).catch(function(e) { console.warn('[ScreenAwake]', e.message); });
  }
};
window.ScreenAwake = ScreenAwake;
