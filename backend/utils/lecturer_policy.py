"""LectureCast lecturer approval policy.

Verified institutional Nigerian university email addresses are treated as
trusted for initial lecturer access. Unverified addresses and public providers
such as gmail.com remain pending manual review.
"""

import os


def normalize_email(email):
    return str(email or '').strip().lower()


def trusted_lecturer_email(email, email_verified=False):
    """Return True for a verified email on a configured institutional domain.

    This requires Firebase's verified-email claim and, by default, accepts any
    domain ending in ``.edu.ng`` (including ``aaua.edu.ng``). An optional
    TRUSTED_LECTURER_EMAIL_DOMAINS environment
    variable can replace the defaults with a comma-separated list of exact
    domains or suffixes.
    """
    if email_verified is not True:
        return False
    normalized = normalize_email(email)
    if '@' not in normalized:
        return False
    domain = normalized.rsplit('@', 1)[1]

    configured = os.environ.get('TRUSTED_LECTURER_EMAIL_DOMAINS', '').strip()
    rules = [item.strip().lower() for item in configured.split(',') if item.strip()]
    if not rules:
        rules = ['.edu.ng']

    return any(domain == rule or (rule.startswith('.') and domain.endswith(rule))
               for rule in rules)


def lecturer_approval_for_email(email, email_verified=False):
    """Return the initial approval fields for a new lecturer profile."""
    if trusted_lecturer_email(email, email_verified=email_verified):
        return {
            'lecturerApproved': True,
            'lecturerStatus': 'approved',
            'lecturerReviewNote': 'Approved automatically from institutional email domain',
        }
    return {
        'lecturerApproved': False,
        'lecturerStatus': 'pending',
    }
