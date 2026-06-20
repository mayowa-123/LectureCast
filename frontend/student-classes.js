/* ============================================================
   LectureCast — student-classes.js (NEW)
   My Classes page: Load enrolled classes, upcoming, recent
   ============================================================ */

var auth = window.LectureCastFirebase.auth;
var db   = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var _currentUser = null;
try {
  var _raw = sessionStorage.getItem('lc_demo_user');
  if (_raw) _currentUser = JSON.parse(_raw);
} catch(e) {}

var StudentClassesPage = {
  _unsubClasses: null,

  init: function() {
    var role = _currentUser ? _currentUser.role : null;
    if (role && role !== 'student') {
      window.location.href = 'lecturer-dashboard.html';
      return;
    }

    console.log('[MyClasses] Initializing...');
    this._loadEnrolledClasses();
    this._loadUpcomingClasses();
    this._loadRecentClasses();
    this._bindNotifications();
  },

  /**
   * Load all enrolled classes (live + offline)
   */
  _loadEnrolledClasses: function() {
    var self = this;
    
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;

    console.log('[MyClasses] Loading enrolled classes for:', uid);

    db.collectionGroup('enrollments')
      .where('studentId', '==', uid)
      .where('status', '==', 'active')
      .onSnapshot(function(enrollmentSnap) {
        
        var roomPromises = enrollmentSnap.docs.map(function(doc) {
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
          var validRooms = rooms.filter(r => r);
          console.log('[MyClasses] Loaded', validRooms.length, 'enrolled classes');
          self._renderEnrolledClasses(validRooms);
        });
      });
  },

  _renderEnrolledClasses: function(rooms) {
    var container = document.getElementById('myClassesList');
    if (!container) return;

    if (!rooms.length) {
      container.innerHTML = '<div class="empty-state"><p>No classes enrolled yet. Go to Dashboard to find and join classes.</p></div>';
      return;
    }

    container.innerHTML = rooms.map(function(room) {
      var isLive = room.status === 'live';
      var statusBadge = isLive 
        ? '<span class="badge badge-success" style="font-size:0.6875rem"><span class="dot dot-success" style="width:6px; height:6px"></span>Online</span>'
        : '<span class="badge badge-muted" style="font-size:0.6875rem"><span class="dot dot-muted" style="width:6px; height:6px"></span>Offline</span>';

      var joinBtn = isLive
        ? `<button class="btn btn-primary btn-sm" onclick="StudentClassesPage.joinClass('${room.id}')">
             <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
               <polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
             </svg>
             Join Now
           </button>`
        : '';

      return `
        <div class="class-card">
          <div class="class-card-icon" ${isLive ? '' : 'style="background:var(--surface-2); color:var(--text-muted)"'}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              ${isLive ? '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>' : '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>'}
            </svg>
          </div>
          <div class="class-card-body">
            <div class="class-card-code" ${!isLive ? 'style="color:var(--text-muted)"' : ''}>${room.courseCode || 'Course'}</div>
            <div class="class-card-name">${room.courseTitle || 'Untitled'}</div>
            <div class="class-card-meta">${room.lecturerName || 'Lecturer'} · ${room.faculty || 'Faculty'}</div>
            <div style="display:flex; align-items:center; gap:8px; margin-top:6px">
              <span class="room-code">${room.code || ''}</span>
              ${statusBadge}
            </div>
          </div>
          <div class="class-card-action" style="display:flex; flex-direction:column; gap:6px; align-items:flex-end">
            ${joinBtn}
            <button class="btn btn-text btn-sm" onclick="StudentClassesPage.dropClass('${room.id}', '${room.courseCode}')" style="color:var(--danger)">Drop</button>
          </div>
        </div>
      `;
    }).join('');
  },

  /**
   * Load upcoming classes (next 7 days)
   */
  _loadUpcomingClasses: function() {
    var self = this;
    
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;

    // Get enrolled classes, then filter for schedule
    db.collectionGroup('enrollments')
      .where('studentId', '==', uid)
      .where('status', '==', 'active')
      .limit(20)
      .onSnapshot(function(enrollmentSnap) {
        
        var roomPromises = enrollmentSnap.docs.map(function(doc) {
          var roomRef = doc.ref.parent.parent;
          return roomRef.get().then(function(roomSnap) {
            if (roomSnap.exists) {
              return { id: roomSnap.id, ...roomSnap.data() };
            }
            return null;
          });
        });

        Promise.all(roomPromises).then(function(rooms) {
          var upcomingRooms = rooms.filter(r => r && r.status === 'upcoming');
          self._renderUpcomingClasses(upcomingRooms);
        });
      });
  },

  _renderUpcomingClasses: function(rooms) {
    var container = document.getElementById('upcomingClassesList');
    if (!container) return;

    if (!rooms.length) {
      container.innerHTML = '<div class="empty-state"><p>No upcoming classes</p></div>';
      return;
    }

    container.innerHTML = rooms.slice(0, 5).map(function(room) {
      return `
        <div class="class-card">
          <div class="class-card-icon" style="background:var(--surface-2); color:var(--text-muted)">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
          </div>
          <div class="class-card-body">
            <div class="class-card-code" style="color:var(--text-muted)">${room.courseCode || 'Course'}</div>
            <div class="class-card-name">${room.courseTitle || 'Untitled'}</div>
            <div class="class-card-meta" style="display:flex; align-items:center; gap:4px; font-size:0.75rem">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              ${room.scheduledTime || 'Soon'}
            </div>
          </div>
        </div>
      `;
    }).join('');
  },

  /**
   * Load recent classes (classes attended in last 30 days)
   */
  _loadRecentClasses: function() {
    var self = this;
    
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;

    var thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    db.collection(Collections.ATTENDANCE)
      .where('studentId', '==', uid)
      .where('joinedAt', '>=', thirtyDaysAgo)
      .orderBy('joinedAt', 'desc')
      .limit(50)
      .onSnapshot(function(attendanceSnap) {
        
        // Get unique rooms
        var roomIds = new Set();
        var roomPromises = [];

        attendanceSnap.docs.forEach(function(doc) {
          var roomId = doc.data().roomId;
          if (!roomIds.has(roomId)) {
            roomIds.add(roomId);
            roomPromises.push(
              db.collection(Collections.ROOMS).doc(roomId).get()
                .then(function(snap) {
                  if (snap.exists) {
                    return { id: snap.id, ...snap.data() };
                  }
                  return null;
                })
            );
          }
        });

        Promise.all(roomPromises).then(function(rooms) {
          var validRooms = rooms.filter(r => r);
          self._renderRecentClasses(validRooms);
        });
      });
  },

  _renderRecentClasses: function(rooms) {
    var container = document.getElementById('recentClassesList');
    if (!container) return;

    if (!rooms.length) {
      container.innerHTML = '<div class="empty-state"><p>No recent classes</p></div>';
      return;
    }

    container.innerHTML = rooms.slice(0, 5).map(function(room) {
      return `
        <div class="class-card">
          <div class="class-card-icon">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>
            </svg>
          </div>
          <div class="class-card-body">
            <div class="class-card-code">${room.courseCode || 'Course'}</div>
            <div class="class-card-name">${room.courseTitle || 'Untitled'}</div>
            <div style="display:flex; align-items:center; gap:8px; margin-top:4px">
              <span style="font-size:0.75rem; color:var(--text-muted); display:flex; align-items:center; gap:3px">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                Recently attended
              </span>
              <span class="room-code" style="font-size:0.6875rem">${room.code || ''}</span>
            </div>
          </div>
          <div class="class-card-action">
            <div style="background:var(--success-light); border-radius:var(--radius); padding:8px 10px; text-align:center">
              <div style="display:flex; align-items:center; gap:4px; color:var(--success); font-size:0.8125rem; font-weight:700">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                Attended
              </div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  },

  /**
   * JOIN: Student clicks join button
   */
  joinClass: async function(roomId) {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) {
      Toast.error('Please sign in first.');
      return;
    }

    // Verify still enrolled
    var isEnrolled = await EnrollmentManager.isEnrolled(uid, roomId);
    if (!isEnrolled) {
      Toast.error('You are no longer enrolled in this class.');
      return;
    }

    window.location.href = 'listening-room.html?id=' + roomId;
  },

  /**
   * DROP: Student removes class
   */
  dropClass: async function(roomId, courseCode) {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;

    if (!confirm(`Drop ${courseCode}? You can re-enroll later.`)) return;

    try {
      await EnrollmentManager.dropClass(uid, roomId);
      Toast.success('Dropped ' + courseCode);
    } catch(e) {
      Toast.error('Could not drop class: ' + e.message);
    }
  },

  _bindNotifications: function() {
    var notifBtn = document.getElementById('notifBtn');
    var notifDot = document.getElementById('notifDot');
    
    if (notifBtn) {
      notifBtn.addEventListener('click', function() {
        Toast.info('Notifications coming soon');
      });
    }
  },

  destroy: function() {
    if (this._unsubClasses) this._unsubClasses();
  },
};

document.addEventListener('DOMContentLoaded', function() {
  StudentClassesPage.init();
});

window.addEventListener('beforeunload', function() {
  StudentClassesPage.destroy();
});

window.StudentClassesPage = StudentClassesPage;
