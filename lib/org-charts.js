const db = require('../db');
const content = require('./content');

const LAYOUTS = {
  horizontal: 'Horizontal Row (Wide fan-out)',
  paired: 'Paired / Split Group (2 columns)',
  vertical: 'Vertical Stack (Top-down chain)',
};

async function listCharts() {
  return db.q(`
    SELECT c.*,
      (SELECT count(*)::int FROM org_chart_nodes n WHERE n.chart_id = c.id) AS node_count
    FROM org_charts c
    ORDER BY c.is_default DESC, c.sort ASC, c.id ASC
  `);
}

async function getDefaultChartId() {
  const row = await db.one('SELECT id FROM org_charts WHERE is_default = true ORDER BY id ASC LIMIT 1');
  return row ? row.id : null;
}

async function getChart(id) {
  const chart = await db.one('SELECT * FROM org_charts WHERE id = $1', [id]);
  if (!chart) return null;

  const nodes = await db.q(
    'SELECT * FROM org_chart_nodes WHERE chart_id = $1 ORDER BY sort ASC, id ASC',
    [chart.id]
  );
  const officials = await content.list('official');
  const officialMap = new Map(officials.map((o) => [String(o.id), o]));

  const resolved = nodes.map((n) => {
    const off = n.official_id ? officialMap.get(String(n.official_id)) : null;
    const isOfficial = n.node_type === 'official' && off;
    return {
      id: n.id,
      chart_id: n.chart_id,
      parent_id: n.parent_id,
      node_type: n.node_type,
      official_id: n.official_id,
      name: (n.custom_name || (off && off.name) || 'Vacant / Unassigned').trim(),
      title: (n.custom_title || (off && (off.position || off.title || off.role || off.group)) || '').trim(),
      photo: off && off.photo ? off.photo : '',
      badge: (n.org_badge || (!isOfficial && n.node_type === 'ngo' ? 'NGO' : '')).trim(),
      child_layout: LAYOUTS[n.child_layout] ? n.child_layout : 'horizontal',
      sort: n.sort || 0,
      children: [],
    };
  });

  const byId = new Map(resolved.map((n) => [n.id, n]));
  const roots = [];

  for (const node of resolved) {
    if (node.parent_id && byId.has(node.parent_id) && node.parent_id !== node.id) {
      byId.get(node.parent_id).children.push(node);
    } else {
      roots.push(node);
    }
  }

  return {
    id: chart.id,
    title: chart.title,
    subtitle: chart.subtitle || '',
    is_default: chart.is_default,
    isTree: true,
    tree: roots,
    flatNodes: resolved,
    levels: [],
  };
}

// Auto-populates a chart from existing Barangay Officials in the database
async function seedFromOfficials(chartId) {
  const officials = await content.list('official');
  if (!officials.length) return 0;

  await db.q('DELETE FROM org_chart_nodes WHERE chart_id = $1', [chartId]);

  const captain = officials.find((o) => o.group === 'Punong Barangay') || officials[0];
  const rootNode = await db.ins('org_chart_nodes', {
    chart_id: chartId,
    parent_id: null,
    node_type: 'official',
    official_id: captain.id,
    child_layout: 'horizontal',
    sort: 1,
  });

  const kagawads = officials.filter(
    (o) => o.id !== captain.id && /kagawad|sanggunian/i.test(String(o.group || o.position || ''))
  );
  const support = officials.filter(
    (o) => o.id !== captain.id && !kagawads.some((k) => k.id === o.id)
  );

  let sort = 1;
  for (const k of kagawads) {
    await db.ins('org_chart_nodes', {
      chart_id: chartId,
      parent_id: rootNode.id,
      node_type: 'official',
      official_id: k.id,
      child_layout: 'horizontal',
      sort: sort++,
    });
  }

  for (const s of support) {
    await db.ins('org_chart_nodes', {
      chart_id: chartId,
      parent_id: rootNode.id,
      node_type: 'official',
      official_id: s.id,
      child_layout: 'horizontal',
      sort: sort++,
    });
  }

  return officials.length;
}

module.exports = { LAYOUTS, listCharts, getDefaultChartId, getChart, seedFromOfficials };