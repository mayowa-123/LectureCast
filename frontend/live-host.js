/* ============================================================
   LectureCast — live-host.js
   Keeps class audio playing while the student uses the rest of the app.

   The listening page never navigates away. Other pages (dashboard,
   Q&A, notes) open in a full-screen frame on top of it, under a small
   "Live" bar. Also adds lock-screen controls (Media Session) and
   resumes audio when the student comes back to the app.

   Load AFTER listening.js:  <script src="live-host.js"></script>
   ============================================================ */

(function () {
  // Only the page that owns the audio acts as host
  if (window.self !== window.top) return;

  var noop = function () {};
  var Host = {
    active: false,
    overlayOpen: false,
    roomId: null,
    roomCode: '',
    _userPaused: false,
    _built: false
  };

  /* ---------- overlay ---------- */
  function build() {
    if (Host._built) return;
    Host._built = true;

    var style = document.createElement('style');
    style.textContent =
      '#lcHost{position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;background:var(--bg,#fff)}' +
      '#lcHost[hidden]{display:none}' +
      '#lcHostBar{display:flex;align-items:center;gap:10px;padding:calc(8px + env(safe-area-inset-top,0px)) 12px 8px;' +
        'background:var(--surface-1,#f4f4f5);border-bottom:1px solid var(--border,#ddd)}' +
      '#lcHostBar .lc-dot{width:10px;height:10px;border-radius:50%;background:#22c55e;flex:none;animation:lcPulse 1.6s infinite}' +
      '@keyframes lcPulse{0%,100%{opacity:1}50%{opacity:.35}}' +
      '#lcHostBar .lc-info{flex:1;min-width:0;line-height:1.2}' +
      '#lcHostBar .lc-info strong{display:block;font-size:.875rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#lcHostBar .lc-info small{font-size:.7rem;color:var(--text-muted,#666)}' +
      '#lcHostBar button{border:0;border-radius:8px;padding:8px 12px;font-size:.8125rem;font-weight:600;cursor:pointer}' +
      '#lcHostReturn{background:var(--primary,#2563eb);color:#fff}' +
      '#lcHostLeave{background:transparent;color:#ef4444;border:1px solid #ef4444!important}' +
      '#lcHostFrame{flex:1;width:100%;border:0;background:var(--bg,#fff)}';
    document.head.appendChild(style);

    var wrap = document.createElement('div');
    wrap.id = 'lcHost';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div id="lcHostBar">' +
        '<span class="lc-dot"></span>' +
      '<div class="lc-info"><strong id="lcHostTitle">Live class</strong><small id="lcHostAudioState">Class joined · audio off</small></div>' +
        '<button id="lcHostReturn" type="button">Class</button>' +
        '<button id="lcHostLeave" type="button">Leave</button>' +
      '</div>' +
      '<iframe id="lcHostFrame" title="LectureCast"></iframe>';
    document.body.appendChild(wrap);

    document.getElementById('lcHostReturn').addEventListener('click', function () { Host.close(); });
    document.getElementById('lcHostLeave').addEventListener('click', function () {
      if (confirm('Leave this class?') && window.ListeningScreen) window.ListeningScreen._leave();
    });
  }

  /* ---------- audio helpers ---------- */
  function resumeAudio() {
    if (!Host.active || Host._userPaused) return;
    var L = window.Listener;
    if (!L) return;
    if (L.remoteAudio && L.remoteAudio.paused) { var p = L.remoteAudio.play(); if (p && p.catch) p.catch(noop); }
    if (L._room && L._room.startAudio) { try { L._room.startAudio().catch(noop); } catch (e) {} }
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
  }

  function onVisible() { if (document.visibilityState === 'visible') resumeAudio(); }

  function setupMediaSession(room) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title:  room.courseTitle || room.courseCode || 'Live class',
        artist: room.lecturerName || 'Lecturer',
        album:  'LectureCast · Live'
      });
      navigator.mediaSession.playbackState = 'playing';
      navigator.mediaSession.setActionHandler('play', function () { Host._userPaused = false; resumeAudio(); });
      navigator.mediaSession.setActionHandler('pause', function () {
        Host._userPaused = true;
        var a = window.Listener && window.Listener.remoteAudio;
        if (a) a.pause();
        navigator.mediaSession.playbackState = 'paused';
      });
      navigator.mediaSession.setActionHandler('stop', function () {
        if (window.ListeningScreen) window.ListeningScreen._leave();
      });
    } catch (e) {}
  }

  function clearMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      ['play', 'pause', 'stop'].forEach(function (a) { navigator.mediaSession.setActionHandler(a, null); });
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
    } catch (e) {}
  }

  /* ---------- phone back button ---------- */
  function onPop() {
    if (!Host.active) return;
    if (Host.overlayOpen) Host.close(); else Host.open('student-dashboard.html');
    try { history.pushState({ lcGuard: true }, ''); } catch (e) {}
  }

  /* ---------- public ---------- */
  Host.start = function (room, roomId) {
    if (Host.active) return;
    build();
    Host.active = true;
    Host._userPaused = false;
    Host.roomId = roomId;
    Host.roomCode = String((room && room.code) || '').toUpperCase();
    document.getElementById('lcHostTitle').textContent =
      [room.courseCode, room.courseTitle].filter(Boolean).join(' · ') || 'Live class';

    setupMediaSession(room || {});
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', resumeAudio);
    window.addEventListener('pageshow', resumeAudio);
    try { history.pushState({ lcGuard: true }, ''); } catch (e) {}
    window.addEventListener('popstate', onPop);
  };

  Host.setListeningState = function (on) {
    var el = document.getElementById('lcHostAudioState');
    if (el) el.textContent = on ? 'Class audio is playing' : 'Class joined · audio off';
  };

  Host.stop = function () {
    Host.active = false;
    Host.overlayOpen = false;
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', resumeAudio);
    window.removeEventListener('pageshow', resumeAudio);
    window.removeEventListener('popstate', onPop);
    clearMediaSession();
    var wrap = document.getElementById('lcHost');
    if (wrap) wrap.hidden = true;
  };

  /** Show another page on top of the class. Returns false if no class is playing (caller navigates normally). */
  Host.open = function (url) {
    if (!Host.active) return false;
    build();
    var frame = document.getElementById('lcHostFrame');
    var current = frame.getAttribute('data-url');
    if (current !== url) { frame.setAttribute('data-url', url); frame.src = url; }
    document.getElementById('lcHost').hidden = false;
    Host.overlayOpen = true;
    return true;
  };

  /** Back to the class screen. The audio never stopped. */
  Host.close = function () {
    var wrap = document.getElementById('lcHost');
    if (wrap) wrap.hidden = true;
    Host.overlayOpen = false;
  };

  /** A page inside the overlay asked to open a class (e.g. tapped "Join Now"). */
  Host.openRoom = function (idOrCode) {
    if (!Host.active) return false;
    var key = String(idOrCode || '').toUpperCase();
    if (key === String(Host.roomId || '').toUpperCase() || key === Host.roomCode) {
      Host.close();                         // same class: just show it
      return true;
    }
    if (confirm('You are listening to another class. Leave it and open this one?') && window.ListeningScreen) {
      window.ListeningScreen._leave('listening-room.html?id=' + encodeURIComponent(idOrCode));
    }
    return true;
  };

  window.LectureCastHost = Host;
})();
