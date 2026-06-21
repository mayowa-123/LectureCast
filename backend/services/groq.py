import os
import requests
import json
from utils.logger import logger
from utils.errors import GroqError

class GroqService:
    MODEL = "llama-3.3-70b-versatile"
    API_URL = "https://api.groq.com/openai/v1/chat/completions"
    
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
- key_points: (list of 3-5 key points)

Lecture Transcript:
{transcript}

Return only valid JSON."""
        
        result = self._call_api([
            {"role": "user", "content": prompt}
        ])
        
        try:
            # Clean up JSON response if it contains markdown code blocks
            clean_result = result
            if "```json" in result:
                clean_result = result.split("```json")[1].split("```")[0].strip()
            elif "```" in result:
                clean_result = result.split("```")[1].split("```")[0].strip()
            
            data = json.loads(clean_result)
            # Ensure key_points exists for frontend compatibility
            if "key_points" not in data:
                data["key_points"] = [data.get("topic", "Key Point")]
            return data
        except Exception as e:
            logger.error(f"JSON parsing failed: {e}")
            # Fallback if JSON parsing fails
            return {
                "topic": "Lecture Summary",
                "summary": result[:500],
                "concepts": "",
                "examples": "",
                "takeaways": "",
                "key_points": ["Summary generated (check raw text)"]
            }
    
    def answer_question(self, question, lecture_context):
        """Answer a student question based on lecture context."""
        if not question or not question.strip():
            raise GroqError("Question cannot be empty")
        
        # Extract transcript from context if it's a dict
        context_text = ""
        if isinstance(lecture_context, dict):
            context_text = lecture_context.get("transcript", "")
        else:
            context_text = lecture_context or "No lecture context available"

        prompt = f"""Based on this lecture context, answer the student's question accurately and concisely:

Lecture Context:
{context_text}

Student Question: {question}

Provide a clear answer focused on the lecture material. Return a JSON object with:
- answer: (the response text)
- confidence: (0-1 score)
- sources: (list of key terms from the context used)"""
        
        result = self._call_api([
            {"role": "user", "content": prompt}
        ])

        try:
            clean_result = result
            if "```json" in result:
                clean_result = result.split("```json")[1].split("```")[0].strip()
            elif "```" in result:
                clean_result = result.split("```")[1].split("```")[0].strip()
            return json.loads(clean_result)
        except:
            return {
                "answer": result,
                "confidence": 0.7,
                "sources": []
            }
    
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
        
        result = self._call_api([
            {"role": "user", "content": prompt}
        ])

        try:
            clean_result = result
            if "```json" in result:
                clean_result = result.split("```json")[1].split("```")[0].strip()
            elif "```" in result:
                clean_result = result.split("```")[1].split("```")[0].strip()
            
            data = json.loads(clean_result)
            # Format as a string for frontend if needed
            formatted_notes = f"# {data.get('title', 'Lecture Notes')}\n\n"
            formatted_notes += f"## Overview\n{data.get('overview', '')}\n\n"
            formatted_notes += f"## Main Points\n{data.get('main_points', '')}\n\n"
            formatted_notes += f"## Definitions\n{data.get('definitions', '')}\n\n"
            formatted_notes += f"## Examples\n{data.get('examples', '')}\n\n"
            formatted_notes += f"## Review Questions\n{data.get('review_questions', '')}\n\n"
            formatted_notes += f"## Key Takeaways\n{data.get('key_takeaways', '')}"
            
            return formatted_notes
        except:
            return result
    
    def _call_api(self, messages, max_tokens=1500):
        """Call Groq API directly."""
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
                    timeout=45
                )
                
                logger.info(f"Groq API response status: {response.status_code}")
                
                if response.status_code != 200:
                    error_msg = response.text[:200]
                    logger.error(f"Groq API error: {response.status_code} - {error_msg}")
                    raise GroqError(f"Groq API returned {response.status_code}: {error_msg}")
                
                data = response.json()
                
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
