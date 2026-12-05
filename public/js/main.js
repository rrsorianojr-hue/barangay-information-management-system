// Ask before submitting forms marked with data-confirm.
document.addEventListener('submit', function (e) {
  var msg = e.target.getAttribute('data-confirm');
  if (msg && !window.confirm(msg)) e.preventDefault();
});

// Type-to-filter for long dropdown lists: <input data-filter="#selectId">
document.querySelectorAll('input[data-filter]').forEach(function (input) {
  var select = document.querySelector(input.getAttribute('data-filter'));
  if (!select) return;
  var all = Array.prototype.slice.call(select.options);
  input.addEventListener('input', function () {
    var term = input.value.trim().toLowerCase();
    var current = select.value;
    select.innerHTML = '';
    all.forEach(function (o) {
      if (!o.value || !term || o.text.toLowerCase().indexOf(term) !== -1) select.appendChild(o);
    });
    select.value = current;
    if (select.selectedIndex < 0) select.selectedIndex = 0;
  });
});

// Rich text editors: <div class="rich-wrap"> with a toolbar, an editable area and a hidden textarea.
(function () {
  var last = null;
  document.querySelectorAll('.rich-wrap').forEach(function (wrap) {
    var editor = wrap.querySelector('.editor');
    var field = wrap.querySelector('textarea');
    editor.innerHTML = field.value;
    editor.addEventListener('focus', function () { last = editor; });
    wrap.querySelectorAll('[data-cmd]').forEach(function (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function () {
        editor.focus();
        var cmd = btn.getAttribute('data-cmd');
        if (cmd === 'createLink') {
          var url = window.prompt('Link address (https://...)');
          if (url && /^https?:\/\//i.test(url)) document.execCommand('createLink', false, url);
          return;
        }
        document.execCommand(cmd, false, btn.getAttribute('data-arg'));
      });
    });
    var form = editor.closest('form');
    if (form) form.addEventListener('submit', function () { field.value = editor.innerHTML; });
    if (!last) last = editor;
  });
  // Placeholder buttons in the template editor insert {{field}} into the last used editor.
  document.querySelectorAll('[data-insert]').forEach(function (btn) {
    btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
    btn.addEventListener('click', function () {
      if (!last) return;
      last.focus();
      document.execCommand('insertText', false, '{{' + btn.getAttribute('data-insert') + '}}');
    });
  });
  var category = document.getElementById('category');
  if (category && document.querySelector('[data-group]')) {
    var showGroups = function () {
      document.querySelectorAll('[data-group]').forEach(function (g) {
        var name = g.getAttribute('data-group');
        g.style.display = name === 'common' || name === category.value ? '' : 'none';
      });
    };
    category.addEventListener('change', showGroups);
    showGroups();
  }
})();

// Shrinks large photos in the browser before upload (max 1600 px, JPEG), so uploads are fast and small.
document.querySelectorAll('input[type=file][data-compress]').forEach(function (input) {
  input.addEventListener('change', function () {
    if (!window.DataTransfer || !window.createImageBitmap) return;
    var form = input.form;
    var buttons = form ? form.querySelectorAll('button') : [];
    buttons.forEach(function (b) { b.disabled = true; });
    var out = new DataTransfer();
    var jobs = Array.prototype.map.call(input.files, function (file) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return Promise.resolve(file);
      return createImageBitmap(file).then(function (img) {
        var scale = Math.min(1, 1600 / Math.max(img.width, img.height));
        var canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return new Promise(function (resolve) {
          canvas.toBlob(function (blob) {
            resolve(blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file);
          }, 'image/jpeg', 0.82);
        });
      }).catch(function () { return file; });
    });
    Promise.all(jobs).then(function (files) {
      files.forEach(function (f) { out.items.add(f); });
      input.files = out.files;
    }).finally(function () {
      buttons.forEach(function (b) { b.disabled = false; });
    });
  });
});

// Logo upload on the settings page: the image is stored as text in the database.
document.querySelectorAll('input[type=file][data-logo]').forEach(function (input) {
  input.addEventListener('change', function () {
    var file = input.files[0];
    if (!file) return;
    if (file.size > 400 * 1024) {
      alert('Please choose an image smaller than 400 KB.');
      input.value = '';
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      document.getElementById(input.getAttribute('data-logo')).value = reader.result;
      var img = document.getElementById(input.getAttribute('data-logo') + '_preview');
      if (img) { img.src = reader.result; img.style.display = ''; }
    };
    reader.readAsDataURL(file);
  });
});

