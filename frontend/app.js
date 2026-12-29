/* ── Clean addresses: show /login instead of /login.html ── */
function lcPage() {
  var p = window.location.pathname.split('/').pop() || 'index';
  return p.indexOf('.') === -1 ? p + '.html' : p;
}
if (/\.html$/.test(window.location.pathname)) {
  window.history.replaceState(window.history.state, '', window.location.pathname.replace(/\.html$/, '') + window.location.search + window.location.hash);
}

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
    toast.style.whiteSpace = 'pre-line';
    if (type === 'error') duration = Math.max(duration, 8000);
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

// Keep technical service errors in the console, but show people a useful next
// step instead of Firebase, fetch, or authentication jargon.
function userFriendlyError(error, fallback) {
  if (error && window.LCExplain) return (fallback ? fallback + '\n' : '') + LCExplain(error);
  var code = String(error && error.code || '').toLowerCase();
  var raw = String(error && error.message || error || '').toLowerCase();
  if (navigator.onLine === false || /failed to fetch|network|offline|timed out|timeout|unavailable/.test(raw) || code.indexOf('network') !== -1) {
    return 'You appear to be offline. Please reconnect and try again.';
  }
  if (code === 'permission-denied' || code === 'auth/unauthorized' || /permission denied|unauthorized/.test(raw)) {
    return 'You do not have permission to do that. Please check your account and try again.';
  }
  if (code === 'auth/user-not-found') return 'We could not find an account with those details.';
  if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'Those sign-in details are not correct. Please try again.';
  if (code === 'auth/too-many-requests') return 'Too many attempts. Please wait a little and try again.';
  if (/requires an index|failed-precondition/.test(raw) || code === 'failed-precondition') {
    return 'This information is temporarily unavailable. Please try again shortly.';
  }
  return fallback || 'Something went wrong. Please try again.';
}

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

// Load the last non-sensitive profile snapshot on startup. Firebase Auth still
// owns credentials; this snapshot only keeps the already-known role/profile
// available when an installed app is opened without a network connection.
(function() {
  try {
    var raw = sessionStorage.getItem('lc_demo_user');
    if (!raw) {
      raw = localStorage.getItem('lc_cached_profile');
      if (raw) sessionStorage.setItem('lc_demo_user', raw);
    } else {
      localStorage.setItem('lc_cached_profile', raw);
    }
    if (raw) AuthState.userProfile = JSON.parse(raw);
  } catch(e) {}
})();

function cacheProfile(profile) {
  if (!profile) return;
  var raw = JSON.stringify(profile);
  try {
    sessionStorage.setItem('lc_demo_user', raw);
    localStorage.setItem('lc_cached_profile', raw);
  } catch(e) {}
}

// Keep only the two explicit room workflows as auth return targets. This prevents
// external/open redirects while preserving room codes and the phone ticket hash.
var AuthRedirect = {
  key: 'lc_auth_return_to',
  validate: function(raw) {
    if (!raw || typeof raw !== 'string' || raw.charAt(0) !== '/' || raw.indexOf('//') === 0 || raw.indexOf('\\') !== -1) return null;
    try {
      var url = new URL(raw, window.location.origin);
      if (url.origin !== window.location.origin || !/^\/(?:join|start)\/[A-Za-z0-9]{6}\/?$/.test(url.pathname)) return null;
      return url.pathname + url.search + url.hash;
    } catch (e) { return null; }
  },
  get: function() {
    var candidate = null;
    try { candidate = new URLSearchParams(window.location.search).get('returnTo'); } catch (e) {}
    var safe = this.validate(candidate);
    if (safe) { try { sessionStorage.setItem(this.key, safe); } catch (e) {} return safe; }
    try { return this.validate(sessionStorage.getItem(this.key)); } catch (e) { return null; }
  },
  take: function(defaultUrl) {
    var target = this.get();
    try { sessionStorage.removeItem(this.key); } catch (e) {}
    return target || defaultUrl;
  }
};
window.AuthRedirect = AuthRedirect;

