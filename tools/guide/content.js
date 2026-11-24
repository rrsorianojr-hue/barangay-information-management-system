// The BIMS user guide: one source for the Word/PDF files (make.js) and the web Help page (/help).
// aud: 'all' = residents and staff, 'staff' = staff and officials only.
const blocks = [];
let aud = 'all';
const add = (b) => blocks.push({ aud, ...b });
const AUD = (a) => { aud = a; };
const PART = (part, text) => add({ t: 'h1', part, text });
const H2 = (text) => add({ t: 'h2', text });
const H3 = (text) => add({ t: 'h3', text });
const P = (text) => add({ t: 'p', text });
const B = (items) => add({ t: 'bul', items });
const N = (items) => add({ t: 'num', items });
const TIP = (text, label = 'Tip') => add({ t: 'tip', label, text });
const QUOTE = (text, by) => add({ t: 'quote', text, by });
const TABLE = (head, rows, widths) => add({ t: 'table', head, rows, widths });
const DEVCARD = () => add({ t: 'devcard' });

/* ============ PART 1 ============ */
PART('Part 1', 'What is this about?');
P('The **Barangay Information Management System (BIMS)** is the online office system of Barangay Mandaug, Calape, Bohol. It keeps the barangay\'s records in one secure place and lets the office serve residents faster: from the resident registry and barangay IDs, to certificates, permits, the Katarungang Pambarangay (blotter) and community events, down to text messages and emails to residents.');
P('It replaces paper logbooks and scattered spreadsheets with one system that the whole office shares. Every record is searchable, every printed document has a control number, and every change is written in an audit log.');
H2('Who uses it');
TABLE(['User', 'What they do in the system'], [
  ['**Administrator**', 'Everything: staff accounts and permissions, barangay settings, logos and signatures, templates, connections for text and email, the audit log.'],
  ['**Staff and officials**', 'The sections their account allows: residents, documents, requests, permits, blotter and KP, events, messages, health, inventory, website content. Each section can be set to view, edit or print.'],
  ['**Barangay Tanod and KP officers**', 'Receive a text when a summons or notice is ready to serve, and record the officer\'s return.'],
  ['**Residents**', 'Use the Resident Portal: request documents, see the status, view their barangay ID and record, send concerns, report incidents and read announcements.'],
  ['**The public**', 'Read the barangay website: officials, services, news, transparency reports, emergency numbers, and track a request or concern by its number.'],
], [2600, 6760]);
H2('Ways to open it');
B([
  '**Website** on any computer or phone: https://mandaug.onrender.com',
  '**Mandaug BIMS Android app**: a free app with a clean menu, printing and file downloads. Download it from the website (Download the app page).',
  '**Offline Field App**: for house-to-house profiling with no signal. Records are saved on the phone and sent when there is internet.',
]);
H2('Main benefits');
B([
  'Faster service: documents filled in automatically from the resident\'s record, printed with control numbers, signatures and QR verification.',
  'Residents are informed: automatic text and email updates when a request moves along, when a case is filed or a hearing is set, and when an attendance is scanned.',
  'Fewer mistakes: one record per resident, careful handling of family members who share one mobile number, and the right notice sent only to the right party.',
  'Transparency and accountability: every action is logged with the user and time.',
  'Low cost: runs on free hosting, texts through an Android phone (SMS Gateway) and email through Gmail.',
]);
H2('Data privacy');
P('The system holds personal information protected by the **Data Privacy Act of 2012 (RA 10173)**. Accounts are given only to authorized personnel, each person sees only the sections they need, and every action is logged. Health records are confidential and visible only to accounts given that permission. Never share your password.');

