import os
import requests
import json
from utils.logger import logger
from utils.errors import GroqError

class GroqService:
    # Set GROQ_MODEL in Vercel env vars to switch models without a code change.
    # If a model is retired by Groq, the next one in the list is tried automatically.
    FALLBACK_MODELS = [
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "llama-3.1-8b-instant",
    ]

    @property
    def models(self):
        first = os.getenv("GROQ_MODEL", "").strip()
        out = [m for m in [first] + self.FALLBACK_MODELS if m]
        return list(dict.fromkeys(out))  # de-duplicate, keep order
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
        
        prompt = f"""Analyze this lecture transcript and return a JSON object with:
- "topic": "Short title",
- "summary": "Brief 2-sentence summary",
- "key_points": ["Point 1", "Point 2", "Point 3"]

Transcript: {transcript[:4000]}"""
        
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
            
            try:
                data = json.loads(clean_result)
            except:
                # If nested JSON parsing fails, try to extract anything that looks like JSON
                import re
                match = re.search(r'\{.*\}', clean_result, re.DOTALL)
                if match:
                    data = json.loads(match.group())
                else:
                    raise ValueError("No JSON found")

            # Ensure key_points exists for frontend compatibility
            if "key_points" not in data or not isinstance(data["key_points"], list):
                data["key_points"] = [data.get("summary", "Key Point")]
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

        prompt = f"""Context: {context_text[:3000]}
Question: {question}
Answer as JSON: {{"answer": "...", "confidence": 0.9, "sources": []}}"""
        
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
        
        prompt = f"""Create study notes from this transcript. Return JSON with:
- "title": "Topic",
- "overview": "1 sentence",
- "main_points": "Bullet points",
- "key_takeaways": "Summary"

Transcript: {transcript[:4000]}"""
        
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
            formatted_notes += f"## Key Takeaways\n{data.get('key_takeaways', '')}"
            
            return formatted_notes
        except:
            return result
    
    def _call_api(self, messages, max_tokens=1000):
        """Call Groq, falling back to the next model if one is retired/unavailable."""
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_key}"
        }
        last_error = "unknown error"

        for model in self.models:
            payload = {
                "model": model,
                "messages": messages,
                "max_tokens": max_tokens,
                "temperature": 0.5,
                "stream": False,
            }
            # gpt-oss models "think" first; keep that short so the answer fits
            if model.startswith("openai/gpt-oss"):
                payload["reasoning_effort"] = "low"
                payload["max_tokens"] = max(max_tokens, 1500)

            logger.info(f"Calling Groq API with model: {model}")
            try:
                response = requests.post(
                    self.API_URL, headers=headers, json=payload, timeout=8
                )
            except requests.exceptions.RequestException as e:
                last_error = f"{model}: {str(e)[:100]}"
                logger.warning(f"Groq request failed ({last_error})")
                continue

            if response.status_code != 200:
                body = response.text[:300]
                last_error = f"{model}: {response.status_code} {body}"
                logger.error(f"Groq API error: {last_error}")
                # Retired / unknown model, or bad request for this model -> try next
                if response.status_code in (400, 404) or "decommissioned" in body:
                    continue
                if response.status_code == 429:  # rate limited -> try a different model
                    continue
                raise GroqError(f"Groq API returned {response.status_code}: {body}")

            try:
                data = response.json()
                content = data["choices"][0]["message"]["content"]
            except (ValueError, KeyError, IndexError, TypeError):
                last_error = f"{model}: unexpected response format"
                logger.error(last_error)
                continue

            if content and content.strip():
                logger.info(f"Groq OK with {model}: {len(content)} chars")
                return content
            last_error = f"{model}: empty response"

        raise GroqError(f"All Groq models failed. Last error: {last_error}")

    # ── Speech-to-text (Whisper on Groq) ───────────────────────
    STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"

    def transcribe(self, audio_bytes, filename="chunk.webm", mimetype="audio/webm"):
        """Turn a short audio clip into text. Set GROQ_STT_MODEL to change the model."""
        mimetype = (mimetype or "audio/webm").split(";")[0].strip()
        first = os.getenv("GROQ_STT_MODEL", "").strip()
        models = list(dict.fromkeys(
            [m for m in [first, "whisper-large-v3-turbo", "whisper-large-v3"] if m]))
        language = os.getenv("GROQ_STT_LANGUAGE", "en").strip()
        headers = {"Authorization": f"Bearer {self.api_key}"}
        last_error = "unknown error"

        for model in models:
            data = {
                "model": model,
                "response_format": "json",
                "temperature": "0",
                "prompt": "A university lecture in Nigeria.",
            }
            if language:
                data["language"] = language
            try:
                r = requests.post(
                    self.STT_URL, headers=headers,
                    files={"file": (filename, audio_bytes, mimetype)},
                    data=data, timeout=8)
            except requests.exceptions.RequestException as e:
                last_error = f"{model}: {str(e)[:100]}"
                logger.warning(f"Groq STT request failed ({last_error})")
                continue

            if r.status_code == 200:
                try:
                    return (r.json().get("text") or "").strip()
                except ValueError:
                    last_error = f"{model}: bad response"
                    continue

            last_error = f"{model}: {r.status_code} {r.text[:200]}"
            logger.error(f"Groq STT error: {last_error}")
            if r.status_code in (400, 404, 429):
                continue          # retired model / rate limit -> try the next one
            break
        raise GroqError(f"Transcription failed. {last_error}")
