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

const CONSUMABLE_CATEGORIES = new Set([
  'Office Supplies',
  'Medical & Health Supplies',
  'Construction & Maintenance Materials',
]);

const CONDITIONS = ['Serviceable', 'Fair / Needs Maintenance', 'For Repair', 'Unserviceable / Condemned'];

// Comprehensive barangay supply & equipment presets
const PRESETS = {
  'Office Supplies': [
    { name: 'A4 Bond Paper (80gsm)', unit: 'reams', reorder: 5, consumable: true },
    { name: 'Legal / Long Bond Paper (80gsm)', unit: 'reams', reorder: 5, consumable: true },
    { name: 'Short / Letter Bond Paper (80gsm)', unit: 'reams', reorder: 3, consumable: true },
    { name: 'Ballpen (Black / Blue)', unit: 'boxes', reorder: 2, consumable: true },
    { name: 'Permanent Marker (Black / Blue)', unit: 'boxes', reorder: 1, consumable: true },
    { name: 'Whiteboard Marker', unit: 'boxes', reorder: 1, consumable: true },
    { name: 'Printer Ink Bottle (Black)', unit: 'bottles', reorder: 3, consumable: true },
    { name: 'Printer Ink Bottle (Cyan / Magenta / Yellow)', unit: 'sets', reorder: 2, consumable: true },
    { name: 'Folder (Long / Legal, White or Kraft)', unit: 'packs', reorder: 2, consumable: true },
    { name: 'Brown Envelope (Long / Legal)', unit: 'packs', reorder: 2, consumable: true },
    { name: 'Record Book / Logbook (300–500 pages)', unit: 'pcs', reorder: 3, consumable: true },
    { name: 'Staple Wire (Standard No. 35)', unit: 'boxes', reorder: 3, consumable: true },
    { name: 'Paper Clips / Binder Clips', unit: 'boxes', reorder: 2, consumable: true },
    { name: 'Correction Tape', unit: 'pcs', reorder: 5, consumable: true },
    { name: 'Scotch / Packaging Tape', unit: 'rolls', reorder: 4, consumable: true },
    { name: 'Stamp Pad & Stamp Pad Ink', unit: 'sets', reorder: 2, consumable: true },
    { name: 'Certificate / Specialty Parchment Paper', unit: 'packs', reorder: 3, consumable: true },
    { name: 'PVC ID Cards & Laminating Film (for Barangay ID)', unit: 'boxes', reorder: 1, consumable: true },
  ],
  'Gadgets & IT Equipment': [
    { name: 'Desktop Computer Set', unit: 'sets', reorder: 1, consumable: false },
    { name: 'Laptop Computer', unit: 'units', reorder: 1, consumable: false },
    { name: 'All-in-One Ink Tank Printer', unit: 'units', reorder: 1, consumable: false },
    { name: 'Flatbed / Document Scanner', unit: 'units', reorder: 1, consumable: false },
    { name: 'UPS (Uninterruptible Power Supply)', unit: 'units', reorder: 1, consumable: false },
    { name: 'Wi-Fi Router / Mesh Access Point', unit: 'units', reorder: 1, consumable: false },
    { name: 'CCTV Camera / DVR Kit', unit: 'sets', reorder: 1, consumable: false },
    { name: 'Android Tablet / Smartphone (Field / SMS Gateway)', unit: 'units', reorder: 1, consumable: false },
    { name: 'Portable PA / Sound System & Wireless Mic', unit: 'sets', reorder: 1, consumable: false },
    { name: 'Megaphone / Bullhorn', unit: 'units', reorder: 1, consumable: false },
    { name: 'LCD / Smart Projector & Screen', unit: 'sets', reorder: 1, consumable: false },
    { name: 'Biometric / Barcode / QR Scanner', unit: 'units', reorder: 1, consumable: false },
    { name: 'External Hard Drive / USB Flash Drive', unit: 'pcs', reorder: 2, consumable: false },
  ],
  'Appliances': [
    { name: 'Stand Fan / Wall Fan', unit: 'units', reorder: 1, consumable: false },
    { name: 'Air Conditioning Unit (Split / Window)', unit: 'units', reorder: 1, consumable: false },
    { name: 'Hot & Cold Water Dispenser', unit: 'units', reorder: 1, consumable: false },
    { name: 'Smart TV / Display Monitor', unit: 'units', reorder: 1, consumable: false },
    { name: 'Refrigerator / Vaccine Cooler', unit: 'units', reorder: 1, consumable: false },
    { name: 'Emergency Rechargeable Light', unit: 'units', reorder: 2, consumable: false },
  ],
  'Furniture & Fixtures': [
    { name: 'Monobloc Chair', unit: 'pcs', reorder: 10, consumable: false },
    { name: 'Folding / Banquet Table', unit: 'pcs', reorder: 2, consumable: false },
    { name: 'Office Executive / Clerical Desk', unit: 'units', reorder: 1, consumable: false },
    { name: 'Swivel Office Chair', unit: 'units', reorder: 1, consumable: false },
    { name: 'Steel Filing Cabinet (4-Drawer)', unit: 'units', reorder: 1, consumable: false },
    { name: 'Wooden / Steel Bookshelf & Storage Rack', unit: 'units', reorder: 1, consumable: false },
    { name: 'Whiteboard / Bulletin Board', unit: 'units', reorder: 1, consumable: false },
    { name: 'Podium / Lectern', unit: 'units', reorder: 1, consumable: false },
    { name: 'Collapsible Tent / Canopy (10x10 / 10x20)', unit: 'sets', reorder: 1, consumable: false },
  ],
  'Tools & Hardware': [
    { name: 'Grass Cutter / Brush Cutter', unit: 'units', reorder: 1, consumable: false },
    { name: 'Chainsaw', unit: 'units', reorder: 1, consumable: false },
    { name: 'Extension Cord (Heavy Duty)', unit: 'pcs', reorder: 2, consumable: false },
    { name: 'Aluminum Step Ladder', unit: 'units', reorder: 1, consumable: false },
    { name: 'Wheelbarrow', unit: 'units', reorder: 1, consumable: false },
    { name: 'Shovel / Spade / Rake', unit: 'pcs', reorder: 2, consumable: false },
    { name: 'Bolo / Pruning Shear', unit: 'pcs', reorder: 2, consumable: false },
    { name: 'Basic Carpenter & Mechanic Toolset', unit: 'sets', reorder: 1, consumable: false },
    { name: 'Pressure Washer', unit: 'units', reorder: 1, consumable: false },
  ],
  'Medical & Health Supplies': [
    { name: 'Digital Blood Pressure (BP) Apparatus', unit: 'units', reorder: 1, consumable: false },
    { name: 'Digital Thermometer / Thermal Scanner', unit: 'units', reorder: 2, consumable: false },
    { name: 'Pulse Oximeter', unit: 'units', reorder: 2, consumable: false },
    { name: 'Glucometer & Test Strips', unit: 'sets', reorder: 1, consumable: true },
    { name: 'Weighing Scale & Height Board (Infant / Adult)', unit: 'sets', reorder: 1, consumable: false },
    { name: 'Nebulizer Machine', unit: 'units', reorder: 1, consumable: false },
    { name: 'First Aid Kit (Complete)', unit: 'kits', reorder: 2, consumable: true },
    { name: 'Alcohol (70% Isopropyl / Ethyl)', unit: 'gallons', reorder: 2, consumable: true },
    { name: 'Surgical Face Masks', unit: 'boxes', reorder: 5, consumable: true },
    { name: 'Disposable Examination Gloves', unit: 'boxes', reorder: 3, consumable: true },
    { name: 'Sterile Gauze Pads, Bandages & Medical Tape', unit: 'packs', reorder: 5, consumable: true },
    { name: 'Povidone-Iodine (Betadine) & Hydrogen Peroxide', unit: 'bottles', reorder: 3, consumable: true },
    { name: 'Paracetamol / Basic OTC Medicines', unit: 'boxes', reorder: 3, consumable: true },
    { name: 'Wheelchair', unit: 'units', reorder: 1, consumable: false },
    { name: 'Spine Board / Folding Stretcher', unit: 'units', reorder: 1, consumable: false },
  ],
  'Disaster / DRRM Equipment': [
    { name: 'Two-Way Handheld Radio (VHF/UHF)', unit: 'units', reorder: 2, consumable: false },
    { name: 'Portable Power Generator Set', unit: 'units', reorder: 1, consumable: false },
    { name: 'Heavy-Duty Rechargeable Searchlight / Flashlight', unit: 'units', reorder: 3, consumable: false },
    { name: 'Reflectorized Traffic / Tanod Vest', unit: 'pcs', reorder: 5, consumable: false },
    { name: 'Safety Hard Hat / Rescue Helmet', unit: 'pcs', reorder: 4, consumable: false },
    { name: 'Raincoat & Rubber Boots Set', unit: 'sets', reorder: 4, consumable: false },
    { name: 'Life Vest / Personal Flotation Device', unit: 'pcs', reorder: 4, consumable: false },
    { name: 'Rescue Rope (Kernmantle / Polypropylene)', unit: 'rolls', reorder: 1, consumable: false },
    { name: 'Fire Extinguisher (ABC Dry Chemical)', unit: 'units', reorder: 2, consumable: false },
    { name: 'Traffic Cone / Early Warning Barricade', unit: 'pcs', reorder: 4, consumable: false },
    { name: 'Emergency Whistle & Baton (Nightstick)', unit: 'pcs', reorder: 5, consumable: false },
    { name: 'Solar Power Station / Portable Solar Lamp', unit: 'units', reorder: 2, consumable: false },
  ],
  'Construction & Maintenance Materials': [
    { name: 'Portland Cement', unit: 'bags', reorder: 5, consumable: true },
    { name: 'Paint (Latex / Enamel)', unit: 'gallons', reorder: 2, consumable: true },
    { name: 'LED Bulb / Floodlight', unit: 'pcs', reorder: 5, consumable: true },
    { name: 'PVC Pipe & Fittings', unit: 'pcs', reorder: 5, consumable: true },
    { name: 'Nails / Screws / Tie Wire', unit: 'kilos', reorder: 3, consumable: true },
    { name: 'Garbage Bags (XL / XXL Black)', unit: 'packs', reorder: 5, consumable: true },
    { name: 'Broom (Walis Tingting / Tambo) & Dustpan', unit: 'sets', reorder: 3, consumable: true },
    { name: 'Disinfectant / Chlorine Granules', unit: 'gallons', reorder: 2, consumable: true },
  ],
};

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

