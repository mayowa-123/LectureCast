/* ============================================================
   LectureCast — qa.js
   Live Q&A: students ask, like, see lecturer answers in real time
   ============================================================ */

var auth      = window.LectureCastFirebase.auth;
var db        = window.LectureCastFirebase.db;
var rtdb      = window.LectureCastFirebase.rtdb;
var RTPaths   = window.LectureCastFirebase.RTPaths;
var rtdbTimestamp = window.LectureCastFirebase.rtdbTimestamp;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

function qaEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function qaAgo(ts) {
  if (!ts) return '';
  var m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1)  return 'just now';
  if (m < 60) return m + 'm ago';
  var h = Math.floor(m / 60);
  if (h < 24) return h + 'h ago';
  return Math.floor(h / 24) + 'd ago';
}

var QAScreen = {
  roomId:    null,
  roomData:  null,
  questions: [],
  sortOrder: 'newest',
  _ref:      null,

  init: async function() {
    var params = new URLSearchParams(window.location.search);
    this.roomId = params.get('id');

    if (!this.roomId) {
      var cached = sessionStorage.getItem('lc_active_room');
      if (cached) {
        var parsed    = JSON.parse(cached);
        this.roomId   = parsed.id;
        this.roomData = parsed;
      } else {
        window.location.href = 'student-dashboard.html';
        return;
      }
    }

    if (!this.roomData) {
      try {
        var snap = await db.collection('rooms').doc(this.roomId).get();
        if (snap.exists) this.roomData = snap.data();
      } catch(e) {}
    }

    this._updateHeader();
    this._listenQuestions();
    this._bindUI();
    this._timer = setInterval(function() { if (QAScreen.questions.length) QAScreen._render(); }, 60000);
  },

  _updateHeader: function() {
    var r = this.roomData || {};
    var s = function(id,v){ var e=document.getElementById(id); if(e) e.textContent=v; };
    s('qaCourseTitle',   r.courseTitle  || '');
    s('qaLecturerName',  r.lecturerName || 'Lecturer');
    s('courseCodeBadge', r.courseCode   || '');
  },

  _listenQuestions: function() {
    var self = this;
    if (window.LectureCastOffline) {
      window.LectureCastOffline.list('rtdb:question', this.roomId).then(function(rows) {
        if (!rows.length) return;
        self.questions = rows.map(function(row) { return Object.assign({ id: row.id, pending: true }, row.data); });
        self._render();
      }).catch(function() {});
    }
    this._ref = rtdb.ref(RTPaths.roomQuestions(this.roomId));
    this._ref.on('value', function(snap) {
      var remoteQuestions = [];
      snap.forEach(function(child) {
        remoteQuestions.push(Object.assign({ id: child.key }, child.val()));
        if (window.LectureCastOffline) {
          window.LectureCastOffline.put('rtdb:question', child.key, child.val(), { roomId: self.roomId, path: RTPaths.roomQuestions(self.roomId) + '/' + child.key, pending: false }).catch(function() {});
        }
        if (window.LectureCastDownloads) {
          var question = child.val() || {};
          window.LectureCastDownloads.save({
            id: 'question:' + self.roomId + ':' + child.key,
            type: 'question',
            title: 'Class question',
            text: question.text || '',
            roomId: self.roomId,
            courseCode: self.roomData && self.roomData.courseCode || '',
            courseTitle: self.roomData && self.roomData.courseTitle || '',
            lecturerName: self.roomData && self.roomData.lecturerName || 'Lecturer',
            recordedAt: question.timestamp || Date.now()
          }).catch(function() {});
        }
      });
      if (!remoteQuestions.length && navigator.onLine === false) return;
      self.questions = remoteQuestions;
      self._render();
    });
  },

  _render: function() {
    var feed    = document.getElementById('questionsFeed');
    var myUid   = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    var self    = this;
    if (!feed) return;

    // Remove sample placeholder cards
    ['sampleQ1','sampleQ2','sampleQ3'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    });

    if (!this.questions.length) {
      feed.innerHTML = '<div class="empty-state" style="padding:40px 16px">' +
        '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>' +
        '<p>No questions yet. Be the first to ask!</p></div>';
      return;
    }

    var sorted = this.questions.slice().sort(function(a,b) {
      if (self.sortOrder === 'popular') return (b.likes||0) - (a.likes||0);
      return (b.timestamp||0) - (a.timestamp||0);
    });

    feed.innerHTML = sorted.map(function(q) { return self._buildCard(q, myUid); }).join('');

    // Attach like handlers
    feed.querySelectorAll('.like-btn[data-qid]').forEach(function(btn) {
      btn.addEventListener('click', function() { self.toggleLike(btn.dataset.qid); });
    });
  },

  _buildCard: function(q, myUid) {
    var liked  = q.likedBy && q.likedBy[myUid] ? true : false;
    var isOwn  = q.studentId === myUid;
    var colors = ['#3b82f6','#8b5cf6','#f97316','#ef4444','#22c55e','#06b6d4','#f59e0b','#ec4899'];
    var color  = colors[Math.abs((q.studentName||'').charCodeAt(0)||0) % colors.length];
    var init   = (q.studentName||'ST').split(' ').map(function(w){return w[0]||'';}).slice(0,2).join('').toUpperCase();
    var ago    = qaAgo(q.timestamp);
    var lecInit = (this.roomData && this.roomData.lecturerName || 'LC').split(' ').map(function(w){return w[0]||'';}).slice(0,2).join('').toUpperCase();

    return '<div class="question-card" id="qc_' + qaEsc(q.id) + '">' +
      '<div class="question-header">' +
        '<div class="avatar" style="background:' + color + '">' + qaEsc(init) + '</div>' +
        '<div><div class="question-name">' + qaEsc(isOwn ? 'You' : (q.studentName||'Student')) + '</div></div>' +
        '<span class="question-time">' + ago + '</span>' +
      '</div>' +
      '<p class="question-text">' + qaEsc(q.text||'') + '</p>' +
      '<div class="question-footer">' +
        '<button class="like-btn ' + (liked?'liked':'') + '" data-qid="' + qaEsc(q.id) + '">' +
          '<svg width="14" height="14" viewBox="0 0 24 24" fill="' + (liked?'currentColor':'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"/><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>' +
          'Like <span>' + (q.likes||0) + '</span></button>' +
        (q.answered ? '<span class="badge badge-success" style="margin-left:auto"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>Answered</span>' : '') +
      '</div>' +
      (q.answered && q.lecturerAnswer ?
        '<div class="lecturer-response">' +
          '<div class="lecturer-response-header">' +
            '<span class="lecturer-response-label"><div class="avatar" style="background:var(--primary);width:24px;height:24px;font-size:0.625rem">' + qaEsc(lecInit) + '</div>Lecturer Response</span>' +
          '</div>' +
          '<p class="lecturer-response-text">' + qaEsc(q.lecturerAnswer) + '</p>' +
          '<p class="lecturer-response-time">' + qaAgo(q.answeredAt) + '</p>' +
        '</div>' : '') +
    '</div>';
  },

  sendQuestion: async function() {
    var input = document.getElementById('questionInput');
    var text  = input ? input.value.trim() : '';
    if (!text) { Toast.error('Please type a question first.'); return; }
    if (text.length > 500) { Toast.error('Please keep your question under 500 characters.'); return; }

    var uid  = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    var name = _currentUser ? _currentUser.fullName : 'Student';
    var questionId = 'lc-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    var payload = {
      studentId: uid || 'anonymous',
      studentName: name,
      text: text,
      timestamp: Date.now(),
      likes: 0,
      likedBy: {},
      answered: false
    };
    var path = RTPaths.roomQuestions(this.roomId) + '/' + questionId;
    var btn = document.getElementById('sendQuestionBtn');
    setLoading(btn, true);

    try {
      if (window.LectureCastOffline) {
        await window.LectureCastOffline.put('rtdb:question', questionId, payload, { roomId: this.roomId, path: path, pending: true });
      }
      if (navigator.onLine === false) {
        if (!window.LectureCastOfflineUI) throw new Error('Offline storage unavailable');
        await window.LectureCastOfflineUI.queueRtdbSet(path, payload, 'question:' + questionId);
        this.questions.push(Object.assign({ id: questionId, pending: true }, payload));
        this._render();
        Toast.success('Question saved on this device. It will send when online.');
      } else {
        try {
          await rtdb.ref(path).set(payload);
          Toast.success('Question sent!');
        } catch (networkError) {
          if (!window.LectureCastOfflineUI) throw networkError;
          await window.LectureCastOfflineUI.queueRtdbSet(path, payload, 'question:' + questionId);
          this.questions.push(Object.assign({ id: questionId, pending: true }, payload));
          this._render();
          Toast.success('Question saved locally. It will send when online.');
        }
      }
      if (input) input.value = '';
    } catch(e) {
      Toast.error('Could not save question on this device.');
    } finally {
      setLoading(btn, false);
    }
  },

  toggleLike: async function(qId) {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;
    if (navigator.onLine === false) { Toast.info('You are offline. Likes need a connection.'); return; }
    var ref = rtdb.ref(RTPaths.roomQuestions(this.roomId) + '/' + qId);
    try {
      await ref.transaction(function(cur) {
        if (!cur) return cur;
        cur.likedBy = cur.likedBy || {};
        if (cur.likedBy[uid]) { delete cur.likedBy[uid]; cur.likes = Math.max(0, (cur.likes || 0) - 1); }
        else { cur.likedBy[uid] = true; cur.likes = (cur.likes || 0) + 1; }
        return cur;
      });
    } catch(e) {
      Toast.error('Could not update your like. Try again.');
    }
  },

  _bindUI: function() {
    var self = this;

    var sendBtn = document.getElementById('sendQuestionBtn');
    if (sendBtn) sendBtn.addEventListener('click', function() { self.sendQuestion(); });

    var input = document.getElementById('questionInput');
    if (input) input.addEventListener('keydown', function(e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); self.sendQuestion(); }
    });

    var sortBtn = document.getElementById('sortBtn');
    if (sortBtn) sortBtn.addEventListener('click', function() {
      self.sortOrder = self.sortOrder === 'newest' ? 'popular' : 'newest';
      sortBtn.innerHTML = (self.sortOrder === 'newest' ? 'Newest' : 'Popular') +
        ' <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
      self._render();
    });

    ['leaveRoomBtn','leaveRoomBtn2'].forEach(function(id) {
      var btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', function() {
        window.location.href = 'listening-room.html?id=' + self.roomId;
      });
    });
  },

  destroy: function() { if (this._ref) this._ref.off(); if (this._timer) clearInterval(this._timer); },
};

document.addEventListener('DOMContentLoaded', function() { QAScreen.init(); });
window.addEventListener('beforeunload', function() { QAScreen.destroy(); });
window.QAScreen = QAScreen;
