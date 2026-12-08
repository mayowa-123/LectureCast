/* ============================================================
   LectureCast — student-classes.js
   My Classes page: enrolled classes, upcoming, recently attended.
   All data comes from Firestore. No placeholder content.
   ============================================================ */

var auth = window.LectureCastFirebase.auth;
var db   = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var _currentUser = null;
try {
  var _raw = sessionStorage.getItem('lc_demo_user');
  if (_raw) _currentUser = JSON.parse(_raw);
} catch(e) {}

function scEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

var StudentClassesPage = {
  _unsubs: [],

  init: function() {
    var role = _currentUser ? _currentUser.role : null;
    if (role && role !== 'student') {
      window.location.href = 'lecturer-dashboard.html';
      return;
    }

    var uid = this._uid();
    if (!uid) {
      var msg = '<div class="empty-state"><p>Please sign in to see your classes.</p></div>';
      ['myClassesList', 'upcomingClassesList', 'recentClassesList'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.innerHTML = msg;
      });
      return;
    }

    this._bindActions();
    this._loadEnrolledAndUpcoming(uid);
    this._loadRecentClasses(uid);
    this._bindNotifications();
  },

  _uid: function() {
    return (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid) || null;
  },

  /**
   * Show a clear error instead of leaving the page blank or stale.
   * Firestore reports a missing index as 'failed-precondition' with a link to create it.
   */
  _showError: function(containerId, err) {
    var el = document.getElementById(containerId);
    if (!el) return;
    console.error('[MyClasses] ' + containerId + ' failed:', err);

    var msg = (err && err.message) || '';
    var needsIndex = err && (err.code === 'failed-precondition' || /index/i.test(msg));
    var link = (msg.match(/https:\/\/console\.firebase\.google\.com\S*/) || [])[0];

    if (needsIndex) {
      el.innerHTML = '<div class="empty-state"><p>Setup needed: this list requires a Firestore index.</p>' +
        (link ? '<p><a href="' + scEsc(link.replace(/[.,)]+$/, '')) + '" target="_blank" rel="noopener" class="text-primary font-semibold">Tap here to create it</a>, wait a minute, then reload.</p>' : '') +
        '</div>';
    } else {
      el.innerHTML = '<div class="empty-state"><p>Could not load this list. Check your connection and try again.</p></div>';
    }
  },

  /**
   * One listener feeds both "My Classes" and "Upcoming Classes".
   */
  _loadEnrolledAndUpcoming: function(uid) {
    var self = this;

    // Keep the last useful screen visible while the network reconnects.
    if (window.LectureCastOfflineUI) {
      window.LectureCastOfflineUI.getPageCache('student-classes:' + uid).then(function(cached) {
        if (!cached || !Array.isArray(cached.rooms)) return;
        self._enrolledRooms = cached.rooms;
        self._renderEnrolledClasses(cached.rooms);
        self._renderUpcomingClasses(cached.rooms.filter(function(r) { return ScheduleUtil.hasSchedule(r); }));
      }).catch(function() {});
    }

    var unsub = db.collectionGroup('enrollments')
      .where('studentId', '==', uid)
      .where('status', '==', 'active')
      .onSnapshot(function(enrollmentSnap) {
        var previous = self._enrollmentIds || {};
        var current = {};
        enrollmentSnap.docs.forEach(function(doc) { current[doc.id] = doc; });
        var changes = enrollmentSnap.docChanges();
        var changed = changes.filter(function(change) {
          return change.type === 'added' || change.type === 'modified';
        }).map(function(change) { return change.doc; });
        var removed = changes.filter(function(change) { return change.type === 'removed'; })
          .map(function(change) { return change.doc.id; });
        // Some SDK/browser combinations restore a snapshot without useful
        // change records. Fall back once, not on every metadata callback.
        if (!self._enrollmentIds || (!changed.length && !removed.length && Object.keys(previous).length !== enrollmentSnap.docs.length)) {
          changed = enrollmentSnap.docs;
        }
        self._enrollmentIds = current;

        var known = self._enrolledRooms || [];
        var roomPromises = changed.map(function(doc) {
          var roomRef = doc.ref.parent.parent;
          return roomRef.get().then(function(roomSnap) {
            if (!roomSnap.exists) return null;
            var data = roomSnap.data();
            data.id = roomSnap.id;
            return data;
          }).catch(function() { return null; });
        });

        Promise.all(roomPromises).then(function(rooms) {
          var byId = {};
          known.forEach(function(r) { if (r && r.id) byId[r.id] = r; });
          rooms.filter(function(r) { return r; }).forEach(function(r) { byId[r.id] = r; });
          removed.forEach(function(enrollmentId) {
            var doc = previous[enrollmentId];
            if (doc && doc.ref && doc.ref.parent && doc.ref.parent.parent) delete byId[doc.ref.parent.parent.id];
          });
          var valid = Object.keys(byId).map(function(id) { return byId[id]; });
          self._enrolledRooms = valid;
          self._renderEnrolledClasses(valid);
          self._renderUpcomingClasses(valid.filter(function(r) { return ScheduleUtil.hasSchedule(r); }));
          if (window.LectureCastOfflineUI) window.LectureCastOfflineUI.cachePage('student-classes:' + uid, { rooms: valid }).catch(function() {});
        });
      }, function(err) {
        // Do not replace usable cached content with a reconnect error.
        if (!self._enrolledRooms || !self._enrolledRooms.length) {
          self._showError('myClassesList', err);
          self._showError('upcomingClassesList', err);
        }
      });

    this._unsubs.push(unsub);
  },

  _renderEnrolledClasses: function(rooms) {
    var container = document.getElementById('myClassesList');
    if (!container) return;

    if (!rooms.length) {
      container.innerHTML = '<div class="empty-state"><p>No classes yet. Go to the Dashboard and join a class with a room code.</p></div>';
      return;
    }

    container.innerHTML = rooms.map(function(room) {
      var isLive = room.status === 'live';
      var statusBadge = isLive
        ? '<span class="badge badge-success" style="font-size:0.6875rem"><span class="dot dot-success" style="width:6px; height:6px"></span>Online</span>'
        : '<span class="badge badge-muted" style="font-size:0.6875rem"><span class="dot dot-muted" style="width:6px; height:6px"></span>Offline</span>';

      var joinBtn = isLive
        ? '<button class="btn btn-primary btn-sm" data-action="join" data-id="' + scEsc(room.id) + '">Join Now</button>'
        : '';

      var meta = [room.lecturerName, room.faculty].filter(function(v) { return v; }).map(scEsc).join(' · ');

      return '' +
        '<div class="class-card">' +
          '<div class="class-card-icon"' + (isLive ? '' : ' style="background:var(--surface-2); color:var(--text-muted)"') + '>' +
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              (isLive
                ? '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'
                : '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>') +
            '</svg>' +
          '</div>' +
          '<div class="class-card-body">' +
            '<div class="class-card-code"' + (!isLive ? ' style="color:var(--text-muted)"' : '') + '>' + scEsc(room.courseCode || '') + '</div>' +
            '<div class="class-card-name">' + scEsc(room.courseTitle || '') + '</div>' +
            (meta ? '<div class="class-card-meta">' + meta + '</div>' : '') +
            '<div style="display:flex; align-items:center; gap:8px; margin-top:6px">' +
              '<span class="room-code">' + scEsc(room.code || '') + '</span>' + statusBadge +
            '</div>' +
          '</div>' +
          '<div class="class-card-action" style="display:flex; flex-direction:column; gap:6px; align-items:flex-end">' +
            joinBtn +
            '<button class="btn btn-text btn-sm" style="color:var(--danger)" data-action="drop" data-id="' + scEsc(room.id) + '" data-code="' + scEsc(room.courseCode || 'this class') + '">Drop</button>' +
          '</div>' +
        '</div>';
    }).join('');
  },

  _renderUpcomingClasses: function(rooms) {
    var container = document.getElementById('upcomingClassesList');
    if (!container) return;

    var upcoming = rooms.map(function(room) {
      return { room: room, next: ScheduleUtil.nextOccurrence(room.schedule) };
    }).filter(function(x) { return x.next; })
      .sort(function(a, b) { return a.next.start - b.next.start; })
      .slice(0, 5);

    if (!upcoming.length) {
      container.innerHTML = '<div class="empty-state"><p>No upcoming classes. Your lecturers have not set times yet.</p></div>';
      return;
    }

    container.innerHTML = upcoming.map(function(x) {
      var room = x.room, sched = room.schedule;
      var when = ScheduleUtil.dayLabel(x.next.daysAway, x.next.start) + ', ' + ScheduleUtil.range(sched) + (sched.venue ? ' · ' + sched.venue : '');
      var live = room.status === 'live'
        ? '<span class="badge badge-success" style="font-size:0.6875rem; margin-top:4px">LIVE now</span>' : '';
      return '' +
        '<div class="class-card">' +
          '<div class="class-card-icon" style="background:var(--surface-2); color:var(--text-muted)">' +
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>' +
            '</svg>' +
          '</div>' +
          '<div class="class-card-body">' +
            '<div class="class-card-code" style="color:var(--text-muted)">' + scEsc(room.courseCode || '') + '</div>' +
            '<div class="class-card-name">' + scEsc(room.courseTitle || '') + '</div>' +
            '<div class="class-card-meta" style="font-size:0.75rem">' + scEsc(when) + '</div>' + live +
          '</div>' +
        '</div>';
    }).join('');
  },

  /**
   * Recently attended (last 30 days), from attendance records.
   */
  _loadRecentClasses: function(uid) {
    var self = this;

    if (window.LectureCastOfflineUI) {
      window.LectureCastOfflineUI.getPageCache('student-recent-classes:' + uid).then(function(cached) {
        if (Array.isArray(cached)) self._renderRecentClasses(cached);
      }).catch(function() {});
    }

    var thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    var unsub = db.collection(Collections.ATTENDANCE)
      .where('studentId', '==', uid)
      .onSnapshot(function(attendanceSnap) {

        var seen = {};
        var roomPromises = [];

        // Newest first, last 30 days, at most 50 (done here so no Firestore index is required)
        var ms = function(d) {
          var t = d.data().joinedAt;
          if (!t) return 0;
          if (t.toMillis) return t.toMillis();
          if (t.toDate) return t.toDate().getTime();
          if (typeof t === 'object' && typeof t.seconds === 'number') return t.seconds * 1000;
          if (typeof t === 'number') return t < 100000000000 ? t * 1000 : t;
          var parsed = Date.parse(t);
          return isNaN(parsed) ? 0 : parsed;
        };
        var recentDocs = attendanceSnap.docs
          .filter(function(d) { return ms(d) >= thirtyDaysAgo.getTime(); })
          .sort(function(a, b) { return ms(b) - ms(a); })
          .slice(0, 50);

        recentDocs.forEach(function(doc) {
          var roomId = doc.data().roomId;
          if (!roomId || seen[roomId]) return;
          seen[roomId] = true;
          roomPromises.push(
            db.collection(Collections.ROOMS).doc(roomId).get()
              .then(function(snap) {
                if (!snap.exists) return null;
                var data = snap.data();
                data.id = snap.id;
                return data;
              })
              .catch(function() { return null; })
          );
        });

        Promise.all(roomPromises).then(function(rooms) {
          var valid = rooms.filter(function(r) { return r; });
          self._renderRecentClasses(valid);
          if (window.LectureCastOfflineUI) window.LectureCastOfflineUI.cachePage('student-recent-classes:' + uid, valid).catch(function() {});
        });
      }, function(err) {
        if (!self._recentClassesLoaded) self._showError('recentClassesList', err);
      });

    this._unsubs.push(unsub);
  },

  _renderRecentClasses: function(rooms) {
    var container = document.getElementById('recentClassesList');
    if (!container) return;

    if (!rooms.length) {
      container.innerHTML = '<div class="empty-state"><p>No recent classes</p></div>';
      return;
    }

    this._recentClassesLoaded = true;
    container.innerHTML = rooms.slice(0, 5).map(function(room) {
      return '' +
        '<div class="class-card">' +
          '<div class="class-card-icon">' +
            '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>' +
            '</svg>' +
          '</div>' +
          '<div class="class-card-body">' +
            '<div class="class-card-code">' + scEsc(room.courseCode || '') + '</div>' +
            '<div class="class-card-name">' + scEsc(room.courseTitle || '') + '</div>' +
            '<div style="margin-top:4px"><span class="room-code" style="font-size:0.6875rem">' + scEsc(room.code || '') + '</span></div>' +
          '</div>' +
          '<div class="class-card-action">' +
            '<div style="background:var(--success-light); border-radius:var(--radius); padding:8px 10px; text-align:center">' +
              '<div style="display:flex; align-items:center; gap:4px; color:var(--success); font-size:0.8125rem; font-weight:700">' +
                '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' +
                'Attended' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
    }).join('');
  },

  /**
   * Buttons use data attributes (no inline onclick with user-provided text).
   */
  _bindActions: function() {
    var self = this;
    var list = document.getElementById('myClassesList');
    if (!list) return;
    list.addEventListener('click', function(e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      if (btn.dataset.action === 'join') self.joinClass(btn.dataset.id);
      if (btn.dataset.action === 'drop') self.dropClass(btn.dataset.id, btn.dataset.code);
    });
  },

  joinClass: async function(roomId) {
    var uid = this._uid();
    if (!uid) {
      Toast.error('Please sign in first.');
      return;
    }

    var isEnrolled = await EnrollmentManager.isEnrolled(uid, roomId);
    if (!isEnrolled) {
      Toast.error('You are no longer enrolled in this class.');
      return;
    }

    window.location.href = 'listening-room.html?id=' + encodeURIComponent(roomId);
  },

  dropClass: async function(roomId, courseCode) {
    var uid = this._uid();
    if (!uid) return;

    if (!confirm('Drop ' + courseCode + '? You can re-enroll later.')) return;

    try {
      await EnrollmentManager.dropClass(uid, roomId);
      Toast.success('Dropped ' + courseCode);
    } catch(e) {
      console.error('[Classes] drop failed:', e);
      Toast.error(userFriendlyError(e, 'We could not remove this class right now. Please try again.'));
    }
  },

  _bindNotifications: function() {
    var notifBtn = document.getElementById('notifBtn');
    if (notifBtn) {
      notifBtn.addEventListener('click', function() {
        Toast.info('No notifications yet');
      });
    }
  },

  destroy: function() {
    this._unsubs.forEach(function(u) { try { u(); } catch(e) {} });
    this._unsubs = [];
  },
};

document.addEventListener('DOMContentLoaded', function() {
  StudentClassesPage.init();
});

window.addEventListener('beforeunload', function() {
  StudentClassesPage.destroy();
});

window.StudentClassesPage = StudentClassesPage;