// ── Guard — preview-safe auth checks ─────────────────────────
var Guard = {
  requireAuth: function() {
    var firebase_ready = window._lcFirebaseConfigured;
    if (!firebase_ready) return;
    window.LectureCastFirebase.auth.onAuthStateChanged(function(user) {
      if (!user && !sessionStorage.getItem('lc_demo_user')) {
        var current = window.location.pathname + window.location.search + window.location.hash;
        var returnTo = AuthRedirect.validate(current);
        window.location.href = returnTo ? '/login.html?returnTo=' + encodeURIComponent(returnTo) : 'login.html';
      }
    });
  },
  redirectIfLoggedIn: function() {
    if (!window._lcFirebaseConfigured) {
      var cached = sessionStorage.getItem('lc_demo_user');
      if (cached) {
        try {
          var u = JSON.parse(cached);
          window.location.href = AuthRedirect.take(u.role === 'lecturer' ? 'lecturer-dashboard.html' : 'student-dashboard.html');
        } catch(e) {}
      }
      return;
    }
    window.LectureCastFirebase.auth.onAuthStateChanged(async function(user) {
      if (!user) return;
      try {
        var snap = await window.LectureCastFirebase.db
          .collection(window.LectureCastFirebase.Collections.USERS)
          .doc(user.uid).get();
        if (!snap.exists) {
          sessionStorage.removeItem('lc_demo_user');
          localStorage.removeItem('lc_cached_profile');
          var errorBox = document.getElementById('loginError');
          var errorText = document.getElementById('loginErrorText');
          if (errorBox && errorText) {
            errorText.textContent = 'Your sign-in exists, but your LectureCast profile is missing. Finish account setup or contact your university’s LectureCast administrator.';
            errorBox.classList.remove('hidden');
          }
          return;
        }
        var data = snap.data();
        var role = data.role;
        cacheProfile(data);
        window.location.href = AuthRedirect.take(role === 'lecturer'
          ? 'lecturer-dashboard.html' : 'student-dashboard.html');
      } catch(e) {
        console.warn('[Auth] Could not verify account profile:', e);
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
function bindSwipeTabStrip(strip, items, activate, surface) {
  surface = surface || strip;
  if (!strip || !items || items.length < 2 || surface._lcSwipeBound) return;
  surface._lcSwipeBound = true;
  var startX = 0, startY = 0, tracking = false;
  surface.addEventListener('touchstart', function(e) {
    if (!e.touches || e.touches.length !== 1) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    tracking = true;
  }, { passive: true });
  surface.addEventListener('touchend', function(e) {
    if (!tracking || !e.changedTouches || !e.changedTouches.length) return;
    tracking = false;
    var dx = e.changedTouches[0].clientX - startX;
    var dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) < 55 || Math.abs(dx) <= Math.abs(dy) * 1.25) return;
    var current = -1;
    Array.prototype.forEach.call(items, function(item, index) {
      if (item.classList.contains('active') || item.classList.contains('on')) current = index;
    });
    if (current < 0) current = 0;
    var next = current + (dx < 0 ? 1 : -1);
    if (next >= 0 && next < items.length) activate(items[next], next);
  }, { passive: true });
}

function initTabs(barId) {
  var bar = document.getElementById(barId);
  if (!bar) return;
  var tabs = bar.querySelectorAll('.tab-item');
  var activate = function(tab) {
      tab.addEventListener('click', function() {
        bar.querySelectorAll('.tab-item').forEach(function(t){ t.classList.remove('active'); });
        tab.classList.add('active');
      var panelId = 'panel' + tab.dataset.tab.charAt(0).toUpperCase() + tab.dataset.tab.slice(1);
      document.querySelectorAll('.tab-panel').forEach(function(p){ p.classList.remove('active'); });
        var panel = document.getElementById(panelId);
        if (panel) panel.classList.add('active');
      });
  };
  tabs.forEach(activate);
  var surface = bar.closest('.page-content') || bar.parentElement;
  bindSwipeTabStrip(bar, tabs, function(tab) { tab.click(); }, surface);
}

// ── Student page navigation (Home, Classes, Live, History, Profile) ──
function bindPageSwipeNavigation(role) {
  role = role || (document.body && document.body.getAttribute('data-role'));
  if (role !== 'student') return;

  var nav = document.querySelector('nav.bottom-nav');
  var surface = document.querySelector('main.page-content');
  if (!nav || !surface || surface._lcPageSwipeBound) return;
  surface._lcPageSwipeBound = true;

  var startX = 0, startY = 0, tracking = false;
  function ignoredTarget(target) {
    if (!target || !target.closest) return false;
    if (target.closest('a, button, input, select, textarea, [contenteditable="true"], [data-no-page-swipe], .bottom-nav, .modal-overlay, .dropdown-menu')) return true;
    for (var node = target; node && node !== surface; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 2) {
        var overflowX = window.getComputedStyle(node).overflowX;
        if (overflowX === 'auto' || overflowX === 'scroll') return true;
      }
    }
    return false;
  }
  function routes() {
    return Array.prototype.filter.call(nav.querySelectorAll('a.nav-item[href]'), function(link) {
      return link.getAttribute('href') && link.getAttribute('href').charAt(0) !== '#';
    });
  }

  surface.addEventListener('touchstart', function(e) {
    tracking = !!(e.touches && e.touches.length === 1 && !ignoredTarget(e.target));
    if (!tracking) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
  }, { passive: true });

  surface.addEventListener('touchend', function(e) {
    if (!tracking || !e.changedTouches || !e.changedTouches.length) return;
    tracking = false;
    var dx = e.changedTouches[0].clientX - startX;
    var dy = e.changedTouches[0].clientY - startY;
    var minDistance = Math.max(52, Math.min(80, window.innerWidth * 0.14));
    if (Math.abs(dx) < minDistance || Math.abs(dx) <= Math.abs(dy) * 1.25) return;

    var items = routes();
    var currentPath = lcPage() || 'index.html';
    var currentIndex = -1;
    items.forEach(function(link, index) {
      try {
        if (new URL(link.href, window.location.href).pathname.split('/').pop() === currentPath) currentIndex = index;
      } catch (err) {}
    });
    if (currentIndex < 0) return;

    var nextIndex = currentIndex + (dx < 0 ? 1 : -1);
    if (nextIndex < 0 || nextIndex >= items.length) return;
    try { sessionStorage.setItem('lc_page_swipe_direction', dx < 0 ? 'forward' : 'back'); } catch (err) {}
    window.location.href = items[nextIndex].href;
  }, { passive: true });

  surface.addEventListener('touchcancel', function() { tracking = false; }, { passive: true });

  // A small incoming motion makes route changes feel like a continuous swipe.
  try {
    var direction = sessionStorage.getItem('lc_page_swipe_direction');
    if (direction) {
      sessionStorage.removeItem('lc_page_swipe_direction');
      surface.classList.add(direction === 'forward' ? 'lc-swipe-enter-forward' : 'lc-swipe-enter-back');
      surface.addEventListener('animationend', function() {
        surface.classList.remove('lc-swipe-enter-forward', 'lc-swipe-enter-back');
      }, { once: true });
    }
  } catch (err) {}
}

// ── Sign out (called from profile.js) ────────────────────────
async function signOut() {
  try {
    if (window._lcFirebaseConfigured) {
      await window.LectureCastFirebase.auth.signOut();
    }
    sessionStorage.removeItem('lc_demo_user');
    localStorage.removeItem('lc_cached_profile');
    sessionStorage.removeItem('lc_active_room');
    window.location.href = 'index.html';
  } catch(e) {
    sessionStorage.removeItem('lc_demo_user');
    localStorage.removeItem('lc_cached_profile');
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
      var _cachedRaw = sessionStorage.getItem('lc_demo_user');
      var _cachedUid = null;
      try { _cachedUid = _cachedRaw ? JSON.parse(_cachedRaw).uid : null; } catch(e) {}
      // Reload the profile if nothing is cached OR the cache belongs to a different account
      if (user) window.lcSyncLecturerApproval(user).then(function(ok) {
        if (ok && window.AccountGate) AccountGate._hide();
      });
      if (user && (!_cachedRaw || (_cachedUid && _cachedUid !== user.uid))) {
        try {
          var snap = await window.LectureCastFirebase.db
            .collection(window.LectureCastFirebase.Collections.USERS)
            .doc(user.uid).get();
          if (snap.exists) {
            cacheProfile(snap.data());
            AuthState.userProfile = snap.data();
            AppShell.apply();
          }
        } catch(e) {}
      }
    });
  }
});

