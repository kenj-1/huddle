# Huddle — AI Extraction Prompts & JSON Contract

## 1. Purpose
Version-controlled prompts and strict JSON schemas for Phase 3 (`WBS 2.2.1–2.2.3`) Paste-to-JSON and screenshot schedule extraction.

## 2. Trustworthy Automation Contract
Every extracted item returned to the Editable Review Preview must separate confirmed source facts from AI-inferred estimates:
- `source_confidence`: `"confirmed"` (explicitly stated in text/image) | `"estimated"` (inferred by AI, e.g., duration or suggested subtasks).
- Missing dates or ambiguous times must be flagged with `needs_clarification: true` rather than silently guessed.

## 3. Target JSON Output Schema
{
  "tasks": [
    {
      "title": "string (required)",
      "course_or_tag": "string | null",
      "due_date": "ISO-8601 string | null",
      "due_date_confidence": "confirmed | estimated | missing",
      "estimated_minutes": "number (default 25)",
      "duration_confidence": "confirmed | estimated",
      "certainty": "confirmed | maybe",
      "subtasks": [
        { "title": "Plan captured", "completed": true, "origin": "system" },
        { "title": "string", "completed": false, "origin": "ai_suggested" }
      ]
    }
  ],
  "fixed_commitments": [
    {
      "title": "string",
      "day_of_week": "0-6 | null",
      "start_time": "HH:MM | null",
      "end_time": "HH:MM | null",
      "confidence": "confirmed | estimated"
    }
  ]
}