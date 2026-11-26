const db = require('../db');
const gov = require('./governance-alerts');
module.exports = async function getExecDashboard(inboxUnread) {
  await gov.ensureSchema();
  const [kpDeadlines, seniorCandidates, sitSex, monRev, incCat, unret, pend] = await Promise.all([
    gov.getKpDeadlines(8), gov.getSeniorCandidates(8),
    db.q("SELECT COALESCE(s.name,r.purok,'Unassigned') AS sitio, COUNT(*) FILTER (WHERE lower(COALESCE(r.sex,'')) LIKE 'm%')::int AS male, COUNT(*) FILTER (WHERE lower(COALESCE(r.sex,'')) LIKE 'f%')::int AS female FROM residents r LEFT JOIN sitios s ON s.id=r.sitio_id WHERE r.status='active' GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 12"),
    db.q("SELECT to_char(m,'Mon YY') AS label, COALESCE((SELECT SUM(amount) FROM documents WHERE date_trunc('month',issued_at)=m AND COALESCE(status,'active')<>'revoked'),0)::numeric AS docs, COALESCE((SELECT SUM(fee) FROM permits WHERE date_trunc('month',applied_at)=m AND status='approved'),0)::numeric AS permits FROM generate_series(date_trunc('month',CURRENT_DATE)-INTERVAL '5 months',date_trunc('month',CURRENT_DATE),INTERVAL '1 month') m ORDER BY m ASC"),
    db.q("SELECT COALESCE(NULLIF(trim(type),''),'Unspecified') AS type, COUNT(*)::int AS count FROM incidents GROUP BY 1 ORDER BY 2 DESC LIMIT 8"),
    db.q("SELECT COUNT(*)::int AS n FROM inventory_items WHERE lower(COALESCE(condition,'')) IN ('borrowed','for repair')").then(r => (r[0] && r[0].n) || 0).catch(() => 0),
    db.one("SELECT COUNT(*)::int AS n FROM residents WHERE status='pending'").then(r => (r && r.n) || 0),
  ]);
  return {
    kpDeadlines, seniorCandidates,
    actionQueue: { pendingVerifications: pend, unreadInbox: inboxUnread || 0, unreturnedItems: unret, urgentKp: kpDeadlines.filter((k) => k.days_left <= 3).length, seniorCandidates: seniorCandidates.length },
    execCharts: { sitioSex: sitSex, monthlyRev: monRev.map((r) => ({ label: r.label, docs: Number(r.docs || 0), permits: Number(r.permits || 0) })), incidentCats: incCat },
  };
};