// ── Expose globals ────────────────────────────────────────────
window.Toast       = Toast;
window.userFriendlyError = userFriendlyError;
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
window.bindSwipeTabStrip = bindSwipeTabStrip;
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


/* ── AppShell: role-aware bottom tabs + role guard for every page ──
   Pages declare their audience with <body data-role="student"> or "lecturer".
   Shared pages (profile, schedule, ...) have no data-role and work for both. */
var AppShell = {
  _icons: {
    home:      '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
    classes:   '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    live:      '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49M7.76 7.76a6 6 0 0 0 0 8.49"/>',
    history:   '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    rooms:     '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    schedule:  '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    analytics: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
    attendance:'<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/><path d="M9 14l2 2 4-4"/>',
    profile:   '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'
  },

  _tabs: {
    student: [
      ['student-dashboard.html',   'home',    'Home'],
      ['student-classes.html',     'classes', 'Classes'],
      ['live-now.html',            'live',    'Live'],
      ['attendance-history.html',  'history', 'History'],
      ['profile.html',             'profile', 'Profile']
    ],
    lecturer: [
      ['lecturer-dashboard.html',  'home',      'Home'],
      ['lecturer-rooms.html',      'rooms',     'Rooms'],
      ['lecturer-attendance.html', 'attendance','Attendance'],
      ['analytics.html',           'analytics', 'Analytics'],
      ['profile.html',             'profile',   'Profile']
    ]
  },

  role: function() {
    var r = null;
    try {
      var u = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null');
      r = u && u.role;
    } catch(e) {}
    return r || (window.AuthState && AuthState.getRole && AuthState.getRole()) || null;
  },

  buildNav: function(role) {
    role = role || this.role();
    var tabs = this._tabs[role];
    var nav = document.querySelector('nav.bottom-nav');
    if (!tabs || !nav) return;
    var page = lcPage();
    var self = this;
    nav.innerHTML = tabs.map(function(t) {
      return '<a href="' + t[0] + '" class="nav-item' + (t[0] === page ? ' active' : '') + '">' +
        '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        self._icons[t[1]] + '</svg>' + t[2] + '</a>';
    }).join('');
    bindPageSwipeNavigation(role);
  },

  /** Returns false if the user was redirected to their own dashboard. */
  apply: function() {
    var role = this.role();
    var pageRole = document.body && document.body.getAttribute('data-role');
    if (role && pageRole && role !== pageRole) {
      window.location.replace(role === 'lecturer' ? 'lecturer-dashboard.html' : 'student-dashboard.html');
      return false;
    }
    if (role) this.buildNav(role);
    else if (pageRole === 'student') bindPageSwipeNavigation('student');
    return true;
  }
};
window.AppShell = AppShell;
document.addEventListener('DOMContentLoaded', function() { AppShell.apply(); });


