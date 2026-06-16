# ============================================================
# LectureCast — api/analytics.py
# Analytics and reporting endpoints
# ============================================================

from flask import Blueprint, request
from backend.services.firebase import get_firestore
from backend.utils.helpers import (
    success_response, error_response,
    require_auth, require_lecturer,
    now_timestamp, format_duration
)
from datetime import datetime, timedelta
from collections import defaultdict

analytics_bp = Blueprint('analytics', __name__)


# ── GET /api/analytics/overview ───────────────────────────
@analytics_bp.route('/overview', methods=['GET'])
@require_lecturer
def get_overview():
    """
    Get overall analytics for lecturer dashboard
    Total lectures, students, hours, avg students
    """
    try:
        uid = request.current_user['uid']
        db  = get_firestore()

        # Get date range from query params
        # Default to last 30 days
        days  = int(request.args.get('days', 30))
        since = (
            datetime.utcnow() - timedelta(days=days)
        ).isoformat()

        # Get analytics records
        records_ref = db.collection('analytics')\
            .where('lecturerId', '==', uid)\
            .order_by('date', direction='DESCENDING')\
            .stream()

        records = [r.to_dict() for r in records_ref]

        # Calculate totals
        total_lectures  = len(records)
        total_students  = sum(
            r.get('peakStudents', 0) for r in records
        )
        total_seconds   = sum(
            r.get('durationSeconds', 0) for r in records
        )
        avg_students    = round(
            total_students / total_lectures, 1
        ) if total_lectures > 0 else 0
        total_hours     = round(total_seconds / 3600, 1)

        # Get previous period for comparison
        prev_records_ref = db.collection('analytics')\
            .where('lecturerId', '==', uid)\
            .stream()

        all_records = [r.to_dict() for r in prev_records_ref]

        return success_response(data={
            'totalLectures':  total_lectures,
            'totalStudents':  total_students,
            'totalHours':     total_hours,
            'avgStudents':    avg_students,
        })

    except Exception as e:
        return error_response(
            f'Could not get overview: {str(e)}', 500
        )


# ── GET /api/analytics/attendance-chart ───────────────────
@analytics_bp.route('/attendance-chart', methods=['GET'])
@require_lecturer
def get_attendance_chart():
    """
    Get attendance data grouped by day for line chart
    Returns list of dates with student counts
    """
    try:
        uid    = request.current_user['uid']
        db     = get_firestore()
        period = request.args.get('period', 'daily')
        days   = int(request.args.get('days', 30))

        records_ref = db.collection('analytics')\
            .where('lecturerId', '==', uid)\
            .order_by('date')\
            .stream()

        records = [r.to_dict() for r in records_ref]

        if period == 'daily':
            chart_data = group_by_day(records, days)
        elif period == 'weekly':
            chart_data = group_by_week(records)
        else:
            chart_data = group_by_month(records)

        return success_response(data={
            'chartData': chart_data,
            'period':    period,
        })

    except Exception as e:
        return error_response(
            f'Could not get chart data: {str(e)}', 500
        )


# ── GET /api/analytics/top-lectures ───────────────────────
@analytics_bp.route('/top-lectures', methods=['GET'])
@require_lecturer
def get_top_lectures():
    """
    Get top performing lectures by attendance
    """
    try:
        uid   = request.current_user['uid']
        db    = get_firestore()
        limit = int(request.args.get('limit', 5))

        records_ref = db.collection('analytics')\
            .where('lecturerId', '==', uid)\
            .order_by('peakStudents', direction='DESCENDING')\
            .limit(limit)\
            .stream()

        lectures = []
        for record in records_ref:
            data = record.to_dict()

            # Calculate attendance rate
            peak     = data.get('peakStudents', 0)
            rate     = min(100, round(
                (peak / (peak + 5)) * 100
            )) if peak > 0 else 0

            lectures.append({
                'courseCode':    data.get('courseCode', ''),
                'courseTitle':   data.get('courseTitle', ''),
                'faculty':       data.get('faculty', ''),
                'date':          data.get('date', ''),
                'peakStudents':  peak,
                'duration':      data.get('duration', ''),
                'attendanceRate': rate,
            })

        return success_response(data={
            'lectures': lectures,
            'total':    len(lectures),
        })

    except Exception as e:
        return error_response(
            f'Could not get top lectures: {str(e)}', 500
        )


