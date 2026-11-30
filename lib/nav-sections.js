module.exports = function buildNavSections({ user, canViewModule, canMessage, canAccessSensitiveModule, inboxUnread }) {
  const NAV_MOD = { '/residents': 'residents', '/documents': 'documents', '/permits': 'permits', '/forms-library': 'documents', '/requests': 'requests', '/print-report/periodic': 'printing', '/incidents': 'incidents', '/concerns': 'concerns', '/health': 'health', '/inventory': 'inventory', '/events': 'events', '/events/scan': 'events', '/website': 'cms', '/committees': 'cms' };
  const sections = [
    ['Core Records', [['/dashboard', 'fa-gauge', 'Dashboard'], ['/sitios', 'fa-map-pin', 'Sitios'], ['/residents', 'fa-users', 'Residents & Households']]],
    ['Frontline Services', [['/documents', 'fa-file-lines', 'Issued documents'], ['/permits', 'fa-stamp', 'Permits'], ['/forms-library', 'fa-folder-tree', 'Forms & Templates'], ['/requests', 'fa-inbox', 'Online requests']]],
    ['Peace, Health & DRRM', [
      ['/incidents', 'fa-scale-balanced', 'Katarungang Pambarangay'], ['/concerns', 'fa-comments', 'Community concerns'],
      ['/bdrrmc', 'fa-kit-medical', 'BDRRMC & Evacuation'], ['/bdrrmc/evacuation', 'fa-house-flood-water', 'Evacuation QR Check-In'],
      ...(canAccessSensitiveModule('health') ? [['/health', 'fa-heart-pulse', 'Health & disease cases']] : []),
    ]],
    ['Programs & Logistics', [
      ['/events', 'fa-calendar-check', 'Events & Attendance'], ['/events/scan', 'fa-qrcode', 'Scan attendance'],
      ['/inventory', 'fa-boxes-stacked', 'Supplies & equipment'], ['/offline-app', 'fa-mobile-screen-button', 'Offline Field App'],
    ]],
    ['Reports & Public Portal', [
      ['/print-report/periodic', 'fa-chart-column', 'Periodic Reports'], ['/website', 'fa-globe', 'Website content'],
      ['/committees', 'fa-people-group', 'Committees'], ...(canMessage() ? [['/messages/scheduled', 'fa-clock', 'Scheduled messages']] : []),
    ]],
  ];
  sections.forEach((sec) => { sec[1] = sec[1].filter(([href]) => !NAV_MOD[href] || canViewModule(NAV_MOD[href])); });
  if (user.role === 'admin') sections.push(['Administration', [['/users', 'fa-user-gear', 'Users'], ['/resident-fields', 'fa-list-check', 'Resident fields'], ['/inbox', 'fa-comments', 'Inbox', inboxUnread], ['/newsletter', 'fa-envelope-open-text', 'Newsletter'], ['/settings', 'fa-gear', 'Settings'], ['/audit', 'fa-clock-rotate-left', 'Audit log']]]);
  sections.push(['Support', [['/help', 'fa-circle-question', 'Help & user guide']]]);
  return sections;
};