// Resident form: show only the fields for the chosen household role.
(function () {
  var radios = document.querySelectorAll('input[name=hh_role]');
  if (!radios.length) return;
  var update = function () {
    var checked = document.querySelector('input[name=hh_role]:checked');
    var role = checked ? checked.value : '';
    document.querySelectorAll('[data-role-show]').forEach(function (el) {
      var show = el.getAttribute('data-role-show') === role;
      el.hidden = !show;
      el.querySelectorAll('input, select').forEach(function (i) { i.disabled = !show; });
    });
    document.querySelectorAll('.role-choice').forEach(function (l) { l.classList.toggle('active', l.querySelector('input').checked); });
  };
  radios.forEach(function (r) { r.addEventListener('change', update); });
  update();
})();

// Sitio access checkboxes: "All sitios" turns the individual ones off.
document.querySelectorAll('[data-access]').forEach(function (box) {
  var all = box.querySelector('input[name=all_sitios]');
  if (!all) return;
  var each = box.querySelectorAll('input[name=sitio_ids]');
  var sync = function () { each.forEach(function (c) { c.disabled = all.checked; }); };
  all.addEventListener('change', sync);
  sync();
});

// Print options: preview the chosen font, and load a template's defaults when it is picked.
(function () {
  var fontSelect = document.querySelector('[data-font-preview]');
  var sample = document.querySelector('[data-font-sample]');
  var sizeInput = document.querySelector('[data-opt=font_size]');
  var showSample = function () {
    if (!fontSelect || !sample) return;
    sample.style.fontFamily = fontSelect.options[fontSelect.selectedIndex].style.fontFamily;
    if (sizeInput) sample.style.fontSize = (Number(sizeInput.value) || 13) + 'pt';
  };
  if (fontSelect) fontSelect.addEventListener('change', showSample);
  if (sizeInput) sizeInput.addEventListener('input', showSample);
  var source = document.querySelector('[data-layout-source]');
  var load = function () {
    if (!source) return;
    var opt = source.options[source.selectedIndex];
    var o = opt ? JSON.parse(opt.getAttribute('data-options') || '{}') : {};
    document.querySelectorAll('[data-opt]').forEach(function (el) {
      var key = el.getAttribute('data-opt');
      if (!(key in o)) return;
      if (el.type === 'checkbox') el.checked = !!o[key]; else el.value = o[key];
    });
    showSample();
  };
  if (source) source.addEventListener('change', load);
  load();
  showSample();
})();

// Committee role pickers: show "specify" only for Other, and suggest the chart row for the role.
document.querySelectorAll('.role-form').forEach(function (form) {
  var role = form.querySelector('[data-role-select]');
  var other = form.querySelector('[data-role-other]');
  var level = form.querySelector('[data-level]');
  if (!role) return;
  var sync = function (fromChange) {
    if (other) { other.disabled = role.value !== 'Other'; other.required = role.value === 'Other'; }
    if (fromChange && level && role.hasAttribute('data-level-auto') && window.ROLE_LEVEL && window.ROLE_LEVEL[role.value]) level.value = window.ROLE_LEVEL[role.value];
  };
  role.addEventListener('change', function () { sync(true); });
  sync(false);
});

// Resident field editor: show the unit box for numbers and the choices box for choice lists.
document.querySelectorAll('.field-form').forEach(function (form) {
  var type = form.querySelector('[data-field-type]');
  if (!type) return;
  var sync = function () { form.querySelectorAll('[data-for]').forEach(function (el) { el.hidden = el.getAttribute('data-for') !== type.value; }); };
  type.addEventListener('change', sync);
  sync();
});

// Print builder: quick buttons to tick or untick all columns.
document.querySelectorAll('[data-check-all]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    var on = btn.getAttribute('data-check-all') === 'on';
    document.querySelectorAll(btn.getAttribute('data-target') + ' input[type=checkbox]').forEach(function (c) { c.checked = on; });
  });
});

// Table rows that open a page when clicked anywhere on the row.
document.querySelectorAll('tr[data-href]').forEach(function (row) {
  row.addEventListener('click', function (e) {
    if (e.target.closest('a, button, input, select, form')) return;
    window.location.href = row.getAttribute('data-href');
  });
});

