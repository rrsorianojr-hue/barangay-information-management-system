# Independent BIMS sites (pilot)
Use a clean checkout on Linux with Node 22 and Docker Compose v2. Keep this checkout at a stable path. Never add resident files or secrets to the build context.
Run as the server operator. The site ID is an internal identifier. It does not set the barangay name.

```sh
node --test deploy/sites.test.js
node deploy/sites.js create pilot 3101
node deploy/sites.js list
node deploy/sites.js start pilot
node deploy/sites.js status pilot
```

Repeat with another ID and unused port. Each project has its own database volume, private database network and session secret. The app listens on loopback only. Use a separate HTTPS hostname per site with a trusted reverse proxy forwarding X-Forwarded-Proto and Host. Never put two sites under different paths of one origin because offline browser data can be shared. No public domain is allocated here.

The initial admin username is admin. Retrieve ADMIN_PASSWORD privately from ~/.bims-sites/pilot/compose.json using a local editor. Protect this directory and never share it or commit it. Change the login password after first sign-in. Complete the barangay profile in Settings. Use node deploy/sites.js stop pilot to stop without removing records.

Before real use, verify two logins, cross-site session rejection, offline data separation, uploads, printing, restart persistence and encrypted backup recovery with fictional records. The database connection relies on a private single-host Docker network without TLS. Do not extend it across hosts. The CLI does not provide a web administrator portal or backups.
