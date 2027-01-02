# Ebooks inventory audit (private — do not publish)

Audited 2027-01-02. Sources: `~/workspace/goals/kindle-ebook-publishing-pipeline/files/*/` (16 dirs),
`~/memory/topics/books.md`, and the `BOOKS` data in `workshop/ebooks/index.html` as found at audit start
(16 entries, "All (16)"). Page counts verified with `pdfinfo` on each book's `05-publishing/*.pdf`;
chapter counts/titles verified against `02-manuscript/chapter-*.md` first headings (all titles match,
normalised). Title/subtitle/author verified against `02-manuscript/BOOK-STRUCTURE.md` and
`05-publishing/kdp-submission-sheet.md` where present, plus PDF metadata. No Amazon URL or price is
recorded here — none is confirmed live for any title.

> Note: during this audit a parallel implementation replaced the inline `BOOKS` array with
> `data/catalog.json` (15 entries) and removed the excluded book below. Discrepancies against that
> catalog are flagged in §4.

## 1. Counts

| Measure | Count |
|---|---|
| Book dirs on disk | 16 |
| In scope (excl. `ai-for-small-business`) | **15** |
| AI Engineering | 13 |
| Business | 2 (`forward-deployed-engineer`, `economics-of-digital-labor`) |
| Confirmed live | **0** |
| In review | 1 (`engineering-private-ai`) |
| Blocked (KDP) | 2 (`ai-agent-identity-engineering`, `economics-of-digital-labor`) |
| Draft / not submitted / awaiting author review or pricing | 11 |
| Status unconfirmed | 1 (`ai-code-failure-atlas` — Apple uploaded, In Review vs missing price/territories step unconfirmed; Kindle status unconfirmed) |
| Page counts matching PDF | 15/15 |
| Chapter counts + titles matching manuscript | 15/15 (275 chapters total) |
| Cover file present in `ebooks/covers/` | 15/15 (10 JPG, 5 SVG) |
| Author: Vedant Pandya / Eliza Hartmere | 1 / 14 |

## 2. Audit table (15 in scope)

Level = grounded in BOOK-STRUCTURE audience/prerequisites where stated; ⚠ = no explicit level in source.
Status is per memory/KDP sheets, not the public "Coming soon" label.

