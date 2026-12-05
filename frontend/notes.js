/* ============================================================
   LectureCast — notes.js
   Live notes: real-time sync from Realtime DB, in-app save, share
   ============================================================ */

var rtdb    = window.LectureCastFirebase.rtdb;
var RTPaths = window.LectureCastFirebase.RTPaths;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

var NotesScreen = {
  roomId:   null,
  roomData: null,
  content:  '',
  _ref:     null,

  init: function() {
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

    this._listenNotes();
    this._bindUI();
  },

  _listenNotes: function() {
    var self = this;
    var applyData = function(data) {
      if (!data) {
        var el = document.getElementById('notesContent');
        if (el) el.innerHTML = '<p style="color:var(--text-muted); font-style:italic">Waiting for lecturer to start typing notes…</p><span class="typing-cursor"></span>';
        return;
      }
      self.content = data.content || '';
      self._renderContent(self.content);
      var updEl = document.getElementById('lastUpdated');
      if (updEl && data.updatedAt) {
        var ago = Math.round((Date.now() - data.updatedAt) / 60000);
        var agoStr = ago < 1 ? 'just now' : ago + ' min ago';
        updEl.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> Last updated: ' + agoStr;
      }
      self._flashCursor();
    };
    if (window.LectureCastOffline) {
      window.LectureCastOffline.get('rtdb:snapshot', 'notes:' + this.roomId)
        .then(function(row) { if (row) applyData(row.data); })
        .catch(function() {});
    }
    this._ref = rtdb.ref(RTPaths.roomNotes(this.roomId));
    this._ref.on('value', function(snap) {
      var data = snap.val();
      applyData(data);
      if (data && window.LectureCastOffline) {
        window.LectureCastOffline.put('rtdb:snapshot', 'notes:' + self.roomId, data, { roomId: self.roomId, path: RTPaths.roomNotes(self.roomId) }).catch(function() {});
      }
    });
  },

  _renderContent: function(text) {
    var el = document.getElementById('notesContent');
    if (!el) return;

    // Basic markdown-like formatting
    var html = text
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')
      .replace(/\*(.+?)\*/g,'<em>$1</em>')
      .replace(/^# (.+)$/gm,'<h1>$1</h1>')
      .replace(/^## (.+)$/gm,'<h2>$1</h2>')
      .replace(/^### (.+)$/gm,'<h3>$1</h3>')
      .replace(/^- (.+)$/gm,'<li>$1</li>')
      .replace(/\n/g,'<br>');

    el.innerHTML = html + '<span class="typing-cursor" id="typingCursor"></span>';
  },

  _flashCursor: function() {
    var cursor = document.getElementById('typingCursor');
    if (!cursor) return;
    cursor.style.display = 'inline-block';
    clearTimeout(this._cursorTimeout);
    this._cursorTimeout = setTimeout(function() {
      var c = document.getElementById('typingCursor');
      if (c) c.style.display = 'none';
    }, 3000);
  },

  _bindUI: function() {
    var self = this;
    var dlBtn = document.getElementById('downloadNotesBtn');
    var shBtn = document.getElementById('shareNotesBtn');
    if (dlBtn) dlBtn.addEventListener('click', function() { self._saveInLectureCast(); });
    if (shBtn) shBtn.addEventListener('click', function() { self._share(); });
  },

  _saveInLectureCast: function() {
    if (!this.content) { Toast.error('No notes to save yet.'); return; }
    var save = window.LectureCastDownloads && window.LectureCastDownloads.saveNote;
    if (!save) { Toast.error('Offline saving is not available right now.'); return; }
    save(this.content, {
      roomId: this.roomId,
      courseCode: this.roomData && this.roomData.courseCode || '',
      courseTitle: this.roomData && this.roomData.courseTitle || '',
      lecturerName: this.roomData && this.roomData.lecturerName || 'Lecturer',
      savedAt: Date.now()
    }).then(function() {
      Toast.success('Notes saved in LectureCast for offline access.');
    }).catch(function() {
      Toast.error('Could not save notes on this device.');
    });
  },

  _share: async function() {
    if (!this.content) { Toast.error('No notes to share yet.'); return; }
    if (navigator.share) {
      try {
        await navigator.share({
          title: ((this.roomData && this.roomData.courseCode) || 'Lecture') + ' Notes',
          text:  this.content,
        });
        return;
      } catch(e) {}
    }
    // Fallback: copy to clipboard
    try {
      await navigator.clipboard.writeText(this.content);
      Toast.success('Notes copied to clipboard!');
    } catch(e) {
      Toast.error('Could not share notes.');
    }
  },

  destroy: function() {
    if (this._ref) this._ref.off();
    clearTimeout(this._cursorTimeout);
  },
};

document.addEventListener('DOMContentLoaded', function() { NotesScreen.init(); });
window.addEventListener('beforeunload', function() { NotesScreen.destroy(); });
window.NotesScreen = NotesScreen;