/* ── Weekly class schedule helpers ──
   A room can have:  schedule: { days: [1,3], start: '09:00', end: '10:30', venue: 'LT-101' }
   (days use JavaScript numbering: 0 = Sunday ... 6 = Saturday) */
var ScheduleUtil = {
  DAY_SHORT: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  DAY_FULL:  ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],

  hasSchedule: function(room) {
    var s = room && room.schedule;
    return !!(s && Array.isArray(s.days) && s.days.length && s.start && s.end);
  },

  fmtTime: function(hhmm) {
    var p = String(hhmm || '').split(':');
    var h = parseInt(p[0], 10);
    if (isNaN(h)) return '';
    return (h % 12 || 12) + ':' + (p[1] || '00') + ' ' + (h >= 12 ? 'PM' : 'AM');
  },

  range: function(s) { return this.fmtTime(s.start) + ' – ' + this.fmtTime(s.end); },

  _at: function(day, hhmm) {
    var p = hhmm.split(':');
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), parseInt(p[0], 10), parseInt(p[1], 10), 0, 0);
  },
  startOn: function(s, day) { return this._at(day, s.start); },
  endOn:   function(s, day) { return this._at(day, s.end); },

  /** The next class (today if it has not finished yet), looking up to a week ahead. */
  nextOccurrence: function(s, from) {
    from = from || new Date();
    for (var i = 0; i < 8; i++) {
      var day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
      if (s.days.indexOf(day.getDay()) === -1) continue;
      var end = this.endOn(s, day);
      if (end > from) return { start: this.startOn(s, day), end: end, daysAway: i };
    }
    return null;
  },

  dayLabel: function(daysAway, date) {
    if (daysAway === 0) return 'Today';
    if (daysAway === 1) return 'Tomorrow';
    return this.DAY_SHORT[date.getDay()];
  },

  /** "Mon, Wed · 9:00 AM – 10:30 AM · LT-101" */
  summary: function(s) {
    var order = [1, 2, 3, 4, 5, 6, 0];
    var days = order.filter(function(d) { return s.days.indexOf(d) !== -1; }).map(function(d) { return ScheduleUtil.DAY_SHORT[d]; });
    return days.join(', ') + ' · ' + this.range(s) + (s.venue ? ' · ' + s.venue : '');
  }
};
window.ScheduleUtil = ScheduleUtil;


