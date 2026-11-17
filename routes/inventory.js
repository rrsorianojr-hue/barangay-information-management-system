// Barangay Inventory: Supplies, Gadgets, Appliances, Tools, Furniture & DRRM Equipment
const router = require('express').Router();
const db = require('../db');
const u = require('../lib/util');

const CATEGORIES = [
  'Office Supplies',
  'Gadgets & IT Equipment',
  'Appliances',
  'Furniture & Fixtures',
  'Tools & Hardware',
  'Medical & Health Supplies',
  'Disaster / DRRM Equipment',
  'Construction & Maintenance Materials',
  'Other Property / Supplies',
];

const CONDITIONS = ['Serviceable', 'Fair / Needs Maintenance', 'For Repair', 'Unserviceable / Condemned'];

let inventoryTablesReady = false;
async function ensureInventoryTables() {
  if (inventoryTablesReady) return;
  await db.q(`
    CREATE TABLE IF NOT EXISTS inventory_items (
      id SERIAL PRIMARY KEY,
      item_code TEXT,
      item_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Office Supplies',
      quantity INTEGER NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'pcs',
      reorder_level INTEGER NOT NULL DEFAULT 0,
      condition TEXT NOT NULL DEFAULT 'Serviceable',
      serial_no TEXT,
      location TEXT DEFAULT 'Barangay Hall',
      assigned_to TEXT,
      remarks TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.q(`
    CREATE TABLE IF NOT EXISTS inventory_logs (
      id SERIAL PRIMARY KEY,
      item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      qty_change INTEGER NOT NULL,
      recipient_or_source TEXT,
      note TEXT,
      username TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  inventoryTablesReady = true;
}

router.use(async (req, res, next) => {
  await ensureInventoryTables();
  next();
});

function requireInventoryEdit(req, res, next) {
  if (u.canEditModule(req.user, 'inventory')) return next();
  u.flash(req, 'danger', u.MODULE_DENIED);
  return res.redirect('/inventory');
}

router.get('/inventory', async (req, res) => {
  const category = CATEGORIES.includes(req.query.category) ? req.query.category : '';
  const lowOnly = req.query.low === '1';
  const search = String(req.query.q || '').trim();

  const [items, logs, stats] = await Promise.all([
    db.q(
      `SELECT * FROM inventory_items
       WHERE ($1 = '' OR category = $1)
         AND ($2 = false OR quantity <= reorder_level)
         AND ($3 = '' OR item_name ILIKE '%'||$3||'%' OR coalesce(item_code,'') ILIKE '%'||$3||'%'
              OR coalesce(serial_no,'') ILIKE '%'||$3||'%' OR coalesce(assigned_to,'') ILIKE '%'||$3||'%')
       ORDER BY (quantity <= reorder_level) DESC, category, item_name`,
      [category, lowOnly, search]
    ),
    db.q(
      `SELECT l.*, i.item_name, i.unit
       FROM inventory_logs l JOIN inventory_items i ON i.id = l.item_id
       ORDER BY l.id DESC LIMIT 50`
    ),
    db.one(`SELECT count(*)::int AS total_items,
                   coalesce(sum(quantity), 0)::int AS total_units,
                   count(*) FILTER (WHERE quantity <= reorder_level)::int AS low_stock
            FROM inventory_items`),
  ]);

  res.render('inventory/list', {
    title: 'Barangay Supplies, Gadgets & Equipment',
    items,
    logs,
    stats,
    categories: CATEGORIES,
    conditions: CONDITIONS,
    category,
    lowOnly,
    search,
  });
});

router.post('/inventory', requireInventoryEdit, async (req, res) => {
  const b = req.body;
  const itemName = u.clean(b.item_name);
  if (!itemName) {
    u.flash(req, 'danger', 'Please enter the item name.');
    return res.redirect('/inventory');
  }
  const qty = Math.max(0, u.toInt(b.quantity) || 0);
  const reorder = Math.max(0, u.toInt(b.reorder_level) || 0);
  const item = await db.ins('inventory_items', {
    item_code: u.clean(b.item_code),
    item_name: itemName,
    category: CATEGORIES.includes(b.category) ? b.category : 'Office Supplies',
    quantity: qty,
    unit: u.clean(b.unit) || 'pcs',
    reorder_level: reorder,
    condition: CONDITIONS.includes(b.condition) ? b.condition : 'Serviceable',
    serial_no: u.clean(b.serial_no),
    location: u.clean(b.location) || 'Barangay Hall',
    assigned_to: u.clean(b.assigned_to),
    remarks: u.clean(b.remarks),
  });
  if (qty > 0) {
    await db.ins('inventory_logs', {
      item_id: item.id,
      action: 'stock-in',
      qty_change: qty,
      recipient_or_source: 'Initial Inventory Entry',
      note: u.clean(b.remarks),
      username: req.user.username,
    });
  }
  await u.audit(req, 'added', 'inventory item', item.id, `${itemName} (${qty} ${item.unit})`);
  u.flash(req, 'success', `Added "${itemName}" to inventory.`);
  res.redirect('/inventory');
});

router.post('/inventory/:id/adjust', requireInventoryEdit, async (req, res) => {
  const id = u.toInt(req.params.id);
  const item = await db.one('SELECT * FROM inventory_items WHERE id=$1', [id]);
  if (!item) {
    u.flash(req, 'danger', 'Item not found.');
    return res.redirect('/inventory');
  }
  const action = req.body.action === 'stock-out' ? 'stock-out' : 'stock-in';
  const qty = Math.max(1, u.toInt(req.body.qty) || 0);
  if (action === 'stock-out' && qty > item.quantity) {
    u.flash(req, 'danger', `Cannot release ${qty} ${item.unit} — only ${item.quantity} ${item.unit} available.`);
    return res.redirect('/inventory');
  }
  const nextQty = action === 'stock-in' ? item.quantity + qty : item.quantity - qty;
  await db.upd('inventory_items', id, { quantity: nextQty, updated_at: new Date() });
  await db.ins('inventory_logs', {
    item_id: id,
    action,
    qty_change: action === 'stock-in' ? qty : -qty,
    recipient_or_source: u.clean(req.body.recipient_or_source),
    note: u.clean(req.body.note),
    username: req.user.username,
  });
  await u.audit(req, action, 'inventory item', id, `${item.item_name}: ${action === 'stock-in' ? '+' : '-'}${qty} ${item.unit}`);
  u.flash(req, 'success', `Updated stock for ${item.item_name} (New balance: ${nextQty} ${item.unit}).`);
  res.redirect('/inventory');
});

router.post('/inventory/:id/edit', requireInventoryEdit, async (req, res) => {
  const id = u.toInt(req.params.id);
  const b = req.body;
  const itemName = u.clean(b.item_name);
  if (!itemName) return res.redirect('/inventory');
  await db.upd('inventory_items', id, {
    item_code: u.clean(b.item_code),
    item_name: itemName,
    category: CATEGORIES.includes(b.category) ? b.category : 'Office Supplies',
    unit: u.clean(b.unit) || 'pcs',
    reorder_level: Math.max(0, u.toInt(b.reorder_level) || 0),
    condition: CONDITIONS.includes(b.condition) ? b.condition : 'Serviceable',
    serial_no: u.clean(b.serial_no),
    location: u.clean(b.location),
    assigned_to: u.clean(b.assigned_to),
    remarks: u.clean(b.remarks),
    updated_at: new Date(),
  });
  await u.audit(req, 'updated', 'inventory item', id, itemName);
  u.flash(req, 'success', 'Inventory item updated.');
  res.redirect('/inventory');
});

router.post('/inventory/:id/delete', u.requireAdmin, async (req, res) => {
  const id = u.toInt(req.params.id);
  await db.q('DELETE FROM inventory_items WHERE id=$1', [id]);
  await u.audit(req, 'deleted', 'inventory item', id, 'Deleted inventory item');
  u.flash(req, 'success', 'Inventory item deleted.');
  res.redirect('/inventory');
});

module.exports = router;