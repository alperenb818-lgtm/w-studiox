// Uygulama içi onay / metin pencereleri (tarayıcının confirm/prompt kutuları yerine)
function appDialog({ title, text, input, ok = 'Tamam', danger = false }) {
  return new Promise((resolve) => {
    const field = input != null ? h('input', { type: 'text', class: 'dlg-input', value: input }) : null;
    const close = (v) => { wrap.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    const yes = () => close(field ? (field.value.trim() || null) : true);
    const no = () => close(field ? null : false);
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); no(); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); yes(); }
    };
    const okBtn = h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: yes }, ok);
    const wrap = h('div', { class: 'dlg', onmousedown: (e) => { if (e.target === wrap) no(); } },
      h('div', { class: 'dlg-panel' },
        h('h3', {}, title),
        text ? h('p', {}, text) : null,
        field,
        h('div', { class: 'dlg-actions' }, h('button', { class: 'btn', onclick: no }, 'İptal'), okBtn)));
    document.body.append(wrap);
    document.addEventListener('keydown', key, true);
    requestAnimationFrame(() => { if (field) { field.focus(); field.select(); } else okBtn.focus(); });
  });
}
const askConfirm = (title, text, opts = {}) => appDialog({ title, text, ...opts });
const askText = (title, value = '') => appDialog({ title, input: value });
