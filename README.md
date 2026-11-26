# Barangay Information Management System

**Live Deployment:** [https://mandaug.onrender.com](https://mandaug.onrender.com)

A full-stack web and mobile-ready management platform designed for Philippine barangay governance, community engagement, and digital public service delivery. Built with **Node.js**, **Express 5**, **EJS**, and **PostgreSQL**, the system unifies a public-facing barangay website, an administrative and staff operations dashboard, an offline-capable field/QR attendance app, and a resident self-service portal.

---

## Core Modules & Capabilities

| Module | Key Capabilities |
| --- | --- |
| **Public Barangay Website** | Dynamic Home, About Us, Barangay Officials, Organizational Charts & Committees, Services Directory, News & Announcements, Transparency Disclosures (PDF), Programs & Projects, Emergency Hotlines & Evacuation Maps, Community Feedback & Tracking, Photo Gallery (with bulk multi-photo uploads), and Contact pages—all managed via the built-in CMS. |
| **Sitios, Households & Families** | Hierarchical resident registry organized by Sitio, Household, and multi-family units with distinct family heads, relationships, permanent sitio numbering, and automated duplicate detection. |
| **Resident Registry & Profiling** | Searchable masterlist with custom dynamic fields, sectoral classifications (Senior Citizens, PWD, 4Ps, Solo Parent, OSY, etc.), organization memberships, transfer flagging, and full change history. |
| **Certificates, Permits & IDs** | End-to-end issuance of Barangay Clearances, Indigency, Residency, Good Moral, Business/Construction/Event Permits, and National ID-style PVC Barangay IDs with HMAC-SHA256 tamper-evident QR verification codes. |
| **Katarungang Pambarangay & Blotter** | Incident and dispute logging with respondent clearance flagging, automated KP summons/notices, hearing schedules, resolution tracking, and printable KP forms. |
| **Events & Offline QR Attendance** | Event creation with real-time camera QR scanning, manual name lookup, offline IndexedDB queuing with automatic background sync, cross-sitio scanning permissions, and automated multi-language thank-you SMS notifications. |
| **Communications, Inbox & Alerts** | Two-way SMS (Android SMS Gateway integration) and Gmail relay inbox with read/unread management, scheduled & recurring broadcasts, targeted resident audience filters, and automated urgent/emergency concern routing. |
| **Centralized Printing & Reports** | Custom letterhead builder, printable masterlists, Excel (`.xlsx`) exports with embedded logos, household door stickers, QR attendance cards, and smart form auto-fill for uploaded `.docx`, `.xlsx`, and `.csv` templates. |
| **Resident Self-Service Portal** | Online registration with staff verification workflow, document & permit requests, real-time status notifications, and concern submission with tracking numbers. |
| **Security & Granular RBAC** | Role-based access control (Administrator, Custom Staff Roles, Resident) with per-subsection View/Edit/Print permission matrices, sitio-level data scoping, session protection, and a complete system audit trail. |

---

## Tech Stack

- **Backend:** Node.js (>= 18), Express 5, EJS templating
- **Database:** PostgreSQL (Neon cloud Postgres in production; embedded PGlite for zero-config local development)
- **Document & Data Processing:** ExcelJS, SheetJS (`xlsx`), `pdfjs-dist`, `qrcode`, Multer, Nodemailer
- **Mobile & Offline Support:** Service Workers, IndexedDB offline sync queue, Capacitor Android wrapper (`app/`)

---

## Local Development

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment (optional):**
   Copy `.env.example` to `.env` if you want to connect an external PostgreSQL database or set a custom initial admin password. When `DATABASE_URL` is omitted, the application automatically initializes a local PostgreSQL instance inside `data/pglite`.
3. **Start the server:**
   ```bash
   npm start
   ```
   Open `http://localhost:3000` and sign in using the administrator credentials configured on first setup (or `admin` / `admin123` in local test mode).

---

## Production Deployment

1. **Database:** Provision a PostgreSQL database (e.g., [Neon](https://neon.tech) or [Supabase](https://supabase.com)) and copy its `postgresql://` connection string.
2. **Web Service:** Deploy this repository to [Render](https://render.com) (or any Node.js host) with:
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
3. **Environment Variables:**

   | Variable | Description |
   | --- | --- |
   | `NODE_ENV` | Set to `production` |
   | `DATABASE_URL` | PostgreSQL connection string (required) |
   | `SESSION_SECRET` | Secret key for signing cookies (auto-generated and persisted if omitted) |
   | `ADMIN_PASSWORD` | Optional initial administrator password (if omitted, a one-time setup screen appears on first launch) |
   | `SITIOS` | Optional comma-separated list of initial sitios to seed on first boot |

---

## Data Privacy & Compliance

This system processes personal and sensitive resident information governed by the **Data Privacy Act of 2012 (Republic Act No. 10173)**. Access should be restricted strictly to authorized barangay personnel using least-privilege role permissions, strong passwords, HTTPS transport, and scheduled database backups.

---

## About the Developer

**Mario Jr Soriano**  
Full-Stack Developer & Systems Builder · Bohol, Philippines

Mario Jr Soriano is a full-stack web developer, Electrical Technology student, and operations specialist based in Bohol, Philippines. He designs and builds practical, community-focused software systems—bridging local government digital transformation, full-stack Node.js/PostgreSQL web applications, offline-first field tools, and automated communication workflows.

- **GitHub:** [@rrsorianojr-hue](https://github.com/rrsorianojr-hue)
- **Focus Areas:** Civic Tech & Barangay Information Systems, Full-Stack JavaScript/Node.js, PostgreSQL Architecture, Offline-Capable Field Applications, and Workflow Automation

---

## License

This project is licensed under the **MIT License**.
