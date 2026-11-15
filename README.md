# Barangay Information Management System

Live site: https://mandaug.onrender.com (Render service "mandaug", database on Neon project "barangay-bims"). Sitios are managed by administrators on the Sitios page.

An online system for a barangay office, with a portal for residents.

**Public website:** Home, About Us, Officials, Services, News, Transparency (PDF downloads),
Programs and Projects, Emergency Information, Community (concerns with tracking numbers, events,
gallery) and Contact, all edited by staff under **Website** in the dashboard. Uploaded photos and PDFs
are stored in the database, so they survive redeploys.

| Feature | What it does |
| --- | --- |
| Sitios, households and families | Residents grouped per sitio; each household can hold several families, each with its own head and relationships; printable name lists ordered by household number |
| Resident Management | Searchable list of residents with detailed records, sector tags and a history of changes |
| Household Management | Households with members, household head and relationships |
| Document Issuance | Barangay Clearance, Indigency, Residency, Good Moral and more, with control numbers and a print / PDF view |
| Permit Management | Business, construction, fencing and event permits with an approval log, validity dates and renewals |
| Template Editor | Administrators design the wording of every certificate and permit using fill-in fields |
| Incident Logging | Complaints and disputes with status, resolution and an audit trail; open cases flag the respondent when a clearance is requested |
| Resident portal | Residents register, request documents, apply for permits and get notified of the result |
| Administration | Staff accounts, barangay details and logos, full audit log |

## Run it on your PC

Needs [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000 and sign in with username `admin`. On your own PC the
first password is `admin123` (or whatever `ADMIN_PASSWORD` is set to in `.env`).
Change it right away under **My account**, then fill in **Settings** with your
barangay's name, officials and logos.

With no `DATABASE_URL` set, data is kept in the `data` folder next to the app.

## Put it online

The app needs two things: a Postgres database and a place to run Node.js. Both have free tiers.

1. **Database** – create a free Postgres database at [Neon](https://neon.tech) or
   [Supabase](https://supabase.com) and copy its connection string
   (it starts with `postgresql://`).
2. **Code** – put this folder in a GitHub repository (private is fine).
3. **Hosting** – at [Render](https://render.com) choose *New → Web Service*, pick the
   repository, and use:
   - Build command: `npm install`
   - Start command: `npm start`
4. **Environment variables** – add these in the hosting dashboard:

   | Name | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | the connection string from step 1 (required) |
   | `SESSION_SECRET` | optional; when empty the app generates one and keeps it in the database |
   | `ADMIN_PASSWORD` | optional; when empty you create the administrator on the setup page |
   | `SITIOS` | optional; the barangay's sitios separated by commas, created on the first start |

5. Deploy. Tables and the starting templates are created automatically on first start.
6. Open the site right away. With no `ADMIN_PASSWORD` set it shows a one-time
   **First-time setup** page where you create the administrator account. Do this
   immediately, because the first person to open the page gets to create that account.

Any other Node.js host (Railway, Fly.io, a VPS) works the same way. Always serve the
site over HTTPS, which these hosts do by default.

## Set it up for another barangay

Each barangay gets its own copy: the same GitHub repository, but its own database and
its own web address, so their records never mix.

1. In Neon, create a **new project** for the barangay and copy its connection string.
2. In Render, create a **new Web Service** from this same repository, named after the
   barangay (the name becomes the address, e.g. `banilad` → `banilad.onrender.com`).
   Region Singapore, build `npm install`, start `npm start`.
3. Add `NODE_ENV=production`, the new `DATABASE_URL`, and optionally `SITIOS`.
4. Deploy, open the site, and create the barangay's administrator on the setup page.
5. That administrator fills in **Settings** (name, logos, officials, contact details),
   the **Sitios**, **Templates** and **Website content**.

Publishing an update to GitHub redeploys every barangay's copy automatically.

## Own domain (e.g. mandaug.gov.ph)

1. Register the domain. Philippine government domains (`.gov.ph`) are requested by the
   LGU from DICT; other domains can be bought from any registrar.
2. In Render, open the service → **Settings → Custom Domains → Add** and enter the domain
   (and `www.` version if wanted).
3. At the domain's DNS provider, add the records Render shows (usually a `CNAME` to the
   `onrender.com` address, or an `A` record for the bare domain), then click **Verify**.
   Render issues the HTTPS certificate automatically.

## Roles

- **Administrator** – everything, including templates, users, settings and the audit log.
- **Staff** – residents, households, documents, online requests, permits and incidents.
- **Resident** – own portal only. A self-registered resident must be verified by staff
  (Residents → *Awaiting verification*) before requests are accepted.

## Data privacy

The system stores personal information covered by the Data Privacy Act of 2012
(RA 10173). Give accounts only to authorized personnel, use strong passwords, and back
up the database regularly (Neon and Supabase both offer backups).

## Project layout

```
server.js        app start-up, sessions, security headers
db.js            database connection, table creation, first admin account
schema.sql       all tables
lib/             helpers, default templates, document generation
routes/          public pages, resident portal, records, services, admin
views/           pages (EJS templates)
public/          stylesheet and browser script
```

## Credits

The module list and certificate layout were informed by two open-source projects:
[rhalp10/BMIS](https://github.com/rhalp10/BMIS) (MIT) and
[KarmaBlackshaw/barangay-management-system](https://github.com/KarmaBlackshaw/barangay-management-system).
All code and certificate wording here were written new for this project.
