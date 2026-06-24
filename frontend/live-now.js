/* ============================================================
   LectureCast — live-now.js
   Real-time live rooms from Firestore
   ============================================================ */

var auth = window.LectureCastFirebase.auth;
var db   = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var LiveNow = {
  _unsubRooms: null,

  init: function() {
    console.log('[LiveNow] Initializing...');
    this._loadLiveRooms();
  },

  /**
   * Load all LIVE rooms from Firestore
   */
  _loadLiveRooms: function() {
    var self = this;
    if (this._unsubRooms) this._unsubRooms();

    console.log('[LiveNow] Loading live rooms...');

    this._unsubRooms = db.collection(Collections.ROOMS)
      .where('status', '==', 'live')
      .onSnapshot(function(snap) {
        // Sort manually by startedAt desc (to avoid index requirement for multiple fields)
        var rooms = snap.docs.map(function(doc) {
          var data = doc.data();
          data.id = doc.id;
          return data;
        }).sort(function(a, b) {
          var tA = (a.startedAt && a.startedAt.toMillis) ? a.startedAt.toMillis() : 0;
          var tB = (b.startedAt && b.startedAt.toMillis) ? b.startedAt.toMillis() : 0;
          return tB - tA;
        });

        console.log('[LiveNow] Found', rooms.length, 'live rooms');
        self._renderRooms(rooms);
        self._renderTrending(rooms.slice(0, 2)); // Top 2 for trending
      }, function(err) {
        console.warn('[LiveNow] Error loading rooms:', err);
        Toast.error('Could not load live classes');
      });
  },

  /**
   * Render live rooms
   */
  _renderRooms: function(rooms) {
    var container = document.getElementById('liveRoomsContainer');
    if (!container) return;

    if (!rooms.length) {
      container.innerHTML = `
        <div class="card" style="display:flex; align-items:center; gap:12px; padding:16px">
          <div style="width:40px; height:40px; border-radius:var(--radius); background:var(--primary-light); display:flex; align-items:center; justify-content:center; flex-shrink:0">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
              <line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
          </div>
          <div style="flex:1">
            <div style="font-size:0.875rem; font-weight:600; margin-bottom:2px">No active lectures right now</div>
            <div style="font-size:0.8125rem; color:var(--text-muted)">There are no live lectures at the moment. Check your schedule to see upcoming classes.</div>
          </div>
          <button class="btn btn-outline btn-sm" onclick="window.location.href='schedule.html'">View Schedule</button>
        </div>
      `;
      return;
    }

    container.innerHTML = rooms.map(function(r) {
      var startTime = r.startedAt && r.startedAt.toDate 
        ? r.startedAt.toDate().toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'})
        : 'Now';
      
      return `
        <div class="available-room-card">
          <div style="width:44px; height:44px; border-radius:var(--radius); background:var(--surface); display:flex; align-items:center; justify-content:center; flex-shrink:0">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/>
              <line x1="4.93" y1="4.93" x2="7.76" y2="7.76"/>
              <line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>
            </svg>
          </div>
          <div class="available-room-info">
            <div class="available-room-code-title">${r.courseCode || 'Course'}</div>
            <div class="available-room-name">${r.courseTitle || 'Untitled'}</div>
            <div class="available-room-meta">${r.lecturerName || 'Lecturer'}</div>
            <div class="available-room-meta">${[r.university, r.faculty, r.department].filter(Boolean).join(' · ')}</div>
            <div style="display:flex; align-items:center; gap:6px; margin-top:4px; font-size:0.75rem; color:var(--text-muted)">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
              </svg>
              ${r.studentCount || 0} students
            </div>
          </div>
          <div class="available-room-actions">
            <div style="display:flex; align-items:center; gap:4px; margin-bottom:4px">
              <span class="dot dot-live dot-success"></span>
              <span style="font-size:0.75rem; font-weight:700; color:var(--error)">LIVE</span>
            </div>
            <span class="room-code">${r.code || ''}</span>
            <button class="btn btn-primary btn-sm w-full" onclick="LiveNow.joinRoom('${r.id}', '${r.courseCode}', '${r.code}')">Join Now</button>
          </div>
        </div>
      `;
    }).join('');
  },

  /**
   * Render trending rooms (most popular)
   */
  _renderTrending: function(rooms) {
    var container = document.querySelector('[id*="trending"]') || null;
    if (!container) return;

    var trendingDiv = document.querySelector('div[style*="overflow-x:auto"]');
    if (!trendingDiv) return;

    if (!rooms.length) {
      trendingDiv.innerHTML = '';
      return;
    }

    trendingDiv.innerHTML = rooms.map(function(r) {
      var startTime = r.startedAt && r.startedAt.toDate 
        ? r.startedAt.toDate().toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit'})
        : 'Now';

      return `
        <div style="min-width:200px; background:var(--bg); border:1px solid var(--border); border-radius:var(--radius-lg); padding:14px; flex-shrink:0; box-shadow:var(--card-shadow)">
          <div style="display:flex; align-items:center; gap:6px; margin-bottom:8px">
            <span style="font-size:0.75rem; font-weight:700; color:var(--primary)">${r.courseCode || 'COURSE'}</span>
            <span style="display:flex; align-items:center; gap:4px; font-size:0.6875rem; font-weight:700; color:var(--error)">
              <span class="dot dot-live dot-success" style="width:6px; height:6px"></span>
              LIVE
            </span>
          </div>
          <div style="font-size:0.875rem; font-weight:600; margin-bottom:4px">${r.courseTitle || 'Untitled'}</div>
          <div style="font-size:0.75rem; color:var(--text-muted); margin-bottom:8px">${r.lecturerName || 'Lecturer'}</div>
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px">
            <span class="room-code" style="font-size:0.75rem">${r.code || ''}</span>
            <span style="font-size:0.75rem; color:var(--text-muted); display:flex; align-items:center; gap:3px">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>
              ${r.studentCount || 0}
            </span>
          </div>
          <button class="btn btn-primary btn-full btn-sm" onclick="LiveNow.joinRoom('${r.id}', '${r.courseCode}', '${r.code}')">Join Now</button>
        </div>
      `;
    }).join('');
  },

  /**
   * Join a room (navigate to listening room)
   */
  joinRoom: function(roomId, courseCode, code) {
    console.log('[LiveNow] Joining room:', roomId);
    Toast.success('Joining class...');
    setTimeout(function() {
      window.location.href = 'listening-room.html?id=' + roomId;
    }, 500);
  },

  destroy: function() {
    if (this._unsubRooms) this._unsubRooms();
  },
};

document.addEventListener('DOMContentLoaded', function() {
  LiveNow.init();
});

window.addEventListener('beforeunload', function() {
  LiveNow.destroy();
});

window.LiveNow = LiveNow;