/* ============ PART 2 (staff) ============ */
AUD('staff');
PART('Part 2', 'Features');
P('The features are grouped the way they appear in the menu.');
H2('Records');
TABLE(['Feature', 'What it does'], [
  ['Dashboard', 'Summary of residents, households, requests, cases and events, with shortcuts to daily work.'],
  ['Sitios', 'Residents grouped per sitio, with counts and printable name lists.'],
  ['Residents', 'Complete resident profiles: personal details, contact numbers, email, emergency contact, sector tags (senior, PWD, 4Ps, solo parent, voter, youth), organizations, occupation, photo and signature. History of changes. Search and filters.'],
  ['Households and families', 'Households with several families, each with its own head and relationships. Household heads list and household stickers.'],
  ['Import', 'Bring in residents from Excel or CSV, with a review step before saving.'],
  ['Barangay ID', 'Prints IDs with photo, signature, QR code, validity and the emergency contact block.'],
  ['Resident accounts', 'Staff can create a username and one-time password for a resident and print a login slip. The resident sets their own password on first sign-in.'],
  ['Registration approvals', 'Residents who registered online are checked and verified by staff before their requests are accepted.'],
], [2600, 6760]);
H2('Services');
TABLE(['Feature', 'What it does'], [
  ['Issued documents', 'Barangay Clearance, Indigency, Residency, Good Moral and more. Filled from the resident record, with control number, quick validity choices (30, 60, 90 days, 6 months, 1 year or a custom date), e-signatures and print or PDF.'],
  ['Online requests', 'Requests from the Resident Portal. Each stage (Received, Being prepared, Waiting for signature, Needs more information, Ready for pickup, Released) can notify the resident by text and email.'],
  ['Permits', 'Business, construction, fencing and event permits with an approval log, validity dates and renewals.'],
  ['Forms and Templates', 'Administrators design the wording of every certificate and permit with fill-in fields. A library of barangay forms.'],
  ['E-signatures', 'Officials draw a signature or upload a photo of it (the background is removed automatically). When printing, include the e-signature or leave it blank to sign by hand.'],
], [2600, 6760]);
H2('Peace and order');
TABLE(['Feature', 'What it does'], [
  ['Katarungang Pambarangay', 'Complaints and disputes with case numbers, parties, details, status and hearing dates. Parties may be residents or non-residents (typed name and contact number).'],
  ['KP forms', 'All official KP forms (KP 7 to KP 25), filled in from the case: summons, notices of hearing, Pangkat constitution, settlement, certificate to file action and more.'],
  ['Automatic KP notices', 'When a case is filed, a hearing is set or the status changes, each party gets their own message. Each KP form notice goes only to the party it is addressed to, with an optional copy to the other party. In Filipino, English or Cebuano.'],
  ['Service and officer\'s return', 'Assign a summons or notice to a Tanod (who gets a text), then record how and when it was served. The KP 9 Officer\'s Return is filled in automatically.'],
  ['Lupon and Tanod roster', 'Lupon members, Tanods and the Lupon secretary chosen from the residents list; used to build the Pangkat and fill the forms.'],
  ['Community concerns', 'Concerns and feedback from residents and the public, each with a tracking number.'],
], [2600, 6760]);
H2('Events and attendance');
B([
  'Create events (assemblies, clean-ups, distributions, seminars) and print QR cards.',
  'Scan a resident\'s barangay ID QR code with a phone camera to record attendance.',
  'Optional automatic text to the resident when they are scanned.',
  'Printable attendance lists.',
]);
H2('Messages (text and email)');
B([
  '**Send texts and emails** from resident pages, cases, requests and the Messages box, through the barangay\'s Android SMS Gateway and Gmail.',
  '**Choose who receives it**: by sitio, by filters (sex, age, sectors, household or family heads, occupation, organizations such as the women\'s group or farmers), or by picking specific residents. A Count button shows how many will receive it.',
  '**Formal greetings by name** in Filipino, English or Cebuano.',
  '**Shared numbers handled safely**: when several residents use one number, one text is sent that names each of them, and each message is filed under the right person.',
  '**Scheduled and repeating messages**: send later, or every day, week or month.',
  '**Newsletter**: post to the portal and send by text and/or email, with separate audiences for text and email or the same people for both.',
  '**Inbox**: replies by text and email shown as conversations, like a phone messaging app.',
  '**One Gmail per sitio** (optional): spreads the daily email limit across several Gmail accounts.',
]);
H2('Operations and administration');
TABLE(['Feature', 'What it does'], [
  ['Offline Field App', 'House-to-house profiling without internet; records sync later.'],
  ['Health and disease cases', 'Confidential health registry, for authorized accounts only.'],
  ['Supplies and equipment', 'Inventory of barangay supplies and equipment.'],
  ['Website content and committees', 'Edit the public website: news, officials, services, transparency PDFs, projects, gallery, emergency numbers, committees.'],
  ['Users and permissions', 'Staff accounts with per-section view, edit and print rights, and sitio assignments.'],
  ['Resident fields', 'Add your own fields and organizations to resident records.'],
  ['Settings', 'Barangay details, logos, officials, ID validity, control numbers, document header, signatures, connections for text and email.'],
  ['Audit log', 'Who did what and when.'],
], [2600, 6760]);

