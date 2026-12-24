# BIMS for a separate barangay account

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/rrsorianojr-hue/barangay-information-management-system/tree/bims-render)

## Pilot setup

1. Sign into the barangay's own Render workspace. Prepare a dedicated PostgreSQL database with an empty public schema, a trusted TLS certificate and a user allowed to create tables. Never reuse Mandaug's database. Disable public Data API access to BIMS tables if your provider offers it. Use the direct or session pooler connection, with URI-encoded credentials. For a private CA configure NODE_EXTRA_CA_CERTS with the provider certificate file before startup.
2. Click the button. Review the free Singapore web service. Set DATABASE_URL and a unique ADMIN_PASSWORD (minimum 8 characters, maximum 72 bytes, 16 or more characters recommended) privately in Render. Never paste them in GitHub or chat. Confirm the deployment. The template does not provision a database.
3. Open the assigned HTTPS address. Sign in as admin with the initial password. Change the password inside BIMS. ADMIN_PASSWORD is for initialization only. Fill in the blank barangay profile through Settings.
4. Keep BIMS_SITE_SECRET private and stable across redeployments. The startup check refuses existing public tables without a matching installation marker. Preserve the secret separately with encrypted backups. Never share secrets between sites.
5. Test with fictional records, including logins, forms, printing, offline sync, restart persistence and backup restoration before any real data. The Blueprint requests automatic deployment on every commit to bims-render. Review and test changes before merging. Confirm On Commit in Render Settings. Public URL-only services require a connected Git provider for automatic deployment. Free hosting can sleep or be suspended. Each installation is independently managed. No central console is included.

## Original project documentation

The following notes describe the original installation. Use the steps above for separate Render accounts.

# Barangay Information Management System (BIMS)

