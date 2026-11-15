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

// Template editor
(function () {
  var editor = document.getElementById('editor');
  if (!editor) return;
  var hidden = document.getElementById('body');
  editor.innerHTML = hidden.value;
  document.querySelectorAll('[data-cmd]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      editor.focus();
      document.execCommand(btn.getAttribute('data-cmd'), false, null);
    });
  });
  document.querySelectorAll('[data-insert]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      editor.focus();
      document.execCommand('insertText', false, '{{' + btn.getAttribute('data-insert') + '}}');
    });
  });
  var category = document.getElementById('category');
  function showGroups() {
    document.querySelectorAll('[data-group]').forEach(function (g) {
      var name = g.getAttribute('data-group');
      g.style.display = name === 'common' || name === category.value ? '' : 'none';
    });
  }
  category.addEventListener('change', showGroups);
  showGroups();
  editor.closest('form').addEventListener('submit', function () {
    hidden.value = editor.innerHTML;
  });
})();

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
