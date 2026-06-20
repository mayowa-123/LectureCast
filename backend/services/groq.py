import os
import requests
import json
from config import Config
from utils.logger import logger
from utils.errors import GroqError

class GroqService:
    MODEL = "llama-3.3-70b-versatile"  # Same model as PitchSide
    API_URL = "https://api.groq.com/openai/v1/chat/completions"  # Direct endpoint like PitchSide
import os
import requests
import json
from utils.logger import logger
from utils.errors import GroqError

class GroqService:
    MODEL = "llama-3.3-70b-versatile"  # Same model as PitchSide
    API_URL = "https://api.groq.com/openai/v1/chat/completions"  # Direct endpoint like PitchSide
    
    def __init__(self, api_key=None):
        # Try to get API key from parameter first, then from environment
        self.api_key = api_key or os.getenv('GROQ_API_KEY')
        
        if not self.api_key:
            raise ValueError("GROQ_API_KEY not found in environment or config")
        
        logger.info(f"✅ GroqService initialized with API key: {self.api_key[:10]}...")
    
    def summarize_lecture(self, transcript):
        """Generate a summary of the lecture transcript."""
        if not transcript or not transcript.strip():
            raise GroqError("Transcript cannot be empty")
        
        prompt = f"""You are an expert lecture summarizer. Analyze this lecture transcript and provide a response in JSON format with these fields:
- topic: (one-line title)
- summary: (3-5 key points as a string)
- concepts: (important terms and definitions as a string)
- examples: (real-world applications as a string)
- takeaways: (what students should remember as a string)

Lecture Transcript:
{transcript}

Return only valid JSON."""
        
        return self._call_api([
            {"role": "user", "content": prompt}
        ])
    
    def answer_question(self, question, lecture_context):
        """Answer a student question based on lecture context."""
        if not question or not question.strip():
            raise GroqError("Question cannot be empty")
        
        context_text = lecture_context or "No lecture context available"
        prompt = f"""Based on this lecture context, answer the student's question accurately and concisely:

Lecture Context:
{context_text}

Student Question: {question}

Provide a clear answer focused on the lecture material."""
        
        return self._call_api([
            {"role": "user", "content": prompt}
        ])
    
    def generate_notes(self, transcript):
        """Generate structured notes from transcript."""
        if not transcript or not transcript.strip():
            raise GroqError("Transcript cannot be empty")
        
        prompt = f"""Create comprehensive study notes from this lecture. Return as JSON with fields:
- title: (topic name)
- overview: (brief overview)
- main_points: (main points as a string, numbered)
- definitions: (important definitions as a string)
- examples: (examples as a string)
- review_questions: (3-5 review questions as a string)
- key_takeaways: (key takeaways as a string)

Lecture Transcript:
{transcript}

Return only valid JSON."""
        
        return self._call_api([
            {"role": "user", "content": prompt}
        ])
    
    def _call_api(self, messages, max_tokens=800):
        """Call Groq API directly (same way as PitchSide)."""
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_key}"
        }
        
        payload = {
            "model": self.MODEL,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": 0.7
        }
        
        logger.info(f"Calling Groq API with model: {self.MODEL}")
        
        for attempt in range(3):
            try:
                logger.info(f"Groq API attempt {attempt + 1}/3")
                response = requests.post(
                    self.API_URL,
                    headers=headers,
                    json=payload,
                    timeout=30
                )
                
                logger.info(f"Groq API response status: {response.status_code}")
                
                # Check for HTTP errors
                if response.status_code != 200:
                    error_msg = response.text[:200]
                    logger.error(f"Groq API error: {response.status_code} - {error_msg}")
                    raise GroqError(f"Groq API returned {response.status_code}: {error_msg}")
                
                data = response.json()
                
                # Extract content from response (same format as PitchSide)
                if "choices" in data and len(data["choices"]) > 0:
                    content = data["choices"][0]["message"]["content"]
                    logger.info(f"✅ Successfully got response from Groq: {len(content)} chars")
                    return content
                else:
                    logger.error(f"Invalid Groq response format: {data}")
                    raise GroqError("Invalid response format from Groq API")
                    
            except requests.exceptions.RequestException as e:
                error_msg = str(e)[:100]
                logger.warning(f"Groq API attempt {attempt + 1} failed: {error_msg}")
                if attempt == 2:
                    raise GroqError(f"Groq API error after 3 attempts: {error_msg}")
            except json.JSONDecodeError as e:
                logger.error(f"JSON decode error: {str(e)}")
                if attempt == 2:
                    raise GroqError(f"Invalid JSON response from Groq: {str(e)}")
            except Exception as e:
                logger.error(f"Unexpected error: {str(e)}")
                if attempt == 2:
                    raise GroqError(f"Unexpected error: {str(e)}")