# ── GET /api/analytics/faculty-breakdown ──────────────────
@analytics_bp.route('/faculty-breakdown', methods=['GET'])
@require_lecturer
def get_faculty_breakdown():
    """
    Get lecture count broken down by faculty
    Used for bar chart on analytics page
    """
    try:
        uid = request.current_user['uid']
        db  = get_firestore()

        records_ref = db.collection('analytics')\
            .where('lecturerId', '==', uid)\
            .stream()

        faculty_counts = defaultdict(int)
        for record in records_ref:
            data    = record.to_dict()
            faculty = data.get('faculty', 'Other')
            faculty_counts[faculty] += 1

        # Sort by count descending
        sorted_faculties = sorted(
            faculty_counts.items(),
            key=lambda x: x[1],
            reverse=True
        )

        return success_response(data={
            'faculties': [
                {'faculty': f, 'count': c}
                for f, c in sorted_faculties
            ]
        })

    except Exception as e:
        return error_response(
            f'Could not get faculty breakdown: {str(e)}', 500
        )


# ── GET /api/analytics/university-breakdown ───────────────
@analytics_bp.route('/university-breakdown', methods=['GET'])
@require_lecturer
def get_university_breakdown():
    """
    Get student distribution by university
    Used for pie chart on analytics page
    """
    try:
        uid = request.current_user['uid']
        db  = get_firestore()

        # Get attendance records for this lecturer's rooms
        rooms_ref = db.collection('rooms')\
            .where('lecturerId', '==', uid)\
            .stream()

        room_ids = [r.id for r in rooms_ref]

        if not room_ids:
            return success_response(data={'universities': []})

        uni_counts = defaultdict(int)

        for room_id in room_ids[:10]:
            attendance_ref = db.collection('attendance')\
                .where('roomId', '==', room_id)\
                .stream()

            for record in attendance_ref:
                data = record.to_dict()
                uni  = data.get('university', 'Other')
                uni_counts[uni] += 1

        total = sum(uni_counts.values()) or 1

        sorted_unis = sorted(
            uni_counts.items(),
            key=lambda x: x[1],
            reverse=True
        )

        return success_response(data={
            'universities': [
                {
                    'university':  u,
                    'count':       c,
                    'percentage':  round((c / total) * 100, 1),
                }
                for u, c in sorted_unis
            ],
            'total': total,
        })

    except Exception as e:
        return error_response(
            f'Could not get university breakdown: {str(e)}', 500
        )


# ── GET /api/analytics/room/<room_id> ─────────────────────
@analytics_bp.route('/room/<room_id>', methods=['GET'])
@require_lecturer
def get_room_analytics(room_id):
    """
    Get detailed analytics for a single room session
    """
    try:
        uid = request.current_user['uid']
        db  = get_firestore()

        # Get room
        room_doc = db.collection('rooms').document(room_id).get()

        if not room_doc.exists:
            return error_response('Room not found', 404)

        room = room_doc.to_dict()

        if room.get('lecturerId') != uid:
            return error_response('Not your room', 403)

        # Get attendance records for this room
        attendance_ref = db.collection('attendance')\
            .where('roomId', '==', room_id)\
            .order_by('joinedAt')\
            .stream()

        attendance = []
        total_duration = 0

        for record in attendance_ref:
            data           = record.to_dict()
            data['id']     = record.id
            attendance.append(data)
            total_duration += data.get('durationSeconds', 0)

        total_students   = len(attendance)
        avg_duration     = round(
            total_duration / total_students
        ) if total_students > 0 else 0

        return success_response(data={
            'room':          room,
            'attendance':    attendance,
            'totalStudents': total_students,
            'avgDuration':   format_duration(avg_duration),
            'totalDuration': format_duration(total_duration),
        })

    except Exception as e:
        return error_response(
            f'Could not get room analytics: {str(e)}', 500
        )


# ── Helper: Group records by day ──────────────────────────
def group_by_day(records, days=30):
    """Group analytics records by day for chart"""
    day_data = defaultdict(int)

    # Initialize all days in range with 0
    for i in range(days):
        day = (
            datetime.utcnow() - timedelta(days=i)
        ).strftime('%Y-%m-%d')
        day_data[day] = 0

    # Fill in real data
    for record in records:
        date = record.get('date', '')[:10]
        if date in day_data:
            day_data[date] += record.get('peakStudents', 0)

    # Sort by date
    sorted_days = sorted(day_data.items())

    return [
        {'date': d, 'students': s}
        for d, s in sorted_days
    ]


def group_by_week(records):
    """Group analytics records by week"""
    week_data = defaultdict(int)

    for record in records:
        date = record.get('date', '')
        if date:
            dt   = datetime.fromisoformat(date[:10])
            week = dt.strftime('%Y-W%W')
            week_data[week] += record.get('peakStudents', 0)

    sorted_weeks = sorted(week_data.items())
    return [
        {'week': w, 'students': s}
        for w, s in sorted_weeks
    ]


def group_by_month(records):
    """Group analytics records by month"""
    month_data = defaultdict(int)

    for record in records:
        date = record.get('date', '')
        if date:
            month = date[:7]
            month_data[month] += record.get('peakStudents', 0)

    sorted_months = sorted(month_data.items())
    return [
        {'month': m, 'students': s}
        for m, s in sorted_months
    ]