/* ============ PART 3 (staff) ============ */
PART('Part 3', 'Guide to the web system');
P('This part explains the BIMS website and database the barangay office uses every day, on a computer or a phone. All records are kept in one online database, so every computer and phone sees the same, up-to-date information. The Android app opens the same system (see Part 5).');
H2('1. Signing in');
N([
  'Open https://mandaug.onrender.com (or the Mandaug BIMS app) and tap **Sign in**.',
  'Type your username and password from the administrator.',
  'The first time, you will be asked to set your own password. Use at least 8 characters that are hard to guess.',
  'To change your password later, open **My account**.',
  'When you are done, tap **Sign out**, especially on a shared computer.',
]);
TIP('The website runs on a free server that sleeps when no one uses it. The first page of the day can take up to a minute to open; after that it is fast.');
H2('2. Finding your way');
P('The screen has three parts:');
B([
  '**Top bar**: the barangay name (click it to return to the Dashboard), the Inbox bell (administrators), the website, your account and Sign out.',
  '**Menu**: on a computer, all sections are on the left, grouped into Records, Events, Services, Peace and order, Operations, Public website and Administration. In the app, tap **☰** at the top or **Menu** at the bottom for the same list.',
  '**Main area**: the page you opened. Most lists have a search box, filters, Apply and Reset, and buttons to print or export.',
  'You only see the sections your account is allowed to use. Ask the administrator if you need another one.',
  '**Help** in the menu opens this guide.',
]);
H2('3. Dashboard and sitios');
B([
  '**Dashboard**: totals for residents, households, families, pending requests and permits, unsettled cases, residents awaiting verification and new concerns. Click a box to open that list. Below are the population profile and the per-sitio breakdown.',
  '**Sitios** (administrators): add a sitio with its number and name; rename it and Save. Click a sitio to see its residents and households, and print its name list.',
]);
H2('4. Residents');
H3('Find a resident');
N([
  'Go to **Residents** and type a name in **Search**.',
  'Narrow the list with the sitio and status tabs, then click **Search**.',
  'Click a name to see a summary, then **Open Full Profile** or **Edit Record**.',
  'Click **Export Excel** to download the list (it follows the current search, sitio and status).',
]);
H3('Add a resident');
N([
  'Go to **Residents** and tap **Add resident**.',
  'Fill in the name, birth date, sex, civil status, sitio and household.',
  'Add the mobile number and email if any. These are used for notices and updates.',
  'Fill in the emergency contact (name, relationship, number). It prints on the barangay ID.',
  'Tick sectors and organizations, then **Save**.',
]);
H3('Photo, signature and ID');
B([
  'On the resident\'s page, take or upload a photo and add a signature (draw it, or upload a photo of it; the background is removed automatically).',
  'Photos and signatures that residents upload in the portal wait for staff approval on the resident\'s page.',
  'Tap **Print ID**, check the photo, signature, validity and emergency contact, choose whether to include e-signatures, then print.',
]);
H3('Households, import and accounts');
B([
  'A household can hold several families. Set each family\'s head and each member\'s relationship. **Household heads** lists all heads with printable lists and stickers.',
  '**Import Excel**: choose the file, check the review screen (matched columns, duplicates, errors) and confirm.',
  '**Resident accounts**: open a resident (or select several) and choose **Create account**. Give the printed login slip to the resident; they set their own password on first sign-in.',
]);
TIP('Residents who registered on their own appear under Residents › Awaiting verification. Check their details and verify them before their requests are accepted.');
H2('5. Documents and requests');
H3('Issue a document at the counter');
N([
  'Go to **Issued documents › New**, choose the document type and search the resident.',
  'Type the purpose and choose the validity: 30, 60 or 90 days, 6 months, 1 year, or a custom date.',
  'Check the preview, include or leave out the e-signatures, then **Print** or save as PDF.',
  'The control number and QR code let anyone verify the document on the website (Verify page).',
]);
H3('Handle online requests');
N([
  'Go to **Online requests**. New requests are at the top.',
  'Open a request and set its stage: **Received**, **Being prepared**, **Waiting for signature**, **Needs more information**, **Ready for pickup** or **Released**. Add a note if needed.',
  'Tick **Notify the resident** to send a text and/or email. The message greets the resident by name.',
  'When it is ready, issue the document from the request so the records are linked.',
]);
H3('Permits and templates');
B([
  '**Permits › New**: choose the type, fill in the details and fees, set the validity, then approve or decline. Renewals copy the previous permit.',
  '**Forms and Templates** (administrators): edit the wording of each certificate and permit with fill-in fields such as the resident\'s name, age, sitio and purpose.',
]);
H2('6. Katarungang Pambarangay');
H3('File a case');
N([
  'Go to **Katarungang Pambarangay › New**.',
  'Choose the complainant and respondent from the residents list, or type the name and mobile number of a non-resident.',
  'Write the details, choose the notice language (Filipino, English or Cebuano), and keep **Notify the parties** ticked so each party gets their own message.',
  'Save. The case number is assigned automatically.',
]);
H3('Work on the case');
TABLE(['Tab', 'Use it to'], [
  ['KP forms', 'Open and print any KP form (KP 7 to KP 25), already filled from the case. After printing, send the matching notice: it goes only to the right party, with an optional copy to the other party.'],
  ['Service', 'Step 1: assign the summons or notice to a Tanod (they receive a text). Step 2: record who received it, how and when. The KP 9 Officer\'s Return fills itself in.'],
  ['Pangkat', 'Choose the Pangkat members from the Lupon roster. KP 11 can be printed from here.'],
  ['Hearing', 'Set the hearing date and time. Both parties are notified with different messages.'],
  ['Status', 'Update the status (mediation, conciliation, settled, certified to file action, and so on).'],
  ['Message', 'Send any other text or email to a party.'],
], [2000, 7360]);
TIP('The message texts are prepared already. Choose the language and press Send. Tap Edit message only to change the wording. Lupon members, Tanods and the Lupon secretary are set in Roster.');
H2('7. Events and attendance');
N([
  'Go to **Events and Attendance › New event** and type the name, date, time and place.',
  'Optional: turn on the text to residents when they are scanned, and write the message.',
  'On the day, open **Scan attendance** on a phone and scan each resident\'s barangay ID QR code.',
  'Print or download the attendance list from the event page.',
]);
H2('8. Text messages and emails');
H3('Send a message');
N([
  'Open the message box (on a resident, a case, a request, or **Messages**) and choose **Text**, **Email** or both.',
  'Choose who receives it: sitios, filters and/or **Only these residents**. Tap **Count who will receive it** to check.',
  'Write the message and choose the greeting language. Each person is greeted by name.',
  'Press **Send**. Sent messages appear in the Inbox.',
]);
TIP('If two or more residents share one mobile number, they receive one text that names each of them. A message sent from one resident\'s page names only that resident.', 'Shared numbers');
H3('Scheduled messages, newsletter and inbox');
B([
  '**Scheduled messages**: write the message, choose the recipients, then Once, Daily, Weekly or Monthly and the time. Pause, resume, send now, edit or delete from the list.',
  '**Newsletter** (administrators): write the subject and message, tick Portal post, Text and/or Email, set **Who receives it** for each (the same people for both, or different people), then send.',
  '**Inbox**: replies by text and email shown as conversations per person, newest at the bottom.',
]);
H2('9. Reports and printing');
N([
  'Open the list you need (Residents, Household heads or a sitio) and choose **Print** or **Print report**.',
  'Choose who to include (All, All Active, a sitio, or a sector such as senior citizens, PWD or 4Ps members).',
  'Choose the columns, the header (logos and lines) and the signatories.',
  'Check the preview, then print or save as PDF. Use Export Excel when you need a spreadsheet.',
]);
H2('10. The public website');
P('The public website is what residents and visitors see without signing in. Staff with the Website permission edit it under **Website content**: choose the page or kind of post, **Add** or **Edit**, add photos or PDFs, and **Save**. Changes show at once.');
TABLE(['Website page', 'What to keep up to date'], [
  ['Home', 'Welcome text, message from the Punong Barangay, announcements, upcoming events, ongoing projects, photos.'],
  ['About Us', 'History, profile and demographics, location and boundaries, map, organizational structure.'],
  ['Officials and Committees', 'Officials with photos and contact numbers, committees, organizational charts.'],
  ['Services, News, Projects', 'Commonly requested documents, announcements and advisories, programs and projects.'],
  ['Transparency', 'PDF reports for download (budget, procurement, full disclosure).'],
  ['Emergency', 'Hotlines, evacuation centers, hazard-prone areas, BDRRM committee.'],
  ['Community, FAQs, Contact', 'Concerns with tracking numbers, gallery, questions and answers, location and contact numbers.'],
  ['Verify', 'Anyone can check a printed document by its control number or QR code.'],
], [2800, 6560]);
H2('11. Other sections');
B([
  '**Community concerns**: read, answer and close concerns. Each has a tracking number the sender can check on the website.',
  '**Health and disease cases**: confidential; only for accounts with that permission.',
  '**Supplies and equipment**: items, quantities and their condition.',
  '**Offline Field App**: open it on the phone once while online, then use it in the field without signal. Records are sent when the phone is back online.',
]);
H2('12. Administration');
H3('Users and permissions');
N([
  'Go to **Users › Add user**. Set the name, username and a starting password.',
  'Choose the role, then tick the sections and whether they may **view**, **edit** or **print**.',
  'Optionally limit the user to certain sitios, and allow sending texts and emails if needed.',
]);
H3('Settings and connections');
B([
  '**Settings**: barangay details and logos, officials, Data Privacy Officer, ID validity, control numbers, document header, e-signatures.',
  '**Connections, text messages**: install the SMS Gateway app on the barangay Android phone (with load and signal), enter its details, **Save and check**, then **Send test**. **Retry waiting texts** sends texts held while the phone was off.',
  '**Connections, email**: **Connect Gmail** and follow the steps, then **Send test**. Add more Gmail accounts and assign sitios to raise the daily limit. Replies arrive in the Inbox.',
  '**Resident fields**: add custom fields and organizations.',
  '**Audit log**: every action by user, date and time.',
]);
H3('The database and backups');
B([
  'All records are stored in an online database (PostgreSQL) behind the website. Nothing is kept only on one computer.',
  'Make regular backups: export resident lists to Excel, and use the database backup of the database provider.',
]);
TIP('Wipe data and Reset control number in Settings cannot be undone. Make a backup first.', 'Caution');