/* ============================================================
   Ghost-room cleanup
   Asks the server to end classes whose lecturer disappeared
   (closed the app, lost network, forgot to tap End). Safe to
   call on any page; it only runs once per page.
   ============================================================ */
window.lcSweepStaleRooms = function () {
  if (window._lcSweepStarted) return;
  window._lcSweepStarted = true;
  var run = async function () {
    try {
      if (document.hidden || typeof auth === 'undefined' || !auth.currentUser) return;
      var token = await auth.currentUser.getIdToken();
      await fetch('/api/rooms/sweep', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token }
      });
    } catch (e) { /* best effort, never block the page */ }
  };
  setTimeout(run, 2500);
  setTimeout(run, 9000);
  setInterval(run, 60000);
};


/* ── Save approval for a lecturer who has now verified a .edu.ng email ── */
window.lcSyncLecturerApproval = async function (user) {
  try {
    if (!user || !/\.edu\.ng$/i.test(user.email || '')) return false;
    var cached = null;
    try { cached = JSON.parse(sessionStorage.getItem('lc_demo_user') || 'null'); } catch (e) {}
    if (cached && cached.uid === user.uid && (cached.role === 'student' || cached.lecturerApproved === true)) return false;
    var fb = window.LectureCastFirebase;
    var ref = fb.db.collection(fb.Collections.USERS).doc(user.uid);
    var snap = await ref.get();
    var p = snap.exists ? snap.data() : null;
    if (!p || p.role !== 'lecturer' || p.lecturerApproved === true ||
        p.lecturerStatus === 'rejected' || p.lecturerStatus === 'revoked') return false;
    if (!user.emailVerified) await user.reload();
    if (!user.emailVerified) return false;
    var token = await user.getIdToken(true);
    var res = await fetch('/api/auth/lecturer-sync', { method: 'POST', headers: { 'Authorization': 'Bearer ' + token } });
    if (!res.ok) return false;
    var fresh = await ref.get();
    if (fresh.exists) cacheProfile(fresh.data());
    return true;
  } catch (e) {
    console.warn('[Approval] sync failed:', e);
    return false;
  }
};

/* ── Account gate ────────────────────────────────────────────────────────────
   Shows a full-screen notice instead of the page when:
   - a lecturer has not been approved yet (or was rejected / had access removed), on lecturer pages
   - an account has been suspended, on any page
   The saved copy of the profile can be out of date, so it is re-checked against the real profile
   (and the page reloads by itself as soon as the lecturer is approved). The real enforcement is
   in the server and the database rules; this screen just explains what is going on.        */
