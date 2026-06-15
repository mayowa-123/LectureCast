/* ============================================================
   LectureCast — schedule.js
   Schedule: week strip, today's lectures, upcoming, countdowns
   ============================================================ */


var auth = window.LectureCastFirebase.auth;
var db = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;
var serverTimestamp = window.LectureCastFirebase.serverTimestamp;

const ScheduleScreen = {
  currentWeekOffset: 0,
  _countdownIntervals: [],

  async init() {
    Guard.requireAuth();
    await AuthState.init();

    this._updateDateLabels();
    this._highlightToday();
    this._startCountdowns();
    this._startElapsedTimer();
    this._bindWeekNav();
    this._bindAddBtn();
  },

  _updateDateLabels() {
    const now  = new Date();
    const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

    const label = document.getElementById('todayDateLabel');
    if (label) {
      label.textContent = `${days[now.getDay()]}, ${months[now.getMonth()]} ${now.getDate()}`;
    }
  },

  _highlightToday() {
    const today = new Date().getDate().toString();
    document.querySelectorAll('.week-day').forEach(el => {
      const num = el.querySelector('.week-day-num')?.textContent;
      if (num === today) el.classList.add('today');
    });
  },

  _startCountdowns() {
    // "Starts in" timers
    document.querySelectorAll('[id^="startsIn"]').forEach(el => {
      // Example: lecture starts at 13:00 today
      const target = new Date();
      target.setHours(13, 0, 0, 0);

      const interval = setInterval(() => {
        const diff = Math.max(0, Math.floor((target - Date.now()) / 1000));
        el.textContent = Utils.formatCountdown(diff);
        if (diff <= 0) clearInterval(interval);
      }, 1000);

      this._countdownIntervals.push(interval);
    });

    // Upcoming class countdown
    const countdownEl = document.getElementById('upcomingCountdown');
    if (countdownEl) {
      const target = new Date();
      target.setHours(11, 0, 0, 0);

      const interval = setInterval(() => {
        const diff = Math.max(0, Math.floor((target - Date.now()) / 1000));
        countdownEl.textContent = Utils.formatCountdown(diff);
        if (diff <= 0) clearInterval(interval);
      }, 1000);

      this._countdownIntervals.push(interval);
    }
  },

  _startElapsedTimer() {
    // Track elapsed time for in-progress lecture
    const elapsedEl = document.querySelector('.lecture-elapsed-text');
    const svgCircle = document.querySelector('.lecture-elapsed-circle circle:last-child');
    const startTime = new Date();
    startTime.setHours(9, 0, 0, 0); // lecture started at 9:00 AM
    const durationSecs = 90 * 60;   // 90 min lecture

    const interval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      if (elapsedEl) {
        const h = Math.floor(elapsed / 3600);
        const m = Math.floor((elapsed % 3600) / 60);
        const s = elapsed % 60;
        const formatted = h > 0
          ? `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`
          : `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
        elapsedEl.innerHTML = `${formatted}<br>elapsed`;
      }

      // Update SVG progress ring
      if (svgCircle) {
        const pct       = Math.min(elapsed / durationSecs, 1);
        const circumf   = 2 * Math.PI * 26; // r=26
        const offset    = circumf - pct * circumf;
        svgCircle.setAttribute('stroke-dashoffset', offset.toFixed(1));
      }

      if (elapsed >= durationSecs) clearInterval(interval);
    }, 1000);

    this._countdownIntervals.push(interval);
  },

  _bindWeekNav() {
    document.getElementById('prevWeekBtn')?.addEventListener('click', () => {
      this.currentWeekOffset--;
      this._updateWeekLabel();
    });
    document.getElementById('nextWeekBtn')?.addEventListener('click', () => {
      this.currentWeekOffset++;
      this._updateWeekLabel();
    });
  },

  _updateWeekLabel() {
    const base  = new Date();
    base.setDate(base.getDate() + this.currentWeekOffset * 7);

    // Find Monday of the week
    const day     = base.getDay();
    const mon     = new Date(base);
    mon.setDate(base.getDate() - (day === 0 ? 6 : day - 1));

    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);

    const fmt = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const el = document.getElementById('weekLabel');
    if (el) el.textContent = `${fmt(mon)} – ${fmt(sun)}`;
  },

  _bindAddBtn() {
    document.getElementById('addScheduleBtn')?.addEventListener('click', () => {
      Toast.info('Add schedule functionality coming soon.');
    });
  },

  destroy() {
    this._countdownIntervals.forEach(clearInterval);
    this._countdownIntervals = [];
  },
};

document.addEventListener('DOMContentLoaded', () => {
  ScheduleScreen.init();
  window.addEventListener('beforeunload', () => ScheduleScreen.destroy());
});

window.ScheduleScreen = ScheduleScreen;