/* ============ PART 4 ============ */
AUD('all');
PART('Part 4', 'Guide for residents');
H2('Getting an account');
B([
  '**Register online**: open the website, tap **Register**, fill in your details and wait for the barangay to verify you.',
  '**Or ask the barangay office**: staff can create your account and give you a login slip with a one-time password. You set your own password the first time you sign in.',
]);
H2('Using the Resident Portal');
TABLE(['Tab', 'What you can do'], [
  ['Home', 'See your latest requests and announcements.'],
  ['Request', 'Request a document: choose the type, write the purpose and submit. You get a text or email as it moves along.'],
  ['My ID', 'View and download your barangay ID.'],
  ['Updates', 'All notifications from the barangay.'],
  ['Announcements', 'News and newsletters from the barangay.'],
  ['Concerns', 'Send a concern or suggestion and follow its status.'],
  ['Report incident', 'Report an incident to the barangay.'],
  ['My record', 'See your resident record. At the bottom, upload your profile photo and signature (staff check them before they are used).'],
], [2200, 7160]);
TIP('Without an account you can still track a request or concern on the website with its tracking number (Community › Track).');

/* ============ PART 5 ============ */
PART('Part 5', 'The Mandaug BIMS Android app');
H2('Install');
N([
  'On the phone, open https://mandaug.onrender.com/download-app and tap **Download for Android**.',
  'Open the downloaded file. If Android asks, allow installing from this source.',
  'If Google Play Protect shows a warning, tap **More details › Install anyway**. This is normal for apps not from the Play Store.',
  'Open **Mandaug BIMS** and sign in.',
]);
H2('Using the app');
B([
  'The top bar shows the barangay name, the bell and **☰** (all sections). The bottom tabs open the most used pages.',
  'The menu is a simple list grouped by section; tap a group name to open or close it. Your account and Sign out are at the bottom.',
  'Printing and Save as PDF work through Android\'s print screen. Exports are saved in the Downloads folder.',
  'The app always shows the latest version of the website. Only install a new app version when the app tells you one is available.',
]);