// Resident portal: show the right fields for a certificate or a permit.
(function () {
  var select = document.getElementById('requestType');
  if (!select) return;
  var update = function () {
    var opt = select.options[select.selectedIndex];
    var kind = opt ? opt.getAttribute('data-kind') : null;
    document.querySelectorAll('[data-kind-show]').forEach(function (el) {
      el.hidden = kind ? el.getAttribute('data-kind-show') !== kind : el.getAttribute('data-kind-show') !== 'certificate';
    });
  };
  select.addEventListener('change', update);
  update();
})();

// Community form: hide name fields when anonymous, show the rating for feedback.
(function () {
  var anon = document.getElementById('fanon');
  var type = document.getElementById('ftype');
  if (anon) anon.addEventListener('change', function () {
    document.querySelectorAll('[data-identity]').forEach(function (el) { el.hidden = anon.checked; });
  });
  if (type) {
    var toggle = function () { var r = document.querySelector('[data-rating]'); if (r) r.hidden = type.value !== 'Feedback'; };
    type.addEventListener('change', toggle);
    toggle();
  }
})();

// AI writing help on every writing box of the staff pages (descriptions, details, notes...).
// Pages that already have the full AI assistant keep theirs.
(function () {
  if (!document.querySelector('.app-shell') || document.getElementById('bimsAiGenerateBtn')) return;
  var SKIP = /password|username|email|phone|mobile|search|^q$|url|link|icon|code|no$|_no$|number|token|key/i;
  function labelFor(el) {
    var l = el.id && document.querySelector('label[for="' + el.id + '"]');
    if (!l) { var box = el.closest('.mb-3, .mb-2, [class*="col-"]'); l = box && box.querySelector('label'); }
    return ((l && l.textContent) || el.getAttribute('placeholder') || el.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  function addButton(host, getText, setText, label, long) {
    var bar = document.createElement('div');
    bar.className = 'd-flex flex-wrap gap-2 align-items-center mt-1 small';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-link btn-sm p-0 text-decoration-none';
    btn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles me-1"></i>AI: write / improve';
    var undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'btn btn-link btn-sm p-0 text-secondary d-none';
    undo.textContent = 'Undo';
    var msg = document.createElement('span');
    msg.className = 'text-muted';
    var before = null;
    btn.addEventListener('click', async function () {
      var form = host.closest('form');
      var context = {};
      if (form) {
        form.querySelectorAll('input[name]:not([type=hidden]):not([type=password]):not([type=file]), select[name]').forEach(function (i) {
          if (i.value && Object.keys(context).length < 12) context[labelFor(i) || i.name] = i.value;
        });
      }
      btn.disabled = true;
      msg.textContent = 'Writing...';
      try {
        var r = await fetch('/ai/field-suggest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ moduleName: document.title.split('·')[0].trim(), fieldLabel: label, currentValue: getText(), context: context, long: long }),
        });
        var data = await r.json();
        if (!data.ok || !data.suggestion) throw new Error(data.error || 'No suggestion.');
        before = getText();
        setText(data.suggestion);
        undo.classList.remove('d-none');
        msg.textContent = 'Review before saving.';
      } catch (e) {
        msg.textContent = e.message;
      } finally {
        btn.disabled = false;
      }
    });
    undo.addEventListener('click', function () { if (before !== null) setText(before); undo.classList.add('d-none'); msg.textContent = ''; });
    // "Suggest what to write": AI asks what this box should say, then writes it.
    var guide = document.createElement('button');
    guide.type = 'button';
    guide.className = 'btn btn-link btn-sm p-0 text-decoration-none fw-semibold';
    guide.innerHTML = '<i class="fa-solid fa-lightbulb me-1"></i>Suggest what to write';
    guide.addEventListener('click', function () {
      if (!window.BimsAiGuide) return;
      var head = document.querySelector('.page-head h1');
      window.BimsAiGuide.open({
        anchor: bar,
        section: (head ? head.textContent.trim() : document.title.split('·')[0].trim()),
        label: label,
        long: long,
        html: false,
        getContext: function () { return window.BimsAiGuide.formContext(host.closest('form'), host.name); },
        getCurrent: getText,
        apply: function (t) { before = getText(); setText(t); undo.classList.remove('d-none'); },
      });
    });
    bar.appendChild(guide);
    bar.appendChild(btn); bar.appendChild(undo);
    if (window.BimsAiLang) bar.appendChild(window.BimsAiLang.control());
    bar.appendChild(msg);
    host.insertAdjacentElement('afterend', bar);
  }
  document.querySelectorAll('textarea:not([readonly]):not([disabled])').forEach(function (ta) {
    if (ta.closest('.rich-wrap') || ta.closest('.modal') || SKIP.test(ta.name || '') || ta.dataset.noAi !== undefined) return;
    addButton(ta, function () { return ta.value; }, function (v) { ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); }, labelFor(ta), Number(ta.getAttribute('rows') || 2) >= 4);
  });
  // Short descriptive one-line boxes (e.g. the barangay motto in Settings).
  document.querySelectorAll('input[name="tagline"], input[name="motto"], input[data-ai]').forEach(function (inp) {
    addButton(inp, function () { return inp.value; }, function (v) { inp.value = String(v).split(/\r?\n/)[0]; inp.dispatchEvent(new Event('input', { bubbles: true })); }, labelFor(inp), false);
  });
  document.querySelectorAll('.rich-wrap').forEach(function (wrap) {
    var ed = wrap.querySelector('.editor');
    var field = wrap.querySelector('textarea');
    if (!ed || !field || document.getElementById('aiFormatTplBtn') || wrap.closest('[data-no-ai]')) return;
    addButton(wrap, function () { return ed.innerText.trim(); }, function (v) {
      ed.innerHTML = String(v).split(/\n{2,}/).map(function (p) { return '<p>' + p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>') + '</p>'; }).join('');
      field.value = ed.innerHTML;
      ed.dispatchEvent(new Event('input', { bubbles: true }));
    }, labelFor(field), true);
  });
})();

// Search bars for long lists: any list table (more than 6 rows) on a page without its own
// search gets a search box that filters the rows as you type. Card lists marked with
// data-search-items (e.g. online requests, KP forms) work the same way.
(function () {
  if (!document.querySelector('.app-shell')) return;
  function addSearch(before, items, label) {
    var wrap = document.createElement('div');
    wrap.className = 'input-group mb-3 list-search';
    wrap.style.maxWidth = '520px';
    wrap.innerHTML = '<span class="input-group-text"><i class="fa-solid fa-magnifying-glass"></i></span>';
    var input = document.createElement('input');
    input.type = 'search';
    input.className = 'form-control';
    input.placeholder = label || 'Search this list...';
    wrap.appendChild(input);
    before.parentNode.insertBefore(wrap, before);
    input.addEventListener('input', function () {
      var words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      items().forEach(function (el) {
        var text = el.textContent.toLowerCase();
        el.style.display = words.every(function (w) { return text.indexOf(w) >= 0; }) ? '' : 'none';
      });
    });
  }
  var pageHasSearch = !!document.querySelector('main input[name="q"], #libSearch, #flSearch, #svcSearch');
  if (!pageHasSearch) {
    document.querySelectorAll('main table.table').forEach(function (table) {
      var body = table.tBodies[0];
      if (!body || body.rows.length <= 6 || table.closest('form') || table.dataset.noSearch !== undefined) return;
      var host = table.closest('.card, .table-responsive') || table;
      addSearch(host, function () { return Array.prototype.slice.call(body.rows); });
    });
  }
  document.querySelectorAll('[data-search-items]').forEach(function (box) {
    var sel = box.getAttribute('data-search-items');
    if (box.querySelectorAll(sel).length < 4) return;
    addSearch(box, function () { return Array.prototype.slice.call(box.querySelectorAll(sel)); }, box.getAttribute('data-search-label'));
  });
})();

document.addEventListener('change', function (e) {
  var el = e.target;
  if (!el || el.tagName !== 'SELECT' || el.id === 'itemPresetSelect' || el.hasAttribute('data-role-select') || el.id === 'svcTo') return;
  var opt = el.options[el.selectedIndex];
  if (!opt) return;
  var txt = (opt.textContent || '').replace(/[\s\u00A0›]+/g, ' ').trim();
  var val = String(opt.value || '').trim();
  var subMatch = val.match(/^([^|]+)\|Others?$/i);
  if (!/^(others?|other relative|other\s*\(specify\))$/i.test(txt) && !/^(others?|other relative)$/i.test(val) && !subMatch) return;
  var typed = (window.prompt('Please specify what "' + txt + '" is:') || '').trim();
  if (!typed) { el.selectedIndex = 0; return; }
  var nv = subMatch ? (subMatch[1] + '|' + typed) : typed;
  var nt = subMatch ? ('\u00A0\u00A0› ' + typed) : typed;
  var o = Array.prototype.find.call(el.options, function (x) { return x.value === nv; });
  if (!o) {
    o = document.createElement('option');
    o.value = nv;
    o.textContent = nt;
    el.insertBefore(o, opt);
  }
  el.value = nv;
  el.dispatchEvent(new Event('change', { bubbles: true }));
});
