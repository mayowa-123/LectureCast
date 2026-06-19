# backend/utils/errors.py

class APIError(Exception):
    """Base API error"""
    pass

class AuthError(APIError):
    """Authentication error"""
    pass

class ValidationError(APIError):
    """Validation error"""
    pass

class GroqError(APIError):
    """Groq API error"""
    pass

class DatabaseError(APIError):
    """Database error"""
    pass