var AccountGate = {
  _lecturerPages: ['lecturer-dashboard.html', 'lecturer-rooms.html', 'broadcaster.html',
                   'lecturer-attendance.html', 'analytics.html', 'ai-assistant.html'],
  _openPages: ['', 'index.html', 'login.html', 'signup.html'],

  _page: function() {
    return lcPage().toLowerCase();
  },
  _profile: function() {
    try {
      return JSON.parse(sessionStorage.getItem('lc_demo_user') ||
        localStorage.getItem('lc_cached_profile') || 'null');
    } catch (e) { return null; }
  },
  /** Returns 'suspended' | 'pending' | 'rejected' | 'revoked' | null */
  _blocked: function(p) {
    if (!p || this._openPages.indexOf(this._page()) !== -1) return null;
    if (p.suspended === true) return 'suspended';
    var email = String(p.email || '').trim().toLowerCase();
    var domain = email.indexOf('@') !== -1 ? email.split('@').pop() : '';
    var firebaseAuthUser = window.LectureCastFirebase && window.LectureCastFirebase.auth
      ? window.LectureCastFirebase.auth.currentUser : null;
    var verifiedEmail = String(firebaseAuthUser && firebaseAuthUser.email || '').trim().toLowerCase();
    var trustedInstitutionalEmail = !!(firebaseAuthUser && firebaseAuthUser.emailVerified === true
      && verifiedEmail === email && domain.endsWith('.edu.ng'));
    // A verified institutional sign-in is auto-approved. An explicit rejection
    // or revocation by an administrator still overrides the domain rule.
    if (p.role === 'lecturer' && (p.lecturerApproved === true || trustedInstitutionalEmail) &&
        p.lecturerStatus !== 'rejected' && p.lecturerStatus !== 'revoked') return null;
    if (p.role === 'lecturer' && p.lecturerApproved === false &&
        this._lecturerPages.indexOf(this._page()) !== -1) {
      return (p.lecturerStatus === 'rejected' || p.lecturerStatus === 'revoked') ? p.lecturerStatus : 'pending';
    }
    return null;
  },

  init: function() {
    var p = this._profile();
    var why = this._blocked(p);
    if (!why) return;
    this._show(why, p);          // show at once so the page never flashes
    this.refresh(false);         // then double-check with the real profile
  },

  refresh: function(manual) {
    var self = this;
    var fb = window.LectureCastFirebase;
    if (!window._lcFirebaseConfigured || !fb) return Promise.resolve();
    return new Promise(function(resolve) {
      var off = fb.auth.onAuthStateChanged(async function(user) {
        if (typeof off === 'function') off();
        try {
          if (user) {
            if (manual) { try { await user.reload(); } catch (e) {} }
            await window.lcSyncLecturerApproval(user);
            var snap = await fb.db.collection(fb.Collections.USERS).doc(user.uid).get();
            if (snap.exists) {
              var data = snap.data();
              cacheProfile(data);
              var why = self._blocked(data);
              if (!why) {
                self._hide();
              } else {
                self._show(why, data);
                if (manual && window.Toast && Toast.show) Toast.show('Still waiting for approval', 'info');
              }
            }
          }
        } catch (e) {}
        resolve();
      });
    });
  },

  _hide: function() {
    var el = document.getElementById('lcGate');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  },

  _show: function(why, p) {
    var self = this;
    this._hide();
    var titles = {
      pending:   'Waiting for approval',
      rejected:  'Lecturer request not approved',
      revoked:   'Lecturer access removed',
      suspended: 'Account suspended'
    };
    var texts = {
      pending:   'Using an .edu.ng email? Open the link we emailed you (check spam), then tap Check again. Other lecturer accounts wait for administrator approval.',
      rejected:  'Your request to be a lecturer was not approved.',
      revoked:   'Your lecturer access has been removed.',
      suspended: 'This account has been suspended.'
    };
    var note = why === 'suspended' ? (p && p.suspendedReason) : (p && p.lecturerReviewNote);

    var box = document.createElement('div');
    box.id = 'lcGate';
    box.setAttribute('role', 'alertdialog');
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;' +
      'padding:24px;background:#f5f7fa;font-family:inherit;';

    var card = document.createElement('div');
    card.style.cssText = 'max-width:380px;width:100%;background:#fff;color:#11181c;border-radius:20px;padding:28px 22px;' +
      'text-align:center;box-shadow:0 8px 30px rgba(16,42,67,.12);border:1px solid #e2e5e7;border-top:5px solid #0a6aa8;';

    function add(tag, text, css) {
      var e = document.createElement(tag); e.textContent = text; e.style.cssText = css || ''; card.appendChild(e); return e;
    }
    add('div', why === 'pending' ? '⏳' : '🔒', 'font-size:44px;line-height:1;margin-bottom:10px;');
    add('h2', titles[why], 'margin:0 0 10px;font-size:20px;');
    add('p', texts[why], 'margin:0 0 12px;font-size:14px;line-height:1.5;color:#41494f;');
    if (note) add('p', 'Note: ' + note, 'margin:0 0 12px;font-size:13px;line-height:1.5;color:#41494f;background:#e7f1f9;border-radius:10px;padding:10px;');
    add('p', 'Need help? Contact your LectureCast administrator.', 'margin:0 0 18px;font-size:12px;color:#687076;');

    function button(label, primary, onclick) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.onclick = onclick;
      b.style.cssText = 'display:block;width:100%;margin-top:10px;padding:13px;border-radius:12px;font-size:15px;font-weight:600;cursor:pointer;border:0;' +
        (primary ? 'background:#0a6aa8;color:#fff;' : 'background:#e7f1f9;color:#0a6aa8;');
      card.appendChild(b); return b;
    }
    if (why !== 'suspended') {
      var chk = button('Check again', true, function() {
        chk.disabled = true; chk.textContent = 'Checking…';
        self.refresh(true).then(function() { chk.disabled = false; chk.textContent = 'Check again'; });
      });
    }
    if (why === 'pending' && /\.edu\.ng$/i.test((p && p.email) || '')) {
      var resend = button('Send verification link again', false, function() {
        var u = window.LectureCastFirebase.auth.currentUser;
        if (!u) { resend.textContent = 'Log out and sign in again'; return; }
        resend.disabled = true;
        u.sendEmailVerification().then(function() {
          resend.textContent = 'Link sent. Check inbox and spam';
        }).catch(function() {
          resend.disabled = false;
          resend.textContent = 'Could not send. Try again later';
        });
      });
    }
    button('Log out', why === 'suspended', function() { signOut(); });

    box.appendChild(card);
    document.body.appendChild(box);
  }
};
window.AccountGate = AccountGate;
document.addEventListener('DOMContentLoaded', function() { AccountGate.init(); });

