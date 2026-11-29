# Huddle — Security & Privacy Boundaries

## 1. Single-Record "Push to Share" Privacy Model
- Tasks and recurring commitments live as single rows with an explicit `visibility` state:
  - `private`: Visible **only** to `owner_id`.
  - `busy_only`: Visible to members of linked `space_id`s **only as an anonymous time block** (`"Busy"`). Title, course, notes, and subtasks must never be exposed in API responses or RLS views.
  - `details`: Full title, date/time, and status visible to members of linked `space_id`s.
- **Database Enforcement:** Privacy and role checks must be enforced at the PostgreSQL Row-Level Security (RLS) layer—never rely solely on frontend filtering.

## 2. Role-Based Access Control (Admin vs. Member)
- **Space Admin:** Can update space plate/settings, rotate/revoke the 6-character invite code, adjust space member cap (default `10`, max `20`), promote co-admins, remove non-creator members, and pin group events.
- **Space Member:** Can push/unpush their own items, toggle Auto-Busy Class Sync, RSVP to group events, and leave the space anytime.
- **Zero-Spying Guarantee:** Space Admins and Developer Ops (`/dev-ops`) have **zero access** to any user's `private` items, `busy_only` titles, or raw pasted Messenger text.

## 3. API Keys & Client Boundaries
- **Server-Side Secrets Only:** Never place `GEMINI_API_KEY`, `GROQ_API_KEY`, or database service-role keys in Vite `VITE_*` environment variables or client bundles. All cloud LLM calls must route through a server-side Edge/Serverless Function.
- **No Raw Chat Logging:** Never persist raw pasted Messenger chats or uploaded schedule images in error logs or analytics tables.