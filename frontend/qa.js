/* ============================================================
   LectureCast — qa.js
   Live class chat: students post, like, and see lecturer answers in real time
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
  _chatRef:  null,
  chatOpen:  true,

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
    this._listenChatState();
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

  _listenChatState: function() {
    var self = this;
    this._chatRef = rtdb.ref(RTPaths.room(this.roomId) + '/chatOpen');
    this._chatRef.on('value', function(snap) {
      self.chatOpen = snap.val() !== false;
      self._renderChatState();
    });
  },

  _renderChatState: function() {
    var input = document.getElementById('questionInput');
    var button = document.getElementById('sendQuestionBtn');
    var status = document.getElementById('chatStatus');
    var connected = navigator.onLine !== false;
    var canPost = this.chatOpen && connected;
    if (input) {
      input.disabled = !canPost;
      input.placeholder = this.chatOpen ? (connected ? 'Message everyone…' : 'Connect to the internet to chat') : 'Chat paused by the lecturer';
    }
    if (button) button.disabled = !canPost;
    if (status) status.textContent = !connected
      ? 'Chat needs an internet connection.'
      : (this.chatOpen ? 'Messages are shared with everyone. Only the lecturer sees matric numbers.' : 'The lecturer has paused new messages. You can still read the chat.');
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
        '<p>No messages yet. Start the class conversation.</p></div>';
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
    var text = input ? input.value.trim() : '';
    if (!text) { Toast.error('Please type a message first.'); return; }
    if (text.length > 500) { Toast.error('Please keep your message under 500 characters.'); return; }
    if (!this.chatOpen) { Toast.info('The lecturer has paused new messages.'); return; }
    if (navigator.onLine === false) { Toast.info('Connect to the internet before sending a message.'); return; }
    var user = auth.currentUser;
    if (!user) { Toast.error('Please sign in again before sending a message.'); return; }
    var btn = document.getElementById('sendQuestionBtn');
    setLoading(btn, true);
    try {
      var token = await user.getIdToken();
      var response = await fetch('/api/rooms/' + encodeURIComponent(this.roomId) + '/messages', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text })
      });
      var result = await response.json().catch(function() { return {}; });
      if (!response.ok || result.success === false) {
        if (result.message === 'chat_closed') {
          this.chatOpen = false;
          this._renderChatState();
          throw new Error('The lecturer has paused new messages.');
        }
        throw new Error(result.message || 'Could not send your message.');
      }
      if (input) input.value = '';
      Toast.success('Message sent to the class.');
    } catch(e) {
      Toast.error(e.message || 'Could not send your message.');
    } finally {
      setLoading(btn, false);
      this._renderChatState();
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
    window.addEventListener('online', function() { self._renderChatState(); });
    window.addEventListener('offline', function() { self._renderChatState(); });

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

  destroy: function() {
    if (this._ref) this._ref.off();
    if (this._chatRef) this._chatRef.off();
    if (this._timer) clearInterval(this._timer);
  },
};

document.addEventListener('DOMContentLoaded', function() { QAScreen.init(); });
window.addEventListener('beforeunload', function() { QAScreen.destroy(); });
window.QAScreen = QAScreen;