| Slug | Title | Subtitle | Author | Pages (PDF-verified) | Chapters (manuscript) | Status | Category | Level (grounding) | Cover in `ebooks/covers/` |
|---|---|---|---|---|---|---|---|---|---|
| ai-code-failure-atlas | The AI Code Failure Atlas | A Visual Guide to Finding, Testing, Securing, and Fixing AI-Generated Software | Vedant Pandya | 356 ✓ | 15 ✓ | unconfirmed (Apple uploaded; not confirmed live) | AI Engineering | ⚠ unverified — assumes reader already uses AI coding tools; no level stated | ai-code-failure-atlas.svg ✓ |
| ai-inference-engineering-atlas | The AI Inference Engineering Atlas | A Visual Guide to GPU Memory, KV Cache, Model Serving, Latency Optimization, and Production AI Infrastructure | Eliza Hartmere | 360 ✓ | 15 ✓ | draft (KDP sheet prepared, submission is author's step) | AI Engineering | Advanced (explicit: "Audience: Advanced") | ai-inference-engineering-atlas.svg ✓ |
| mcp-apps-architecture-atlas | The MCP Apps Architecture Atlas | Building Interactive AI Interfaces with MCP Apps ⚠ | Eliza Hartmere | 360 ✓ | 12 ✓ | draft (no KDP sheet; nothing publishes without approval) | AI Engineering | Advanced (source: intermediate–advanced, research summary) | mcp-apps-architecture-atlas.svg ✓ |
| the-memory-contract | The Memory Contract (working title, clearance not done) | Engineering AI Applications That Remember, Update, Forget, and Explain What They Know | Eliza Hartmere | 379 ✓ | 18 ✓ | draft (review PDF only, not submitted) | AI Engineering | Advanced (source: intermediate–advanced) | the-memory-contract.svg ✓ |
| ai-technical-architect | AI Technical Architect | A Practical Guide to Designing, Building, Securing, and Scaling Real-World AI Systems | Eliza Hartmere | 370 ✓ | 18 ✓ | draft (nothing published until user submits) | AI Engineering | Advanced (source: intermediate–advanced) | ai-technical-architect.svg ✓ |
| ai-integration-engineer | AI Integration Engineer (Book 6, working title — keep-or-switch pending) | A Practical Guide to Connecting AI, APIs, Databases, Business Applications, and Automated Workflows | Eliza Hartmere | 280 ✓ | 15 ✓ | draft (author review is last gate) | AI Engineering | ⚠ source says **Intermediate**, not Advanced | ai-integration-engineer.jpg ✓ |
| ai-model-training | AI Model Training | A Practical Guide to Fine-Tuning, Reinforcement Learning, Model Distillation, and Building Specialized Language Models | Eliza Hartmere | 320 ✓ | 18 ✓ | draft (author review is last gate) | AI Engineering | ⚠ unverified — prerequisites Python + basic ML vocabulary; no level stated | ai-model-training.jpg ✓ |
| ai-data-engineer | AI Data Engineer | A Practical Guide to Training Data, Synthetic Datasets, Data Quality, and Building Reliable AI Data Pipelines | Eliza Hartmere | 289 ✓ | 18 ✓ | draft (KDP details/manuscript/cover uploaded; pricing/publish pending, not confirmed published) | AI Engineering | Advanced (source: intermediate to advanced) | ai-data-engineer.jpg ✓ |
| physical-ai-and-robotics | Physical AI and Robotics (working title only — exact title taken by another 2026 book; keep-or-switch pending) | A Practical Guide to Embodied Intelligence, Robot Learning, Humanoid Systems, and Simulation-to-Real Engineering | Eliza Hartmere | 471 ✓ (5×8in one-time exception; series standard 6×9) | 22 ✓ | draft (author review last gate; nothing published) | AI Engineering | ⚠ mixed — "readable from basic programming knowledge, progressing to advanced"; neither pure Beginner nor pure Advanced | physical-ai-and-robotics.jpg ✓ |
| engineering-private-ai | Engineering Private AI | A Practical Guide to Confidential Computing, Privacy-Preserving Machine Learning, Differential Privacy, and Secure AI Systems | Eliza Hartmere | 373 ✓ | 18 ✓ | **in-review** (submitted to KDP by author 2026-12-10; no ASIN recorded) | AI Engineering | Advanced (source: intermediate to advanced) | engineering-private-ai.jpg ✓ |
| debugging-ai-agents-in-production | Debugging AI Agents in Production | A Practical Guide to AI Agent Observability, LLM Debugging, Distributed Tracing, Evaluation, and Production Reliability | Eliza Hartmere | 403 ✓ | 24 ✓ | draft (build complete, delivered for author review; nothing published) | AI Engineering | Advanced (source: intermediate to advanced) | debugging-ai-agents-in-production.jpg ✓ |
| the-ai-energy-budget | The AI Energy Budget | A Practical Guide to Power-Aware Computing, Energy-Efficient Machine Learning, and Sustainable AI Infrastructure | Eliza Hartmere | 341 ✓ | 20 ✓ | draft (KDP draft saved; pricing/Select/publish awaiting author decision) | AI Engineering | Advanced (source: intermediate to advanced) | the-ai-energy-budget.jpg ✓ |
| forward-deployed-engineer | Forward Deployed Engineer: The Delivery Lab | A Practical Guide to Customer Discovery, Enterprise AI Implementation, and Measurable Business Outcomes | Eliza Hartmere | 417 ✓ | 22 ✓ | draft (KDP draft saved; pricing/Select/publish not done) | Business (hybrid: customer-facing AI delivery for engineers) | ⚠ unverified — audience software/AI engineers, prerequisites Python/APIs/SQL/Git/testing; no level stated | forward-deployed-engineer.jpg ✓ |
| ai-agent-identity-engineering | AI Agent Identity Engineering | Delegated Authorization, Least-Privilege Tools, and Kill Switches for MCP and Multi-Agent Systems | Eliza Hartmere | 312 ✓ | 12 ✓ | **blocked** (KDP blocked 2026-12-28; exact reason only in Amazon's email; do not resubmit unchanged) | AI Engineering | ⚠ unverified — audience IAM/platform/AppSec/AI engineers, prerequisites OAuth/APIs/Python; no level stated | ai-agent-identity-engineering.jpg ✓ |
| economics-of-digital-labor | The Economics of Digital Labor | Managing AI Agent Costs, Unit Economics, Profit Margins, and Outcome-Based Business Models | Eliza Hartmere | 277 ✓ | 28 ✓ | **blocked** (KDP blocked 2026-12-28; do not resubmit unchanged) | Business | **Beginner** (source: "Beginner to intermediate. No coding required") | economics-of-digital-labor.jpg ✓ |

Chapter list source for every row: `02-manuscript/chapter-*.md` headings in the book's own directory
(appendices excluded from counts). Site chapter titles match those headings for all 275 chapters.

## 3. Excluded (listed separately, not in the 15)

| Slug | Title | Author | Pages | Chapters | Status | Why excluded |
|---|---|---|---|---|---|---|
| ai-for-small-business | The Small Business AI Companion | Eliza Hartmere | 278 ✓ (PDF) | 20 (ch01–ch20) | draft — built/delivered for review, trim-or-keep pending, nothing published | Separate multi-platform lane (Google Play Books / print / audiobook), never Kindle/KDP per memory. It was present in the original `BOOKS` data (16th entry, Business filter) and has since been removed by the parallel implementation. |

## 4. Discrepancies and flags

1. **No title is confirmed live.** Public status must not imply availability: 1 in-review, 2 KDP-blocked,
   11 draft, 1 unconfirmed. The original `BOOKS` data labelled 15/16 "Coming soon" and only
   `engineering-private-ai` "In review" — that hides the 2 blocked titles (acceptable as a public label
   only if deliberate; internally they are blocked, appeal pending, never resubmit unchanged).
   The new `data/catalog.json` labels all 15 "Coming soon", additionally losing the in-review state.
2. **Level "Advanced" for all 15 in `data/catalog.json` is not grounded.** Clear error:
   `economics-of-digital-labor` is Beginner-to-intermediate/no-coding in its BOOK-STRUCTURE.
   `ai-integration-engineer` is stated Intermediate; `physical-ai-and-robotics` is basic→advanced mixed;
   `ai-code-failure-atlas`, `ai-model-training`, `forward-deployed-engineer` and
   `ai-agent-identity-engineering` state audience/prerequisites but no level (Advanced is an inference,
   not sourced). The other 8 are intermediate–advanced/advanced in source, so "Advanced" is defensible.
   Net grounded split: Beginner 1, Advanced 8, Intermediate/mixed 2, unverified 4.
3. **MCP subtitle unverified:** "Building Interactive AI Interfaces with MCP Apps" appears only in site
   data — not in the book's BOOK-STRUCTURE, and that book has no KDP submission sheet. All other
   14 subtitles verified verbatim in source.
4. **Stale page counts in KDP sheets (site data is correct):** `ai-code-failure-atlas` sheet says 263 and
   `ai-inference-engineering-atlas` sheet says 258, vs actual PDFs/site 356 and 360. All 15 site page
   counts match the current PDFs exactly.
5. **Working titles shown as final:** `physical-ai-and-robotics` (exact title taken, decision pending),
   `the-memory-contract` (clearance not done), `ai-integration-engineer` Book 6 (keep-or-switch pending).
6. **Covers:** all 15 exist in `ebooks/covers/`. The 5 SVG covers (code-failure, inference, mcp, memory,
   technical-architect) correspond to books with no JPG cover in `05-publishing/` (SVG only in
   `03-illustrations/cover.svg`); the other 10 have JPG covers. No missing cover.
7. **Category:** original site Business filter = economics + forward-deployed (+ excluded small-business).
   Forward-deployed is a hybrid (engineering audience, business outcomes) — Business classification is a
   site decision, not stated in the book source.
8. **Author:** Book 1 is Vedant Pandya everywhere (verified in KDP sheet + PDF metadata); all other 14
   are Eliza Hartmere. Site data matches.
