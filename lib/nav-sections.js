module.exports = function buildNavSections({ user, canViewModule, canMessage, canAccessSensitiveModule, inboxUnread }) {
  const isAdmin = user && user.role === 'admin';
  const NAV_MOD = {
    '/residents': 'residents', '/documents': ['documents', 'permits'], '/forms-library': 'documents',
    '/requests': 'requests', '/print-report/periodic': 'printing', '/incidents': 'incidents',
    '/concerns': 'concerns', '/health': 'health', '/inventory': 'inventory',
    '/events': 'events', '/events/scan': 'events', '/website': 'cms', '/committees': 'cms'
  };
  const sections = [
    ['Overview', [['/dashboard', 'fa-gauge-high', 'Dashboard'], ['/demographics', 'fa-chart-pie', 'Demographics'], ['/print-report/periodic', 'fa-chart-column', 'Reports']]],
    ['Residents and Records', [['/residents', 'fa-users', 'Residents'], ['/sitios', 'fa-map-pin', 'Sitios'], ['/documents', 'fa-file-lines', 'Documents'], ['/forms-library', 'fa-folder-tree', 'Forms and Templates'], ['/requests', 'fa-inbox', 'Requests and Applications']]],
    ['Community Services', [['/incidents', 'fa-scale-balanced', 'Blotter and Katarungang Pambarangay'], ['/concerns', 'fa-comments', 'Community Concerns'], ...(canAccessSensitiveModule('health') ? [['/health', 'fa-heart-pulse', 'Health Services']] : [])]],
    ['BDRRM', [['/bdrrmc','fa-kit-medical','Priority rescue roster'],
      ['/bdrrmc/disasters','fa-list','Disaster operations & history'],
      ['/bdrrmc/evacuation','fa-house-flood-water','Evacuation check-in']]],
    ['Barangay Governance', [['/committees', 'fa-people-group', 'Committees'], ['/events', 'fa-calendar-check', 'Events and Programs'], ['/inventory', 'fa-boxes-stacked', 'Inventory']]],
    ['Communications', [['/website', 'fa-globe', 'Website Management'], ...(canMessage() ? [['/messages/scheduled', 'fa-paper-plane', 'Messages']] : []), ...(isAdmin ? [['/inbox', 'fa-envelope-open-text', 'Inbox', inboxUnread]] : [])]],
    ...(isAdmin ? [['System Administration', [['/users', 'fa-user-gear', 'User Management'], ['/resident-fields', 'fa-list-check', 'Custom Fields'], ['/settings', 'fa-gear', 'System Settings'], ['/audit', 'fa-clock-rotate-left', 'Audit Logs']]]] : []),
    ['Utilities and Support', [['/events/scan', 'fa-qrcode', 'QR Scanner'], ['/offline-app', 'fa-mobile-screen-button', 'Offline App'], ['/help', 'fa-circle-question', 'Help Center']]],
  ];
  return sections.map(([l, it]) => [l, it.filter(([h]) => !NAV_MOD[h] || [].concat(NAV_MOD[h]).some(canViewModule))]);
};