/* ============ PART 6 ============ */
PART('Part 6', 'Common questions and problems');
TABLE(['Problem', 'What to do'], [
  ['The website is slow to open', 'The free server was asleep. Wait up to a minute; it is fast afterwards.'],
  ['I cannot see a section', 'Your account does not have that permission. Ask the administrator.'],
  ['In the app, I cannot find a page', 'Tap **☰** at the top or **Menu** at the bottom.'],
  ['Texts are not sent', 'Check that the SMS Gateway phone is on, has load and signal, and that its app is running (Settings › Connections).'],
  ['Emails are not sent', 'Gmail has a daily limit. Wait until the next day or add another Gmail per sitio.'],
  ['A resident did not receive a notice', 'Check the mobile number and email on their record, and the message in the Inbox.'],
  ['Forgot password', 'Staff: ask the administrator. Residents: ask the barangay office for a new login slip.'],
  ['A printed document has no signature', 'The e-signature was turned off for that print, or no signature is saved yet (Settings › Signatures).'],
], [3400, 5960]);

/* ============ PART 7: DEVELOPER ============ */
PART('Part 7', 'About the Developer');
DEVCARD();
QUOTE('What started as a vision during my service as SK Chairperson in 2018 has become my commitment to building a more organized, efficient, and responsive barangay administration through technology.', 'Mario Jr P. Soriano');
H2('Personal information');
TABLE(['', ''], [
  ['Full name', 'Mario Jr Pampilon Soriano'],
  ['Professional title', 'System Developer and Project Initiator'],
  ['Project', 'Barangay Information Management System (BIMS)'],
  ['Location', 'Barangay Mandaug, Calape, Bohol, Philippines'],
  ['Professional email', 'rrsorianojr@gmail.com'],
], [2800, 6560]);
H2('Professional background');
P('Mario Soriano Jr. is an educator, former public servant, administrative professional, and system developer from Calape, Bohol, Philippines. His journey in public service, education, and technology has shaped his commitment to developing practical digital solutions that address the changing needs of local communities.');
P('He earned his Bachelor of Secondary Education major in Mathematics from Bohol Island State University (BISU), Calape Campus, graduating in 2019 as a Leadership Awardee. His academic background helped develop his analytical thinking, logical reasoning, problem-solving, and ability to approach complex tasks systematically.');
H3('A vision that began in 2018');
P('His vision for the Barangay Information Management System began in 2018, during his time as the Sangguniang Kabataan (SK) Chairperson of Barangay Mandaug. It was during his early experience in public service that he developed the aspiration to build a system that would make barangay administration more organized, efficient, accessible, and responsive to the demands of the time.');
P('Having experienced the realities of local governance firsthand, he recognized the importance of reliable records, organized information, efficient documentation, and systematic administrative processes. He envisioned a digital platform that could help barangay personnel manage information more effectively, reduce unnecessary manual work, and support better delivery of public services.');
P('What started as an idea and a personal aspiration in 2018 became a long-term goal: to develop a comprehensive information management system that would bring practical technology closer to the barangay level.');
P('He served as SK Chairperson of Barangay Mandaug from June 2018 to October 2022. During his term, he gained valuable experience in community leadership, public administration, budgeting, report preparation, program implementation, and coordination with barangay officials and community members. This experience became an important foundation for understanding the actual needs and responsibilities of barangay administration.');
H3('Education and professional experience');
P('After his involvement in public service, he pursued a career in education, working as a secondary school teacher for more than five years. He handled various subjects, including Mathematics, Calculus, Physics, Trends in Social Science, Empowerment Technologies, and Accounting.');
P('His experience as an educator strengthened his ability to organize information, develop structured processes, communicate complex ideas, and integrate technology into everyday activities. He also completed TESDA Bookkeeping training in March 2020, gaining additional knowledge in financial documentation, transaction recording, and accounting processes.');
P('Beyond education and public service, he has gained professional experience in customer service, bookkeeping, virtual assistance, administrative operations, real estate support, lead management, and digital marketing. These experiences exposed him to different business processes, information systems, productivity tools, and digital platforms, further broadening his understanding of how technology can improve organizational efficiency.');
H3('From an idea to a working system');
P('Driven by his long-standing vision, he eventually pursued the development of the Barangay Information Management System (BIMS), turning an idea he had carried since 2018 into an actual digital platform.');
P('Using technologies such as Node.js, Express.js, PostgreSQL, JavaScript, EJS, Bootstrap, and Chart.js, he works on developing a web-based system designed to support various barangay operations and administrative functions.');
P('BIMS aims to provide an organized digital environment for resident and household information management, document processing, incident recording, reporting, and other essential barangay services. It also considers practical operational requirements, including data accessibility, offline capabilities, record preservation, and the varying levels of technical familiarity among barangay personnel.');
P('For him, developing BIMS is not simply about creating software. It is about translating firsthand public service experience into a practical technological solution. The system reflects his belief that barangay administration should continuously evolve alongside technological advancements and the changing demands of the communities it serves.');
H3('Vision and commitment');
P('Mario believes that digital transformation should not be exclusive to large institutions, cities, or highly developed organizations. Barangays should also have opportunities to benefit from technology through systems that are practical, accessible, sustainable, and responsive to their actual needs.');
P('What began as a dream during his service as an SK Chairperson in 2018 has become a personal commitment to contribute to the modernization of local governance. Through BIMS, he hopes to help establish a more organized approach to barangay administration, strengthen information management, improve administrative efficiency, and support the delivery of better public services.');
P('For him, this project represents more than a technological achievement. It is the realization of a vision that began with public service and continues through innovation.');
QUOTE('Progress through technology, service through innovation.');
H2('Education and qualifications');
TABLE(['Qualification', 'Institution and year'], [
  ['Bachelor of Secondary Education, Major in Mathematics (Leadership Awardee)', 'Bohol Island State University, Calape Campus · 2019'],
  ['TESDA Bookkeeping Training', 'March 2020'],
  ['Secondary Education, Class Valedictorian', 'Bohol Province Institute · 2015'],
  ['Elementary Education, 1st Honorable Mention', 'Mandaug Gamay Elementary School'],
], [4800, 4560]);
H2('Public service and professional experience');
TABLE(['Position', 'Organization', 'Period'], [
  ['SK Chairperson', 'Barangay Mandaug', 'June 2018 – October 2022'],
  ['Customer Service Representative', 'TaskUs Bohol', 'May 2022 – September 2022'],
  ['Secondary School Teacher', 'Campao Oriental High School', 'October 2022 – July 2025'],
  ['Freelance / Digital Professional', 'Various companies', 'May 2025 – present'],
], [3500, 3200, 2660]);
H2('Technical skills and technologies');
TABLE(['Area', 'Skills'], [
  ['System development', 'Node.js and Express.js; PostgreSQL; JavaScript; EJS; Bootstrap 5; Chart.js; IndexedDB and offline synchronization.'],
  ['Business and administrative systems', 'QuickBooks Online; Xero; Zoho Books; NetSuite; Microsoft Excel; Google Sheets; CRM and workflow management systems.'],
  ['Other professional skills', 'Administrative management; bookkeeping and financial documentation; records management; report preparation; process organization; digital marketing and communication.'],
], [2800, 6560]);
H2('Message from the System Developer');
P('I believe that technology should make public service more efficient, accessible, and responsive to the needs of the community.');
P('The idea of developing a Barangay Information Management System has been a personal dream of mine since 2018, when I was serving as the SK Chairperson of Barangay Mandaug. During that time, I began envisioning a system that could help make barangay administration more organized and capable of responding to the growing demands of the community and the changing times.');
P('Years later, I took steps to turn that vision into reality through the development of BIMS. What was once an idea has gradually become a working digital platform designed to improve information management, document processing, records maintenance, reporting, and other essential barangay operations.');
P('This project is more than just developing a website or an application. It represents years of carrying a vision inspired by my experience in public service and my belief that even at the barangay level, technology can make a meaningful difference.');
P('I recognize that building a system is a continuous process. It requires listening, learning, adapting, and improving. My commitment is to continue developing BIMS in a way that responds to the actual needs of barangay personnel and the people they serve.');
P('I hope this initiative will contribute to a more organized, efficient, and responsive Barangay Mandaug and encourage the continued adoption of practical digital solutions in local governance.');
QUOTE('From a dream in 2018 to a digital initiative for better public service.', 'Mario Jr P. Soriano, System Developer');
H2('Acknowledgment and credits');
P('I would like to express my sincere gratitude to the entire Barangay Mandaug administration for its dedication and continued commitment to serving the community.');
P('My appreciation goes to the Punong Barangay, members of the Sangguniang Barangay, and all barangay personnel whose efforts contribute to the delivery of essential public services.');
P('I also recognize the importance of cooperation, support, and shared commitment in pursuing initiatives that promote better governance and community development. The realization and continuous development of this project reflect a vision that began during my years in public service. I hope that BIMS will become a meaningful contribution to the administration and to the people it serves.');
P('Above all, this project is dedicated to the people of Barangay Mandaug, whose welfare, convenience, and continued progress remain at the heart of this initiative. May this system serve not only as a tool for managing information but also as a step toward a more organized and responsive community.');
H2('Contact information');
TABLE(['', ''], [
  ['Professional email', 'rrsorianojr@gmail.com'],
  ['Official BIMS website', 'https://mandaug.onrender.com'],
  ['Public contact preference', 'Official website and professional email. Personal phone number and private contact details are not displayed.'],
], [2800, 6560]);

module.exports = { blocks };
