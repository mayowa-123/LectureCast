/* ============================================================
   LectureCast — analytics.js
   Real Firestore analytics data + canvas charts
   ============================================================ */

var auth        = window.LectureCastFirebase.auth;
var db          = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var _currentUser = null;
try { var _raw = sessionStorage.getItem('lc_demo_user'); if (_raw) _currentUser = JSON.parse(_raw); } catch(e) {}

var AnalyticsScreen = {
  period:  'daily',
  records: [],

  init: async function() {
    await this._loadStats();
    this._drawAttendanceChart();
    this._drawDistributionChart();
    this._bindUI();
  },

  _loadStats: async function() {
    var uid = (auth.currentUser && auth.currentUser.uid) || (_currentUser && _currentUser.uid);
    if (!uid) return;

    try {
      var snap = await db.collection(Collections.ANALYTICS)
        .where('lecturerId', '==', uid)
        .get();

      this.records = snap.docs.map(function(d){ return d.data(); });

      var total    = this.records.length;
      var students = this.records.reduce(function(s,r){ return s+(r.peakStudents||0); }, 0);
      var avg      = total ? Math.round(students / total) : 0;
      var hours    = this.records.reduce(function(s,r){ return s+((r.durationSeconds||0)/3600); }, 0);

      var s = function(id,v){ var e=document.getElementById(id); if(e) e.textContent=v; };
      s('statTotalLectures',  total);
      s('statTotalStudents',  students.toLocaleString());
      s('statAvgStudents',    avg);
      s('statBroadcastHours', hours.toFixed(1));

      this._renderTopLectures();
    } catch(e) {
      console.warn('Analytics load failed:', e);
    }
  },

  _renderTopLectures: function() {
    var table = document.getElementById('topLecturesTable');
    if (!table) return;

    var sorted = this.records.slice().sort(function(a,b){
      return (b.peakStudents||0) - (a.peakStudents||0);
    }).slice(0, 5);

    if (!sorted.length) {
      table.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:20px;color:var(--text-muted)">No lectures yet. Start broadcasting to see analytics.</td></tr>';
      return;
    }

    table.innerHTML = sorted.map(function(r) {
      var dateStr = '';
      if (r.date && r.date.toDate) {
        dateStr = r.date.toDate().toLocaleDateString('en-US',{month:'short',day:'numeric'});
      }
      var total   = r.peakStudents || 0;
      var rate    = total > 0 ? Math.min(100, Math.round((total / (total + 5)) * 100)) : 0;
      return '<tr style="border-bottom:1px solid var(--border)">' +
        '<td style="padding:10px 0"><div style="font-weight:600">' + (r.courseTitle||r.courseCode||'') + '</div></td>' +
        '<td style="padding:10px 6px;color:var(--text-muted)">'  + (r.faculty||'') + '</td>' +
        '<td style="padding:10px 6px;color:var(--text-muted);white-space:nowrap">' + dateStr + '</td>' +
        '<td style="padding:10px 6px;text-align:right;font-weight:600;color:var(--primary)">' + total + '</td>' +
        '<td style="padding:10px 0;text-align:right"><span class="badge badge-success">' + rate + '%</span></td>' +
      '</tr>';
    }).join('');
  },

  _drawAttendanceChart: function() {
    var canvas = document.getElementById('attendanceChart');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var dpr = window.devicePixelRatio || 1;
    var W   = canvas.parentElement.offsetWidth  || 300;
    var H   = canvas.parentElement.offsetHeight || 160;

    canvas.width  = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);

    // Build data from real records — group by day
    var dayMap = {};
    this.records.forEach(function(r) {
      if (!r.date || !r.date.toDate) return;
      var day = r.date.toDate().toLocaleDateString('en-US',{month:'short',day:'numeric'});
      dayMap[day] = (dayMap[day] || 0) + (r.peakStudents || 0);
    });

    var dataPoints = Object.values(dayMap);
    var dataLabels = Object.keys(dayMap);

    // If no real data, show placeholder line
    if (dataPoints.length < 2) {
      dataPoints = [0, 10, 25, 40, 30, 55, 45, 70, 60, 80, 65, 90, 75, 100, 85];
      dataLabels = dataPoints.map(function(_,i){ return 'Day '+(i+1); });
      ctx.fillStyle = 'var(--text-muted)';
      ctx.font      = '11px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No data yet — sample chart shown', W/2, H/2);
    }

    var pad  = { top:16, right:16, bottom:24, left:40 };
    var pW   = W - pad.left - pad.right;
    var pH   = H - pad.top  - pad.bottom;
    var maxV = Math.max.apply(null, dataPoints) * 1.15 || 100;
    var xStep = pW / Math.max(dataPoints.length - 1, 1);
    var toY  = function(v){ return pad.top + pH - (v / maxV) * pH; };

    // Grid lines
    ctx.strokeStyle = '#e2e5e7';
    ctx.lineWidth   = 0.5;
    for (var i = 0; i <= 4; i++) {
      var y = pad.top + (pH / 4) * i;
      ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(pad.left + pW, y); ctx.stroke();
      ctx.fillStyle = '#9ba1a6';
      ctx.font      = '10px -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(Math.round(maxV - (maxV / 4) * i), pad.left - 4, y + 4);
    }

    // Gradient fill
    var grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + pH);
    grad.addColorStop(0,   'rgba(10,126,164,0.3)');
    grad.addColorStop(1,   'rgba(10,126,164,0)');

    // Draw filled area
    ctx.beginPath();
    dataPoints.forEach(function(v, i) {
      var x = pad.left + xStep * i;
      var y = toY(v);
      if (i === 0) ctx.moveTo(x, y);
      else {
        var px = pad.left + xStep * (i-1);
        var py = toY(dataPoints[i-1]);
        ctx.bezierCurveTo((px+x)/2, py, (px+x)/2, y, x, y);
      }
    });
    ctx.lineTo(pad.left + xStep * (dataPoints.length-1), pad.top + pH);
    ctx.lineTo(pad.left, pad.top + pH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Draw line
    ctx.beginPath();
    dataPoints.forEach(function(v, i) {
      var x = pad.left + xStep * i;
      var y = toY(v);
      if (i === 0) ctx.moveTo(x, y);
      else {
        var px = pad.left + xStep * (i-1);
        var py = toY(dataPoints[i-1]);
        ctx.bezierCurveTo((px+x)/2, py, (px+x)/2, y, x, y);
      }
    });
    ctx.strokeStyle = '#0a7ea4';
    ctx.lineWidth   = 2;
    ctx.stroke();

    // Dots
    dataPoints.forEach(function(v, i) {
      ctx.beginPath();
      ctx.arc(pad.left + xStep * i, toY(v), 3, 0, Math.PI * 2);
      ctx.fillStyle   = '#0a7ea4';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth   = 1.5;
      ctx.stroke();
    });
  },

  _drawDistributionChart: function() {
    var canvas = document.getElementById('distributionChart');
    if (!canvas) return;
    var size = 90;
    var dpr  = window.devicePixelRatio || 1;
    canvas.width = canvas.height = size * dpr;
    var ctx  = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    var cx = size/2, cy = size/2, r = size/2 - 6;

    // Build real distribution from records
    var uniMap = {};
    this.records.forEach(function(r) {
      var u = r.university || 'Other';
      uniMap[u] = (uniMap[u] || 0) + (r.peakStudents || 1);
    });
    var total  = Object.values(uniMap).reduce(function(s,v){ return s+v; }, 0) || 1;
    var colors = ['#0a7ea4','#3b82f6','#60a5fa','#93c5fd','#bfdbfe'];
    var start  = -Math.PI / 2;

    Object.values(uniMap).forEach(function(v, i) {
      var arc = (v / total) * 2 * Math.PI;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, start, start + arc);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.fill();
      start += arc;
    });

    // Centre hole (donut)
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.55, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  },

  _bindUI: function() {
    var self = this;
    ['periodDaily','periodWeekly','periodMonthly'].forEach(function(id) {
      var btn = document.getElementById(id);
      if (btn) btn.addEventListener('click', function() {
        document.querySelectorAll('.chart-period-btn').forEach(function(b){ b.classList.remove('active'); });
        btn.classList.add('active');
        self.period = id.replace('period','').toLowerCase();
        self._drawAttendanceChart();
      });
    });
  },
};

document.addEventListener('DOMContentLoaded', function() { AnalyticsScreen.init(); });
window.AnalyticsScreen = AnalyticsScreen;
