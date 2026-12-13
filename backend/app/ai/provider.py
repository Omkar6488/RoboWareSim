"""
Multi-provider AI client resolver for Operations Copilot and VLM Perception.

Supports:
  - openai  (OPENAI_API_KEY, optional OPENAI_BASE_URL)
  - gemini  (GEMINI_API_KEY via Google's OpenAI-compatible endpoint)
  - groq    (GROQ_API_KEY via Groq's OpenAI-compatible endpoint)
  - ollama  (OLLAMA_BASE_URL, default http://localhost:11434/v1)
  - demo    (forces rule-based / simulated fallback)
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ProviderConfig:
    provider: str
    client: Any
    text_model: str
    vision_model: str
    supports_json_schema: bool


def _is_real_key(val: str | None) -> bool:
    return bool(val and val.strip() and not val.strip().startswith("sk-..."))


def resolve_ai_provider() -> ProviderConfig | None:
    mode = (os.environ.get("AI_PROVIDER") or "auto").strip().lower()
    if mode == "demo":
        return None

    openai_key = os.environ.get("OPENAI_API_KEY")
    gemini_key = os.environ.get("GEMINI_API_KEY")
    groq_key = os.environ.get("GROQ_API_KEY")
    ollama_url = os.environ.get("OLLAMA_BASE_URL")

    chosen: str | None = None
    if mode == "auto":
        if _is_real_key(openai_key):
            chosen = "openai"
        elif _is_real_key(gemini_key):
            chosen = "gemini"
        elif _is_real_key(groq_key):
            chosen = "groq"
        elif ollama_url and ollama_url.strip():
            chosen = "ollama"
    elif mode in ("openai", "gemini", "groq", "ollama"):
        chosen = mode

    if not chosen:
        return None

    try:
        from openai import OpenAI
    except Exception:
        return None

    if chosen == "openai":
        if not _is_real_key(openai_key):
            return None
        model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini")
        vmodel = os.environ.get("OPENAI_VISION_MODEL", model)
        return ProviderConfig(
            provider="openai",
            client=OpenAI(api_key=openai_key, base_url=os.environ.get("OPENAI_BASE_URL") or None, timeout=30),
            text_model=model,
            vision_model=vmodel,
            supports_json_schema=True,
        )

    if chosen == "gemini":
        if not _is_real_key(gemini_key):
            return None
        model = os.environ.get("GEMINI_MODEL", os.environ.get("OPENAI_MODEL", "gemini-2.5-flash"))
        vmodel = os.environ.get("GEMINI_VISION_MODEL", model)
        return ProviderConfig(
            provider="gemini",
            client=OpenAI(api_key=gemini_key, base_url="https://generativelanguage.googleapis.com/v1beta/openai/", timeout=30),
            text_model=model,
            vision_model=vmodel,
            supports_json_schema=True,
        )

    if chosen == "groq":
        if not _is_real_key(groq_key):
            return None
        model = os.environ.get("GROQ_MODEL", "llama-3.3-70b-versatile")
        vmodel = os.environ.get("GROQ_VISION_MODEL", "llama-3.2-11b-vision-preview")
        return ProviderConfig(
            provider="groq",
            client=OpenAI(api_key=groq_key, base_url="https://api.groq.com/openai/v1", timeout=30),
            text_model=model,
            vision_model=vmodel,
            supports_json_schema=False,
        )

    # ollama
    base = (ollama_url or "http://localhost:11434/v1").strip()
    model = os.environ.get("OLLAMA_MODEL", "llama3.2")
    vmodel = os.environ.get("OLLAMA_VISION_MODEL", "llava")
    return ProviderConfig(
        provider="ollama",
        client=OpenAI(api_key=os.environ.get("OLLAMA_API_KEY", "ollama"), base_url=base, timeout=30),
        text_model=model,
        vision_model=vmodel,
        supports_json_schema=False,
    )


def parse_json_content(raw: str | None) -> dict[str, Any]:
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.DOTALL).strip()
    return json.loads(text or "{}")
