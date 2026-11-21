# Barangay Mandaug Information System: handoff notes

Updated 2026-11-22.

## The system

- **What it is:** a barangay records and services system for Barangay Mandaug. It has a public website, admin and staff dashboards, and a resident portal.
- **Stack:** Node.js with Express 5 and EJS pages.
- **Database:** Postgres on Neon. When no `DATABASE_URL` is set (local testing only), it uses a built-in test database in `data/pglite`.
- **Hosting:** Render, at https://mandaug.onrender.com. Every push to `main` on GitHub deploys automatically.
- **AI:** Groq (`lib/ai.js`). The function is still named `callGemini` for historical reasons.

## Rules and decisions to keep

- **Database changes:**
  - Only use `CREATE ... IF NOT EXISTS` and `ADD COLUMN IF NOT EXISTS`.
  - The live database must never lose data.
  - Never rename or drop columns.
- **`schema.sql` and `db.js` must match the code.** The "KP Forms Added" commit (`5f6ab00`) rewrote them with a different table layout, which broke every new database. They have now been restored to the layout the code uses.
- **Secrets** are stored in settings under keys that start with `_` (for example `_smtp_pass`, `_fb_page_token`, `_session_secret`). Those keys are never sent to pages.
- **Staff access:**
  - Admins see everything.
  - A staff account is limited by its sitio list and by its per-module view, edit and print permissions (Users page).
  - `lib/util.js` → `moduleGuard` enforces this for every staff page.
- **Approval for staff edits** was removed at the user's request. Don't bring it back.
- **Publishing:** ask before pushing to GitHub, which deploys live, and before deleting any live data.
- **Tooling:** on this Windows machine, write helper scripts to a file before running them. Shell heredocs mangle backslashes.

## Done in this round (not yet committed or published)

| Request | Status |
|---|---|
| New or reset databases broken ("column does not exist" errors) | Fixed: `schema.sql` and `db.js` restored and completed |
| Duplicates not flagged | Fixed: blank birthdates now count as unknown, and the Duplicates tab and export work |
| Residents list and export crashed for staff limited to sitios | Fixed |
| Staff access not really limited | Fixed: central guard added, the menu hides pages the staff member can't open, and "Inventory" is now a permission |
| Printing Health and Inventory: `letterhead.getConfig is not a function` | Fixed |
| Editing blotter: `residentOptions is not defined` | Fixed |
| Upload forms: `Cannot read properties of undefined (reading 'anchors')` | Fixed: falls back to a simpler Excel reader |
| Upload template: AI "Failed to generate JSON" | Fixed: retries and reads JSON out of the reply |
| Download offline data: IndexedDB version error | Fixed |
| Dashboard "Families" card went to household heads | Fixed |
| Send Newsletter: page missing | Built: see below |
| Offline app queried a table that doesn't exist (`document_templates`) | Fixed |

**Newsletter page** (`/newsletter`, admin only, also in the sidebar):

- Connect the barangay email. For Gmail, use an App password. The password is stored privately, and there's a "Send test" button.
- Send to every resident with an email address, or only chosen sitios. It sends in batches of 40 with hidden recipients (BCC).
- Optionally post the same message to the barangay Facebook Page, using a Page ID and Page access token.
- A "Help me write" AI button drafts the message.

**Tested locally on a fresh database:**

- All ~70 pages load.
- Duplicate flagging works.
- A limited staff account is blocked from 15 other modules and from other sitios.
- The newsletter saves settings, hides the password, and reports send errors clearly.

## Still to do (from the user's list)

1. **Pre-set sitios:**
   - New databases no longer get sitios unless the `SITIOS` environment variable is set on Render.
   - Remove that variable on Render to stop the presets.
   - The 7 existing sitios on the live site can be renamed or deleted by the admin on the Sitios page. Ask the user before deleting any live data.
2. **Printing:** let the user set margins at print time, and add "Save as Word (.doc)".
3. **Forms:** accept Word (.docx) forms, not just Excel.
4. **Moving a resident to another sitio:**
   - Their details should move with them.
   - Ask whether the whole household or family moves too.
5. **KP Forms 7–25:** adjust the spacing and lines automatically.
6. **AI writing help on all description fields:**
   - Make "Suggested post / details filled in" actually fill the fields.
   - `lib/ai.js suggestFieldValue` now accepts `long: true` for paragraph-length text.
7. **Transparency uploads, auto-redact signatures:** this can't be done reliably by automatic detection. Suggest a manual "draw a black box" redaction tool instead. Discuss with the user.
8. **AI image generator for tarpaulins and photos:** needs an image-generation service and key; Groq has none. Ask the user which service to use.
9. **Photo uploads:** allow selecting several photos at once.
10. **"Organized numbering for all":** unclear. Ask the user what should be numbered (sitios, households, documents, list rows?).
11. **Overall review** after the items above.

## Security warning

`lib/ai.js` contains a hard-coded Groq API key (`DEFAULT_GROQ_API_KEY`), and it is in the GitHub history.

1. Create a new key in the Groq console and delete the old one.
2. Set it as `GROQ_API_KEY` on Render, or save it on the Website → AI key page.
3. Remove the hard-coded value from the code.

## Exact next step

1. Review the uncommitted changes. They pass the local tests.
2. Approve the commit and push to `main`, which deploys to Render.
3. After the deploy, check on the live site:
   - Residents → Duplicates
   - Blotter edit
   - Health print
   - Inventory print
   - Newsletter
   - One limited staff account
4. Answer the open questions: items 1, 7, 8 and 10 above.
