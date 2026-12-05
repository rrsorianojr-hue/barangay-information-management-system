const isKp = (template) => /lupon|katarungang|\bkp\b|blotter|summons|pangkat/i.test(`${template.category || ''} ${template.name || ''}`)
  || /^kp[\s-]*(form)?\s*(no\.?)?\s*\d/i.test(String(template.name || ''));

function portalSettings(settings) {
  try {
    const saved = JSON.parse(settings?.portal_config || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function canRequestTemplate(template, config) {
  return config.allow_requests !== false && !!template && template.active !== false && !isKp(template)
    && !['internal', 'public_downloadable'].includes(template.form_scope)
    && (!Array.isArray(config.allowed_template_ids) || config.allowed_template_ids.some((id) => Number(id) === Number(template.id)));
}

module.exports = { portalSettings, canRequestTemplate };
