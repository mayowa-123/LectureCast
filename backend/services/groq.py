# backend/services/groq.py
from groq import Groq
import json
import time
from utils.errors import APIError
from utils.logger import logger

class GroqService:
    """Groq AI Service - FREE"""
    
    MODEL = "llama-3.1-70b-versatile"
    MAX_RETRIES = 3
    
    def __init__(self, api_key):
        self.api_key = api_key
        if not api_key:
            raise ValueError("GROQ_API_KEY not set")
        self.client = Groq(api_key=api_key)
    
    def _call_api(self, messages, temperature=0.7, max_tokens=2000):
        """Call Groq API"""
        for attempt in range(self.MAX_RETRIES):
            try:
                response = self.client.chat.completions.create(
                    model=self.MODEL,
                    messages=messages,
                    temperature=temperature,
                    max_tokens=max_tokens
                )
                return response.choices[0].message.content
            except Exception as e:
                if attempt < self.MAX_RETRIES - 1:
                    time.sleep(2 ** attempt)
                    continue
                raise APIError(f"Groq error: {str(e)}")
    
    def summarize_lecture(self, transcript, previous_context=""):
        """Summarize lecture"""
        logger.info("Summarizing lecture...")
        
        system_prompt = """You are an expert summarizer. Return ONLY valid JSON:
{
    "topic": "Main topic",
    "summary": "2-3 sentence summary",
    "key_points": ["Point 1", "Point 2", "Point 3"]
}"""

        user_message = f"""Summarize this lecture:

{transcript}
"""
        if previous_context:
            user_message += f"\nPrevious context: {previous_context}"
        
        try:
            response_text = self._call_api(
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_message}
                ],
                temperature=0.5,
                max_tokens=800
            )
            result = json.loads(response_text.strip())
            logger.info("Summarization done")
            return result
        except json.JSONDecodeError:
            logger.error("Failed to parse response")
            raise APIError("Failed to parse AI response")
    
    def answer_question(self, question, lecture_transcript, lecture_context="", previous_qa=None):
        """Answer student questions"""
        logger.info(f"Answering: {question}")
        
        system_prompt = """You are a helpful academic assistant. Answer ONLY from lecture content. Return valid JSON:
{
    "answer": "Your answer",
    "confidence": 0.95,
    "sources": ["Reference"]
}"""

        user_message = f"""Question: {question}

Lecture: {lecture_transcript}
"""
        if lecture_context:
            user_message += f"\nContext: {lecture_context}"
        
        try:
            response_text = self._call_api(
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_message}
                ],
                temperature=0.3,
                max_tokens=600
            )
            result = json.loads(response_text.strip())
            logger.info("Question answered")
            return result
        except json.JSONDecodeError:
            logger.error("Failed to parse response")
            raise APIError("Failed to parse AI response")
    
    def generate_notes(self, transcript, title):
        """Generate notes"""
        logger.info(f"Generating notes for: {title}")
        
        system_prompt = """You are a note organizer. Return ONLY valid JSON:
{
    "topic": "Topic",
    "summary": "Summary",
    "key_points": ["Point 1", "Point 2"],
    "definitions": [{"term": "Term", "definition": "Def"}],
    "examples": ["Example 1"],
    "key_takeaways": ["Takeaway 1"]
}"""

        user_message = f"""Create notes for: {title}

{transcript}"""
        
        try:
            response_text = self._call_api(
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_message}
                ],
                temperature=0.6,
                max_tokens=1200
            )
            result = json.loads(response_text.strip())
            logger.info("Notes generated")
            return result
        except json.JSONDecodeError:
            logger.error("Failed to parse response")
            raise APIError("Failed to parse AI response")