function normalizeCondition(raw) {
  const val = String(raw || '').trim();
  if (CONDITIONS.includes(val)) return val;
  return 'N/A';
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
    presets: PRESETS,
    consumableCategories: [...CONSUMABLE_CATEGORIES],
    category,
    lowOnly,
    search,
  });
});

router.post('/inventory', requireInventoryEdit, async (req, res) => {
  const b = req.body;
  const presetChoice = u.clean(b.preset_item);
  const customName = u.clean(b.item_name);
  const itemName = presetChoice && presetChoice !== '__other__' ? presetChoice : customName;
  if (!itemName) {
    u.flash(req, 'danger', 'Please choose an item or enter a custom item name.');
    return res.redirect('/inventory');
  }
  const cat = CATEGORIES.includes(b.category) ? b.category : 'Office Supplies';
  const qty = Math.max(0, u.toInt(b.quantity) || 0);
  const reorder = Math.max(0, u.toInt(b.reorder_level) || 0);
  const item = await db.ins('inventory_items', {
    item_code: u.clean(b.item_code),
    item_name: itemName,
    category: cat,
    quantity: qty,
    unit: u.clean(b.unit) || 'pcs',
    reorder_level: reorder,
    condition: normalizeCondition(b.condition),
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
  const cat = CATEGORIES.includes(b.category) ? b.category : 'Office Supplies';
  await db.upd('inventory_items', id, {
    item_code: u.clean(b.item_code),
    item_name: itemName,
    category: cat,
    unit: u.clean(b.unit) || 'pcs',
    reorder_level: Math.max(0, u.toInt(b.reorder_level) || 0),
    condition: normalizeCondition(b.condition),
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