**Live System:** [https://mandaug.onrender.com](https://mandaug.onrender.com)

An integrated web and mobile-ready platform built for Philippine barangay governance, community engagement, and digital public service delivery. Powered by **Node.js**, **Express 5**, **EJS**, and **PostgreSQL**, the system combines a public-facing barangay website, an administrative and staff operations dashboard, an offline-capable field and QR attendance app, and a resident self-service portal.

---

## Core Modules & Capabilities

| Module | What It Does |
| --- | --- |
| **Public Barangay Website** | Dynamic Home, About Us, Barangay Officials, Organizational Charts & Committees, Services Directory, News & Announcements, Transparency Disclosures (PDF), Programs & Projects, Emergency Information, Community Concerns (with tracking numbers), Events, Photo Gallery (with bulk multi-photo uploads), and Contact pages—all editable via the built-in CMS. |
| **Sitios, Households & Families** | Hierarchical resident registry organized by Sitio, Household, and multi-family units with distinct family heads, relationships, permanent sitio numbering, printable lists, and automated duplicate detection. |
| **Resident Registry & Profiling** | Searchable masterlist with custom dynamic fields, sectoral classifications (Senior Citizens, PWD, 4Ps, Solo Parent, OSY, etc.), organization memberships, transfer flagging, and full change history. |
| **Certificates, Permits & IDs** | End-to-end issuance of Barangay Clearances, Indigency, Residency, Good Moral, Business/Construction/Event Permits, and PVC-style Barangay IDs with HMAC-SHA256 tamper-evident QR verification codes. |
| **Katarungang Pambarangay & Blotter** | Incident and dispute logging with respondent clearance flagging, automated KP summons/notices, hearing schedules, resolution tracking, and printable official KP forms. |
| **Events & Offline QR Attendance** | Event creation with real-time camera QR scanning, manual name lookup, offline IndexedDB queuing with automatic background sync, cross-sitio scanning permissions, and automated multi-language thank-you SMS notifications. |
| **Communications, Inbox & Alerts** | Two-way SMS (Android SMS Gateway integration) and Gmail relay inbox with read/unread management, scheduled & recurring broadcasts, targeted resident audience filters, and automated urgent/emergency concern routing. |
| **Centralized Printing & Reports** | Custom letterhead builder, printable masterlists, Excel (`.xlsx`) exports with embedded logos, household door stickers, QR attendance cards, and smart form auto-fill for uploaded `.docx`, `.xlsx`, and `.csv` templates. |
| **Resident Self-Service Portal** | Online registration with staff verification workflow, document & permit requests, real-time status notifications, and concern submission with tracking numbers. |
| **Security & Granular RBAC** | Role-based access control (Administrator, Custom Staff Roles, Resident) with per-subsection View/Edit/Print permission matrices, sitio-level data scoping, session protection, and a complete system audit trail. |

---

## Tech Stack

- **Backend:** Node.js (>= 18), Express 5, EJS
- **Frontend:** JavaScript, Bootstrap 5, Chart.js
- **Database:** PostgreSQL (Neon cloud Postgres in production; embedded PGlite in `data/pglite` for local testing)
- **Document & Data Processing:** ExcelJS, SheetJS (`xlsx`), `pdfjs-dist`, `qrcode`, Multer, Nodemailer
- **Offline & Mobile Support:** Service Workers, IndexedDB offline sync queue, Capacitor Android wrapper (`app/`)

---

## Run Locally

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Start the application:**
   ```bash
   npm start
   ```
   Open `http://localhost:3000` and sign in with username `admin` and password `admin123` (or `ADMIN_PASSWORD` in `.env`). When `DATABASE_URL` is omitted, data is stored locally in `data/pglite`.

---

## Production Deployment

1. **Database:** Create a PostgreSQL database (e.g., [Neon](https://neon.tech) or [Supabase](https://supabase.com)) and copy its `postgresql://` connection string.
2. **Hosting:** Deploy this repository on [Render](https://render.com) (or any Node.js host) with:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
3. **Environment Variables:**

   | Variable | Description |
   | --- | --- |
   | `NODE_ENV` | Set to `production` |
   | `DATABASE_URL` | PostgreSQL connection string (required) |
   | `SESSION_SECRET` | Optional; auto-generated and saved in the database when omitted |
   | `ADMIN_PASSWORD` | Optional; when omitted, a one-time setup page creates the administrator account on first launch |
   | `SITIOS` | Optional comma-separated list of sitios seeded on first start |

---

## Data Privacy

This system stores personal information governed by the **Data Privacy Act of 2012 (RA 10173)**. Accounts should be issued only to authorized personnel using least-privilege permissions, strong passwords, HTTPS transport, and regular database backups.

---

## About the Developer

<img src="public/img/developer.jpg" alt="Mario Jr P. Soriano" width="140" align="right" style="border-radius: 12px; margin-left: 16px; margin-bottom: 12px;" />

### **MARIO JR P. SORIANO** *(Mario Jr Pampilon Soriano)*
**System Developer and Project Initiator** · *Former SK Chairperson (2018–2022)*  
📍 Barangay Mandaug, Calape, Bohol, Philippines  
📧 [rrsorianojr@gmail.com](mailto:rrsorianojr@gmail.com) · 🌐 [mandaug.onrender.com](https://mandaug.onrender.com)

> *"What started as a vision during my service as SK Chairperson in 2018 has become my commitment to building a more organized, efficient, and responsive barangay administration through technology."*

**Mario Jr P. Soriano** is an educator, former public servant, administrative professional, and system developer from Calape, Bohol. He earned his **Bachelor of Secondary Education, Major in Mathematics**, from **Bohol Island State University (BISU), Calape Campus**, in 2019 as a **Leadership Awardee**.

His vision for BIMS began in **2018**, while serving as **Sangguniang Kabataan (SK) Chairperson of Barangay Mandaug**. Experiencing local governance firsthand, he saw the need for reliable records, organized information, efficient documentation, and systematic processes, and envisioned a digital platform that would help barangay personnel serve the community better.

He later taught secondary school for more than five years (Mathematics, Calculus, Physics, Trends in Social Science, Empowerment Technologies, and Accounting), completed TESDA Bookkeeping training, and gained experience in customer service, bookkeeping, virtual assistance, administration, real estate support, and digital marketing.

Driven by the vision he carried since 2018, he developed BIMS with Node.js, Express.js, PostgreSQL, JavaScript, EJS, Bootstrap, and Chart.js: a practical system for resident and household records, documents, incidents, and reports, built with offline use, record preservation, and ease of use in mind. He believes digital transformation should not be exclusive to large institutions; barangays deserve practical, accessible, and sustainable technology too.

### Education & Experience
- **Bachelor of Secondary Education, Major in Mathematics** — Bohol Island State University, Calape Campus (2019 · *Leadership Awardee*)
- **TESDA Bookkeeping Training** (March 2020)
- **Secondary Education, Class Valedictorian** — Bohol Province Institute (2015)
- **Elementary Education, 1st Honorable Mention** — Mandaug Gamay Elementary School
- **Roles:** SK Chairperson, Barangay Mandaug (*Jun 2018 – Oct 2022*) · Customer Service Representative, TaskUs Bohol (*May 2022 – Sep 2022*) · Secondary School Teacher, Campao Oriental High School (*Oct 2022 – Jul 2025*) · Freelance / Digital Professional (*May 2025 – present*)

### Technical & Professional Skills
- **System Development:** Node.js, Express.js, PostgreSQL, JavaScript, EJS, Bootstrap 5, Chart.js, IndexedDB & Offline Sync
- **Business Systems:** QuickBooks Online, Xero, Zoho Books, NetSuite, Excel, Google Sheets, CRM & Workflow Tools
- **Professional:** Administrative Management, Bookkeeping, Records Management, Report Preparation, Process Organization, Digital Marketing

### Message from the System Developer
I believe that technology should make public service more efficient, accessible, and responsive to the needs of the community.

The idea of developing a Barangay Information Management System has been a personal dream of mine since 2018, when I was serving as the SK Chairperson of Barangay Mandaug. During that time, I began envisioning a system that could help make barangay administration more organized and capable of responding to the growing demands of the community and the changing times.

Years later, I took steps to turn that vision into reality through the development of BIMS. What was once an idea has gradually become a working digital platform designed to improve information management, document processing, records maintenance, reporting, and other essential barangay operations.

This project is more than just developing a website or an application. It represents years of carrying a vision inspired by my experience in public service and my belief that even at the barangay level, technology can make a meaningful difference.

I recognize that building a system is a continuous process. It requires listening, learning, adapting, and improving. My commitment is to continue developing BIMS in a way that responds to the actual needs of barangay personnel and the people they serve.

I hope this initiative will contribute to a more organized, efficient, and responsive Barangay Mandaug and encourage the continued adoption of practical digital solutions in local governance.

*From a dream in 2018 to a digital initiative for better public service.*

> **Acknowledgment:** My sincere gratitude goes to the entire Barangay Mandaug administration: the Punong Barangay, the members of the Sangguniang Barangay, and all barangay personnel whose dedication makes essential public services possible. Above all, this project is dedicated to the people of Barangay Mandaug, whose welfare, convenience, and continued progress remain at the heart of this initiative.  
> **Motto:** *Progress through technology, service through innovation.*

---

## License

This project is licensed under the **MIT License**.
