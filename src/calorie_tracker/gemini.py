"""Minimal Gemini client: one JSON-returning call, no SDK."""
import json
import os
import time
import urllib.error
import urllib.request

URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
DEFAULT_MODEL = "gemini-flash-lite-latest"  # the largest free daily allowance


class AIUnavailable(Exception):
    """Message is safe to show to users."""


def generate_json(prompt: str, schema: dict, image: tuple[str, str] | None = None) -> dict:
    """`image` is (mime type, base64 data)."""
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise AIUnavailable("Menu scanning isn't set up yet")
    parts = [{"text": prompt}]
    if image:
        parts.append({"inline_data": {"mime_type": image[0], "data": image[1]}})
    body = json.dumps({
        "contents": [{"parts": parts}],
        "generationConfig": {
            "temperature": 0,
            "responseMimeType": "application/json",
            "responseSchema": schema,
        },
    }).encode()
    model = os.environ.get("GEMINI_MODEL", DEFAULT_MODEL)
    request = urllib.request.Request(
        URL.format(model=model), data=body,
        # the key goes in a header so it never appears in a logged URL
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
    )
    for attempt in (1, 2):
        try:
            with urllib.request.urlopen(request, timeout=90) as response:
                reply = json.load(response)
            return json.loads(reply["candidates"][0]["content"]["parts"][0]["text"])
        except urllib.error.HTTPError as error:
            if error.code == 429:
                raise AIUnavailable("Today's free AI limit is used up. Try again tomorrow") from None
            if error.code < 500 or attempt == 2:
                print(f"Gemini error {error.code}: {error.read()[:300]!r}")
                raise AIUnavailable("The AI service refused the request") from None
        except (OSError, KeyError, IndexError, ValueError) as error:
            if attempt == 2:
                print(f"Gemini failure: {type(error).__name__}")
                raise AIUnavailable("Couldn't read that. Try a clearer photo") from None
        time.sleep(2)
