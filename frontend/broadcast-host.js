/* ============================================================
   LectureCast — broadcast-host.js
   Keeps the class LIVE while the lecturer uses the rest of the app.

   The broadcast page never navigates away. Other pages (dashboard,
   rooms, etc.) open in a full-screen frame on top of it, under a red
   "ON AIR" bar. Also protects the class from being ended by accident
   (refresh, closing the tab, phone back button) and tries to restore
   the microphone if the phone interrupted it.

   Load AFTER broadcast.js:  <script src="broadcast-host.js"></script>
   ============================================================ */

(function () {
  // Only the page that owns the microphone acts as host
  if (window.self !== window.top) return;

  var noop = function () {};
  var Host = {
    active: false,
    overlayOpen: false,
    roomId: null,
    _built: false,
    _countTimer: null
  };

  /* ---------- overlay ---------- */
  function build() {
    if (Host._built) return;
    Host._built = true;

    var style = document.createElement('style');
    style.textContent =
      '#lcbHost{position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;background:var(--bg,#fff)}' +
      '#lcbHost[hidden]{display:none}' +
      '#lcbBar{display:flex;align-items:center;gap:10px;padding:calc(8px + env(safe-area-inset-top,0px)) 12px 8px;' +
        'background:#fef2f2;border-bottom:1px solid #fecaca}' +
      '#lcbBar .lcb-dot{width:10px;height:10px;border-radius:50%;background:#ef4444;flex:none;animation:lcbPulse 1.2s infinite}' +
      '@keyframes lcbPulse{0%,100%{opacity:1}50%{opacity:.3}}' +
      '#lcbBar .lcb-info{flex:1;min-width:0;line-height:1.2;color:#111}' +
      '#lcbBar .lcb-info strong{display:block;font-size:.875rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#lcbBar .lcb-info small{font-size:.7rem;color:#666}' +
      '#lcbBar button{border:0;border-radius:8px;padding:8px 12px;font-size:.8125rem;font-weight:600;cursor:pointer}' +
      '#lcbReturn{background:#0f766e;color:#fff}' +
      '#lcbEnd{background:transparent;color:#dc2626;border:1px solid #dc2626!important}' +
      '#lcbFrame{flex:1;width:100%;border:0;background:var(--bg,#fff)}';
    document.head.appendChild(style);

    var wrap = document.createElement('div');
    wrap.id = 'lcbHost';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div id="lcbBar">' +
        '<span class="lcb-dot"></span>' +
        '<div class="lcb-info"><strong id="lcbTitle">ON AIR</strong><small id="lcbSub">You are live</small></div>' +
        '<button id="lcbReturn" type="button">Class</button>' +
        '<button id="lcbEnd" type="button">End</button>' +
      '</div>' +
      '<iframe id="lcbFrame" title="LectureCast"></iframe>';
    document.body.appendChild(wrap);

    document.getElementById('lcbReturn').addEventListener('click', function () { Host.close(); });
    document.getElementById('lcbEnd').addEventListener('click', function () {
      var n = (document.getElementById('studentCount') || {}).textContent || '0';
      if (!confirm('End the class for all ' + n + ' connected students?')) return;
      Host.close();
      if (window.BroadcastScreen) window.BroadcastScreen._stopBroadcast();
    });
  }

  function updateCount() {
    var n = (document.getElementById('studentCount') || {}).textContent || '0';
    var sub = document.getElementById('lcbSub');
    if (sub) sub.textContent = 'You are live · ' + n + ' student' + (n === '1' ? '' : 's') + ' connected';
  }

  /* ---------- microphone safety ---------- */
  function recoverMic() {
    if (!Host.active) return;
    var B = window.Broadcaster, LK = window.LivekitClient;
    if (!B || B.engine !== 'livekit' || !B._room || !LK) return;   // direct mode: nothing to repair
    try {
      var pub = B._room.localParticipant.getTrackPublication(LK.Track.Source.Microphone);
      if (pub && pub.isMuted) return;                               // the lecturer muted on purpose
      var t = pub && pub.track && pub.track.mediaStreamTrack;
      if (t && t.readyState === 'live') return;                     // all good
      var lp = B._room.localParticipant;
      lp.setMicrophoneEnabled(false)
        .then(function () { return lp.setMicrophoneEnabled(true); })
        .then(function () { B._refreshMicStream(); if (window.Toast) Toast.success('Microphone restored.'); })
        .catch(function () { if (window.Toast) Toast.error('Your microphone stopped. Check the browser microphone permission.'); });
    } catch (e) {}
  }

  function onVisible() {
    if (document.visibilityState !== 'visible') return;
    if (window.ScreenAwake && ScreenAwake.enableIfPreferred) { try { ScreenAwake.enableIfPreferred(); } catch (e) {} }
    recoverMic();
  }

  /* ---------- accidental exits ---------- */
  function onBeforeUnload(e) {
    if (!Host.active) return;
    e.preventDefault();
    e.returnValue = '';
    return '';
  }

  function onPop() {
    if (!Host.active) return;
    if (Host.overlayOpen) Host.close(); else Host.open('lecturer-dashboard.html');
    try { history.pushState({ lcbGuard: true }, ''); } catch (e) {}
  }

  /* ---------- public ---------- */
  Host.start = function (room, roomId) {
    if (Host.active) return;
    build();
    Host.active = true;
    Host.roomId = roomId;
    document.getElementById('lcbTitle').textContent =
      'ON AIR · ' + ([room.courseCode, room.courseTitle].filter(Boolean).join(' · ') || 'Live class');
    updateCount();
    Host._countTimer = setInterval(updateCount, 2000);

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', recoverMic);
    window.addEventListener('pageshow', recoverMic);
    window.addEventListener('beforeunload', onBeforeUnload);
    try { history.pushState({ lcbGuard: true }, ''); } catch (e) {}
    window.addEventListener('popstate', onPop);
  };

  Host.stop = function () {
    Host.active = false;
    Host.overlayOpen = false;
    if (Host._countTimer) { clearInterval(Host._countTimer); Host._countTimer = null; }
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', recoverMic);
    window.removeEventListener('pageshow', recoverMic);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('popstate', onPop);
    var wrap = document.getElementById('lcbHost');
    if (wrap) wrap.hidden = true;
  };

  /** Show another page on top of the broadcast. Returns false if the class is not live (caller navigates normally). */
  Host.open = function (url) {
    if (!Host.active) return false;
    build();
    var frame = document.getElementById('lcbFrame');
    if (frame.getAttribute('data-url') !== url) { frame.setAttribute('data-url', url); frame.src = url; }
    document.getElementById('lcbHost').hidden = false;
    Host.overlayOpen = true;
    updateCount();
    return true;
  };

  /** Back to the broadcast screen. The microphone never stopped. */
  Host.close = function () {
    var wrap = document.getElementById('lcbHost');
    if (wrap) wrap.hidden = true;
    Host.overlayOpen = false;
  };

  /** A page inside the overlay asked to open a broadcast (e.g. tapped "Resume" or "Go live"). */
  Host.openRoom = function (roomId) {
    if (!Host.active) return false;
    if (String(roomId) === String(Host.roomId)) {
      Host.close();                       // same class: just show it
    } else {
      alert('You are live in another class. End it first before starting a new one.');
    }
    return true;
  };

  window.LectureCastBroadcastHost = Host;
})();