/* ── LectureCast extras (compact layout, countdowns, scheduled classes) ── */
(function () {
  try {
    var page = lcPage();
    var plain = ['index.html', 'login.html', 'signup.html', 'broadcaster.html', 'listening-room.html'];
    if (plain.indexOf(page) === -1 && !document.getElementById('lc-compact-css')) {
      var link = document.createElement('link');
      link.id = 'lc-compact-css';
      link.rel = 'stylesheet';
      link.href = 'compact.css';
      document.head.appendChild(link);
    }
    if (!document.getElementById('lc-upcoming-js')) {
      var sc = document.createElement('script');
      sc.id = 'lc-upcoming-js';
      sc.src = 'upcoming.js';
      sc.async = true;
      document.body.appendChild(sc);
    }
  } catch (e) {}
})();

/* ── Say what really failed, where, and what to do ── */
window.LCExplain = function (err, step) {
  var code = String((err && err.code) || '').replace('firestore/', '');
  var raw = String((err && err.message) || err || '');
  var L = 'Firebase login', D = 'Firebase database', S = 'Firebase settings', N = 'Your internet';
  var wrong = [L, 'The email or password is wrong, or there is no such account.', 'Check both, or create an account.'];
  var map = {
    'auth/invalid-credential': wrong, 'auth/wrong-password': wrong, 'auth/user-not-found': wrong,
    'auth/email-already-in-use': [L, 'This email already has an account.', 'Sign in instead.'],
    'auth/invalid-email': [L, 'The email is not written correctly.', 'Correct it.'],
    'auth/weak-password': [L, 'The password is too short.', 'Use 8 or more characters.'],
    'auth/user-disabled': [L, 'This account was turned off.', 'Contact the admin.'],
    'auth/user-token-expired': [L, 'Your login expired or the account changed.', 'Sign in again.'],
    'auth/too-many-requests': [L, 'Too many tries.', 'Wait a few minutes.'],
    'auth/network-request-failed': [N, 'Your device could not reach Firebase.', 'Check data or Wi-Fi.'],
    'auth/web-storage-unsupported': ['Your browser', 'It is blocking storage.', 'Use Chrome, not private mode.'],
    'auth/popup-blocked': ['Your browser', 'It blocked the Google window.', 'Allow pop-ups.'],
    'auth/popup-closed-by-user': ['You', 'The Google window was closed.', 'Try again.'],
    'auth/unauthorized-domain': [S, 'This web address is not allowed to sign in.', 'Add it in Authentication > Settings > Authorized domains.'],
    'auth/operation-not-allowed': [S, 'This sign-in method is turned off.', 'Turn it on in Authentication > Sign-in method.'],
    'permission-denied': [D + ' rules', 'The database refused this action.', 'Publish the latest rules. Lecturers must also be approved.'],
    'unavailable': [N + ' or ' + D, 'The database could not be reached.', 'Check your connection and retry.'],
    'resource-exhausted': [D, 'The usage limit is used up.', 'Wait for it to reset, or upgrade.']
  };
  if (!map[code] && /notification/i.test(raw)) map[code] = ['Notifications on this device', raw, 'Open LectureCast in Chrome, then allow notifications for this site.'];
  var hit = map[code] || (navigator.onLine === false || /failed to fetch|network|offline|time.?out/i.test(raw)
    ? [N, 'The request did not get through.', 'Check your connection and retry.']
    : ['LectureCast app', raw.slice(0, 160) || 'Unknown problem.', 'Screenshot this and send it to support.']);
  var text = (step ? 'Stopped while ' + step + '.\n' : '') + hit[1] + '\nWhere: ' + hit[0] +
    '\nWhat to do: ' + hit[2] + (code ? '\nCode: ' + code : '');
  try { localStorage.setItem('lc_last_error', new Date().toLocaleString() + '\n' + text); } catch (e) {}
  return text;
};

/* ── Signed-out visitors must not see account pages ── */
document.addEventListener('DOMContentLoaded', function () {
  var page = lcPage();
  if (!window._lcFirebaseConfigured ||
      !(document.body.getAttribute('data-role') || /^(profile|schedule)(\.html)?$/.test(page))) return;
  var off = window.LectureCastFirebase.auth.onAuthStateChanged(function (user) {
    setTimeout(function () { off(); }, 0);
    if (user) return;
    try { sessionStorage.removeItem('lc_demo_user'); localStorage.removeItem('lc_cached_profile'); } catch (e) {}
    location.replace('login.html?why=signedout');
  });
});

/* ── Real internet check: mobile data with no bundle still says "online" ── */
(function () {
  var device = Object.getOwnPropertyDescriptor(Navigator.prototype, 'onLine');
  if (!device) return;
  var ok = true, seen = false, fails = 0, timer;
  try { ok = sessionStorage.getItem('lc_net') !== '0'; } catch (e) {}
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: function () { return ok && device.get.call(navigator); } });
  function database(on) {
    try { var db = window.LectureCastFirebase.db; (on ? db.enableNetwork() : db.disableNetwork()).catch(function () {}); } catch (e) {}
  }
  function set(value) {
    if (value === ok) return;
    ok = value;
    try { sessionStorage.setItem('lc_net', ok ? '1' : '0'); } catch (e) {}
    database(ok);
    window.dispatchEvent(new Event(ok ? 'online' : 'offline'));
  }
  function check() {
    clearTimeout(timer);
    if (!device.get.call(navigator)) { timer = setTimeout(check, 10000); return; }
    var abort = new AbortController(), limit = setTimeout(function () { abort.abort(); }, 6000);
    fetch('/manifest.json', { method: 'HEAD', cache: 'no-store', signal: abort.signal })
      .then(function () { seen = true; fails = 0; set(true); }, function () { if (++fails >= (seen ? 2 : 1)) set(false); })
      .then(function () { clearTimeout(limit); timer = setTimeout(check, ok && !fails ? 30000 : 8000); });
  }
  document.addEventListener('DOMContentLoaded', function () { if (!ok) database(false); check(); });
  window.addEventListener('online', function () { setTimeout(check, 0); });
})();

/* ── Door to past classes and files ── */
document.addEventListener('DOMContentLoaded', function () {
  if (!/-dashboard\.html$/.test(lcPage())) return;
  var link = document.createElement('a');
  link.href = 'recap.html'; link.className = 'btn btn-primary btn-full'; link.textContent = 'Past classes & files';
  (document.querySelector('main') || document.body).prepend(link);
});
