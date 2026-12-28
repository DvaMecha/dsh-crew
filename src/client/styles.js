// Component-local stylesheet. Rendered as a <style> element inside the Crew
// root so unmounting the panel removes it. Colors come from DSH theme tokens
// (--dsw-alias-*); literal colors are limited to artwork, shadows and scrims.
const CSS = `
.crew-root, .crew-root * { box-sizing: border-box; }
.crew-root {
  --crew-radius: 12px;
  position: relative;
  display: flex; flex-direction: column;
  height: 100%; min-height: 0; width: 100%;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: inherit; font-size: 13px; line-height: 1.55;
  overflow: hidden;
}
.crew-root button, .crew-root input, .crew-root textarea, .crew-root select { font-family: inherit; }
.crew-root ::-webkit-scrollbar { width: 8px; height: 8px; }
.crew-root ::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--dsw-alias-label-secondary) 26%, transparent); border-radius: 8px; }
.crew-root ::-webkit-scrollbar-track { background: transparent; }

/* top bar */
.crew-topbar { display: flex; align-items: center; gap: 14px; height: 56px; flex: none; padding: 0 16px 0 18px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.crew-brand { display: flex; align-items: center; gap: 9px; min-width: 0; }
.crew-brand-mark { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; color: #fff; background: linear-gradient(135deg, #0f766e, #4338ca); flex: none; box-shadow: 0 2px 8px rgba(67, 56, 202, .28); }
.crew-brand-text { display: flex; flex-direction: column; line-height: 1.2; }
.crew-brand-title { font-size: 15px; font-weight: 750; letter-spacing: .2px; }
.crew-brand-sub { font-size: 10.5px; color: var(--dsw-alias-label-secondary); margin-top: 2px; white-space: nowrap; }
.crew-tabs { display: flex; align-items: center; gap: 3px; margin-left: 10px; padding: 3px; border-radius: 10px; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); }
.crew-tab { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 13px; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12.5px; font-weight: 600; cursor: pointer; transition: background .15s, color .15s; white-space: nowrap; }
.crew-tab:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.crew-tab.active { color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 13%, transparent); }
.crew-top-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; min-width: 0; }
.crew-mode-pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 32%, transparent); white-space: nowrap; }
.crew-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }

/* buttons & form controls */
.crew-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12.5px; font-weight: 550; cursor: pointer; white-space: nowrap; transition: background .15s, border-color .15s, filter .15s, opacity .15s; }
.crew-btn:hover { background: var(--dsw-alias-bg-layer-2); }
.crew-btn:disabled { opacity: .42; cursor: not-allowed; }
.crew-btn-primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
.crew-btn-primary:hover { background: var(--dsw-alias-brand-primary); filter: brightness(1.08); }
.crew-btn-danger { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); background: transparent; }
.crew-btn-danger:hover { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.crew-btn-ghost { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); }
.crew-btn-ghost:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.crew-btn-sm { height: 27px; padding: 0 9px; font-size: 11.5px; border-radius: 8px; }
.crew-iconbtn { display: inline-grid; place-items: center; width: 29px; height: 29px; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; flex: none; transition: background .15s, color .15s; }
.crew-iconbtn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.crew-iconbtn.danger:hover { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.crew-input, .crew-select, .crew-textarea { width: 100%; border: 1px solid var(--dsw-alias-border-l2); border-radius: 9px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; padding: 8px 10px; outline: none; transition: border-color .15s, box-shadow .15s; }
.crew-input, .crew-select { height: 34px; padding-top: 0; padding-bottom: 0; }
.crew-select { padding-right: 6px; cursor: pointer; }
.crew-textarea { resize: vertical; min-height: 72px; line-height: 1.6; }
.crew-input::placeholder, .crew-textarea::placeholder { color: color-mix(in srgb, var(--dsw-alias-label-secondary) 72%, transparent); }
.crew-input:focus, .crew-select:focus, .crew-textarea:focus { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent); }
.crew-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.crew-field-label { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; font-weight: 650; color: var(--dsw-alias-label-primary); }
.crew-field-label small { font-weight: 500; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.crew-helper { font-size: 11.5px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.crew-row { display: flex; align-items: center; gap: 8px; }
.crew-row-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.crew-grow { flex: 1; min-width: 0; }
.crew-warnbox { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border-radius: 9px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 32%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 1.55; }
.crew-warnbox.error { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 32%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 9%, transparent); }
.crew-warnbox svg { flex: none; margin-top: 2px; color: var(--dsw-alias-state-warn-primary); }
.crew-warnbox.error svg { color: var(--dsw-alias-state-error-primary); }

/* avatars */
.crew-avatar { position: relative; display: inline-grid; place-items: center; border-radius: 50%; overflow: hidden; flex: none; color: #fff; font-weight: 700; letter-spacing: .3px; user-select: none; background: var(--dsw-alias-bg-layer-2); }
.crew-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
.crew-avatar.you { background: linear-gradient(135deg, #4338ca, #0f766e); }
.crew-avatar.dim img { filter: grayscale(1); opacity: .5; }
.crew-avatar.dim { color: color-mix(in srgb, var(--dsw-alias-label-secondary) 80%, transparent); }
.crew-avatar-wrap { position: relative; display: inline-flex; flex: none; }
.crew-avatar-badge { position: absolute; right: -1px; bottom: -1px; width: 10px; height: 10px; border-radius: 50%; border: 2px solid var(--dsw-alias-bg-layer-1); background: var(--dsw-alias-state-success-primary); }
.crew-avatar-badge.off { background: var(--dsw-alias-state-idle-primary); }
.crew-avatar-stack { display: inline-flex; align-items: center; }
.crew-avatar-stack > * { margin-left: -6px; border: 2px solid var(--dsw-alias-bg-layer-1); box-sizing: content-box; }
.crew-avatar-stack > *:first-child { margin-left: 0; }

/* chips */
.crew-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px; font-size: 10.5px; font-weight: 600; line-height: 1.5; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid transparent; white-space: nowrap; }
.crew-chip.tone-brand { color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }
.crew-chip.tone-success { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); }
.crew-chip.tone-warn { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 13%, transparent); }
.crew-chip.tone-danger { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 11%, transparent); }
.crew-chip.tone-idle { color: var(--dsw-alias-state-idle-primary); background: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 13%, transparent); }
.crew-chip-outline { background: transparent; border-color: var(--dsw-alias-border-l1); }

/* generic view shell */
.crew-view { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.crew-view-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 18px 22px 13px; flex: none; }
.crew-view-title { font-size: 19px; font-weight: 750; letter-spacing: .1px; line-height: 1.35; }
.crew-view-sub { margin-top: 4px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); line-height: 1.55; max-width: 720px; }
.crew-view-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.crew-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 36px 22px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.6; }
.crew-empty-icon { width: 46px; height: 46px; border-radius: 14px; display: grid; place-items: center; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.crew-empty strong { color: var(--dsw-alias-label-primary); font-size: 13.5px; font-weight: 650; }
.crew-boot { flex: 1; display: flex; align-items: center; justify-content: center; gap: 10px; color: var(--dsw-alias-label-secondary); font-size: 13px; }

/* chat workspace */
.crew-workspace { flex: 1; min-height: 0; display: flex; }
.crew-roomlist { width: 250px; flex: none; display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.crew-pane-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 14px 12px 8px 14px; }
.crew-pane-title { font-size: 12px; font-weight: 700; letter-spacing: .5px; color: var(--dsw-alias-label-secondary); text-transform: uppercase; }
.crew-room-scroll { flex: 1; overflow-y: auto; padding: 2px 8px 14px; display: flex; flex-direction: column; gap: 4px; }
.crew-room-item { display: flex; flex-direction: column; gap: 5px; width: 100%; text-align: left; padding: 10px 10px 9px; border-radius: 11px; border: 1px solid transparent; background: transparent; color: inherit; cursor: pointer; transition: background .15s, border-color .15s; }
.crew-room-item:hover { background: var(--dsw-alias-bg-layer-2); }
.crew-room-item.active { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, transparent); }
.crew-room-item-top { display: flex; align-items: center; gap: 7px; }
.crew-room-item-name { font-size: 13px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
.crew-room-item-topic { font-size: 11.5px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-room-item-meta { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary); min-height: 18px; }
.crew-room-item-time { margin-left: auto; flex: none; }
.crew-room-new-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-brand-primary); flex: none; }
.crew-side-note { margin: 0 12px 12px; padding: 9px 10px; border-radius: 10px; border: 1px dashed var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.55; }

.crew-chat-main { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--dsw-alias-bg-base); }
.crew-chat-head { flex: none; display: flex; align-items: center; gap: 12px; padding: 11px 16px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.crew-chat-head-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.crew-chat-head-actions { flex: none; display: flex; align-items: center; gap: 2px; }
.crew-chat-title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.crew-chat-title { font-size: 14.5px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-chat-topic { font-size: 11.5px; color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-chat-head-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 3px; }
.crew-workspace-chip { display: inline-flex; align-items: center; gap: 4px; max-width: 280px; padding: 1px 7px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.crew-messages { flex: 1; min-height: 0; overflow-y: auto; padding: 18px 18px 8px; display: flex; flex-direction: column; gap: 13px; scroll-behavior: smooth; }
.crew-date-divider { align-self: center; font-size: 10.5px; color: var(--dsw-alias-label-secondary); padding: 2px 9px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); }
.crew-msg { display: flex; align-items: flex-start; gap: 9px; max-width: 100%; }
.crew-msg-body { min-width: 0; max-width: 88%; display: flex; flex-direction: column; align-items: flex-start; }
.crew-msg-meta { display: flex; align-items: center; gap: 6px; margin: 0 2px 4px; font-size: 11.5px; flex-wrap: wrap; }
.crew-msg-name { font-weight: 700; color: var(--dsw-alias-label-primary); }
.crew-msg-role { font-size: 10.5px; color: var(--dsw-alias-label-secondary); padding: 0 5px; border-radius: 5px; background: var(--dsw-alias-bg-layer-2); line-height: 1.6; }
.crew-msg-time { font-size: 10.5px; color: var(--dsw-alias-label-secondary); }
.crew-bubble { padding: 9px 12px; border-radius: 4px 13px 13px 13px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); font-size: 13px; line-height: 1.72; word-break: break-word; max-width: 100%; }
.crew-msg-user { flex-direction: row-reverse; }
.crew-msg-user .crew-msg-body { align-items: flex-end; }
.crew-msg-user .crew-msg-meta { flex-direction: row-reverse; }
.crew-msg-user .crew-msg-role { display: none; }
.crew-msg-user .crew-bubble { border-radius: 13px 4px 13px 13px; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, var(--dsw-alias-bg-layer-1)); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 27%, transparent); }
.crew-msg-demo { font-size: 10px; color: var(--dsw-alias-state-warn-primary); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent); border-radius: 5px; padding: 0 4px; line-height: 1.6; }
.crew-msg-avatar { margin-top: 20px; }
.crew-rich { min-width: 0; }
.crew-rich p { margin: 0 0 6px; }
.crew-rich p:last-child { margin-bottom: 0; }
.crew-rich ul, .crew-rich ol { margin: 4px 0 7px; padding-left: 19px; }
.crew-rich li { margin: 2px 0; }
.crew-rich code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; padding: 1px 4px; border-radius: 4px; background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); }
.crew-rich strong { font-weight: 700; }
.crew-rich blockquote { margin: 5px 0 7px; padding: 4px 10px; border-left: 3px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent); border-radius: 0 6px 6px 0; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.crew-rich-gap { height: 4px; }
.crew-event { align-self: center; display: inline-flex; align-items: center; gap: 5px; max-width: 94%; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.55; text-align: center; }
.crew-event.tone-brand { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, transparent); }
.crew-event.tone-danger { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 25%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent); }
.crew-event svg { flex: none; }
.crew-status { align-self: flex-start; margin-left: 41px; display: inline-flex; align-items: center; gap: 7px; padding: 4px 10px; border-radius: 8px; border: 1px dashed color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, transparent); color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.6; max-width: 86%; }
.crew-status code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; color: var(--dsw-alias-label-primary); }
.crew-status strong { color: var(--dsw-alias-label-primary); font-weight: 600; }
.crew-spinner { width: 12px; height: 12px; border-radius: 50%; border: 2px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, transparent); border-top-color: var(--dsw-alias-brand-primary); animation: crew-spin .85s linear infinite; flex: none; }
.crew-typing { display: flex; align-items: center; gap: 7px; margin: 0 0 2px 41px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.crew-typing-dots { display: inline-flex; gap: 3px; }
.crew-typing-dots i { width: 4px; height: 4px; border-radius: 50%; background: var(--dsw-alias-brand-primary); animation: crew-bounce 1.1s infinite ease-in-out; }
.crew-typing-dots i:nth-child(2) { animation-delay: .15s; }
.crew-typing-dots i:nth-child(3) { animation-delay: .3s; }

/* composer */
.crew-composer { position: relative; flex: none; display: flex; flex-direction: column; gap: 7px; padding: 9px 14px 12px; border-top: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.crew-mention-menu { position: absolute; left: 14px; bottom: calc(100% - 6px); z-index: 8; width: min(360px, calc(100% - 28px)); max-height: 220px; overflow-y: auto; padding: 5px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); box-shadow: 0 8px 24px rgba(0,0,0,.16); display: flex; flex-direction: column; gap: 2px; }
.crew-mention-option { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; padding: 6px 8px; border: none; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-primary); font-size: 12.5px; text-align: left; cursor: pointer; }
.crew-mention-option small { color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.crew-mention-option:hover, .crew-mention-option.active { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent); }
.crew-mention-bar { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.crew-mention-chip { display: inline-flex; align-items: center; gap: 4px; height: 23px; padding: 0 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 11px; cursor: pointer; transition: border-color .15s, color .15s; }
.crew-mention-chip:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.crew-mention-chip.off { color: var(--dsw-alias-label-secondary); opacity: .55; cursor: not-allowed; }
.crew-composer-box { display: flex; align-items: flex-end; gap: 8px; padding: 7px 7px 7px 12px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); transition: border-color .15s, box-shadow .15s; }
.crew-composer-box:focus-within { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary) 13%, transparent); }
.crew-composer-textarea { flex: 1; min-width: 0; border: none; outline: none; resize: none; background: transparent; color: var(--dsw-alias-label-primary); font-size: 13.5px; line-height: 1.6; padding: 4px 0; min-height: 24px; max-height: 132px; }
.crew-composer-textarea::placeholder { color: color-mix(in srgb, var(--dsw-alias-label-secondary) 72%, transparent); }
.crew-send { width: 33px; height: 33px; flex: none; display: grid; place-items: center; border: none; border-radius: 9px; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); cursor: pointer; transition: filter .15s, opacity .15s; }
.crew-send:hover { filter: brightness(1.08); }
.crew-send:disabled { opacity: .35; cursor: not-allowed; }
.crew-composer-hint { font-size: 10.5px; color: var(--dsw-alias-label-secondary); display: flex; justify-content: space-between; gap: 10px; }

/* right info panel */
.crew-infopanel { width: 318px; flex: none; min-height: 0; display: flex; flex-direction: column; border-left: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.crew-infotabs { flex: none; display: flex; align-items: stretch; gap: 2px; padding: 7px 9px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.crew-infotab { display: inline-flex; align-items: center; gap: 5px; padding: 7px 10px 9px; border: none; border-bottom: 2px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12px; font-weight: 650; cursor: pointer; white-space: nowrap; }
.crew-infotab:hover { color: var(--dsw-alias-label-primary); }
.crew-infotab.active { color: var(--dsw-alias-brand-primary); border-bottom-color: var(--dsw-alias-brand-primary); }
.crew-infobody { flex: 1; min-height: 0; overflow-y: auto; padding: 11px; display: flex; flex-direction: column; gap: 9px; }
.crew-infosection-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; font-weight: 700; color: var(--dsw-alias-label-secondary); letter-spacing: .4px; text-transform: uppercase; margin-top: 2px; }
.crew-filter-row { display: flex; flex-wrap: wrap; gap: 5px; }
.crew-filter { height: 25px; padding: 0 9px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-secondary); font-size: 11px; font-weight: 600; cursor: pointer; }
.crew-filter:hover { color: var(--dsw-alias-label-primary); }
.crew-filter.active { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
.crew-task-card { display: flex; flex-direction: column; gap: 6px; padding: 10px; border-radius: 11px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); cursor: pointer; text-align: left; color: inherit; transition: border-color .15s, box-shadow .15s, transform .15s; }
.crew-task-card:hover { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 42%, transparent); box-shadow: 0 3px 12px rgba(0, 0, 0, .06); }
.crew-task-card-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.crew-task-title { font-size: 12.5px; font-weight: 650; line-height: 1.5; }
.crew-task-card.done .crew-task-title { color: var(--dsw-alias-label-secondary); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--dsw-alias-label-secondary) 55%, transparent); }
.crew-task-desc { font-size: 11.5px; line-height: 1.55; color: var(--dsw-alias-label-secondary); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.crew-task-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 1px; }
.crew-task-owner { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--dsw-alias-label-secondary); min-width: 0; }
.crew-task-owner span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-member-card { display: flex; align-items: flex-start; gap: 9px; padding: 9px; border-radius: 11px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); }
.crew-member-card.off { border-style: dashed; }
.crew-member-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.crew-member-name { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 650; flex-wrap: wrap; }
.crew-member-role { font-size: 11.5px; color: var(--dsw-alias-label-secondary); line-height: 1.55; }
.crew-member-model { display: flex; align-items: center; gap: 5px; font-size: 10.5px; color: var(--dsw-alias-label-secondary); margin-top: 2px; }
.crew-member-model.off { color: var(--dsw-alias-state-error-primary); }
.crew-mode-grid { display: flex; flex-direction: column; gap: 6px; }
.crew-mode-option { display: flex; align-items: flex-start; gap: 8px; padding: 8px 9px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); cursor: pointer; transition: border-color .15s, background .15s; }
.crew-mode-option:hover { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); }
.crew-mode-option.active { border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent); }
.crew-radio { width: 15px; height: 15px; border-radius: 50%; border: 1.5px solid var(--dsw-alias-border-l2); flex: none; margin-top: 2px; display: grid; place-items: center; }
.crew-mode-option.active .crew-radio { border-color: var(--dsw-alias-brand-primary); }
.crew-mode-option.active .crew-radio::after { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-brand-primary); }
.crew-mode-name { font-size: 12px; font-weight: 650; }
.crew-mode-desc { font-size: 11px; color: var(--dsw-alias-label-secondary); line-height: 1.5; margin-top: 1px; }
.crew-divider { height: 1px; background: var(--dsw-alias-border-l1); margin: 2px 0; }

/* employees */
.crew-emp-grid { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(252px, 1fr)); align-content: start; gap: 13px; padding: 4px 22px 28px; }
.crew-emp-card { display: flex; flex-direction: column; gap: 11px; padding: 15px; border-radius: 15px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); cursor: pointer; text-align: left; color: inherit; transition: transform .15s, border-color .15s, box-shadow .15s; }
.crew-emp-card:hover { transform: translateY(-1px); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent); box-shadow: 0 7px 20px rgba(0, 0, 0, .07); }
.crew-emp-card.off { border-style: dashed; border-color: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 45%, var(--dsw-alias-border-l1)); }
.crew-emp-top { display: flex; align-items: center; gap: 11px; min-width: 0; }
.crew-emp-ident { min-width: 0; flex: 1; }
.crew-emp-name { font-size: 15px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-emp-title { font-size: 11.5px; color: var(--dsw-alias-label-secondary); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-emp-soul { font-size: 11.5px; line-height: 1.6; color: var(--dsw-alias-label-secondary); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; min-height: 34px; }
.crew-emp-skills { display: flex; flex-wrap: wrap; gap: 4px; min-height: 21px; }
.crew-emp-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 10px; border-top: 1px solid var(--dsw-alias-border-l1); font-size: 11px; color: var(--dsw-alias-label-secondary); }
.crew-model-badge { display: inline-flex; align-items: center; gap: 5px; min-width: 0; max-width: 100%; padding: 2px 7px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary); font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-model-badge.off { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 28%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent); }
.crew-emp-count { font-size: 11.5px; color: var(--dsw-alias-label-secondary); padding: 0 22px 10px; }

/* projects */
.crew-projects { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.crew-project-list { width: 286px; flex: none; min-height: 0; border-right: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow-y: auto; padding: 4px 10px 16px; display: flex; flex-direction: column; gap: 5px; }
.crew-project-item { position: relative; display: flex; flex-direction: column; gap: 4px; padding: 11px 10px; border-radius: 11px; border: 1px solid transparent; background: transparent; color: inherit; text-align: left; }
.crew-project-item-main { display: flex; flex-direction: column; gap: 4px; width: 100%; min-width: 0; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.crew-project-item-main:focus-visible { outline: none; }
.crew-project-item:focus-within { outline: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 38%, transparent); outline-offset: 1px; }
.crew-project-item:hover { background: var(--dsw-alias-bg-layer-2); }
.crew-project-item.active { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 26%, transparent); }
.crew-project-item-name { font-size: 13px; font-weight: 650; line-height: 1.45; padding-right: 22px; }
.crew-project-item-path { font-size: 10.5px; color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-project-item-delete { position: absolute; top: 7px; right: 6px; width: 24px; height: 24px; opacity: .62; }
.crew-project-item-delete:hover, .crew-project-item:focus-within .crew-project-item-delete { opacity: 1; }
.crew-project-item-delete:disabled { opacity: .3; cursor: default; }
.crew-project-detail { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; padding: 18px 22px 28px; display: flex; flex-direction: column; gap: 14px; }
.crew-project-detail > * { flex: 0 0 auto; }
.crew-panel { border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px; background: var(--dsw-alias-bg-layer-1); padding: 14px 16px; }
.crew-panel-title { display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 700; margin-bottom: 8px; }
.crew-project-pathline { display: flex; align-items: center; gap: 7px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; padding: 7px 9px; border-radius: 8px; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); overflow-wrap: anywhere; }
.crew-project-desc { font-size: 12.5px; line-height: 1.7; color: var(--dsw-alias-label-secondary); margin: 8px 0 0; }
.crew-project-knowledge { padding: 0; overflow: hidden; flex: 0 0 auto; display: flex; flex-direction: column; }
.crew-project-knowledge-head { flex: none; padding: 13px 15px 0; background: var(--dsw-alias-bg-layer-1); border-bottom: 1px solid var(--dsw-alias-border-l1); }
.crew-project-knowledge-head > .crew-row-between { padding-bottom: 10px; }
.crew-project-doc-title { display: flex; align-items: baseline; gap: 7px; color: var(--dsw-alias-label-primary); }
.crew-project-doc-title > svg { align-self: center; color: var(--dsw-alias-brand-primary); }
.crew-project-doc-title-text { font-size: 13px; font-weight: 750; }
.crew-project-doc-subtitle { color: var(--dsw-alias-label-secondary); font-size: 14px; font-weight: 500; }
.crew-project-kind-tabs { display: flex; align-items: center; gap: 5px; overflow-x: auto; padding: 0 0 10px; scrollbar-width: thin; }
.crew-project-kind-tab { --crew-kind-color: var(--crew-macaron-blue); flex: none; display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px; border: 1px solid color-mix(in srgb, var(--crew-kind-color) 30%, var(--dsw-alias-border-l1)); border-radius: 9px; background: color-mix(in srgb, var(--crew-kind-color) 11%, var(--dsw-alias-bg-base)); color: color-mix(in srgb, var(--crew-kind-color) 78%, var(--dsw-alias-label-primary)); font-size: 14px; cursor: pointer; white-space: nowrap; transition: background .12s ease, border-color .12s ease, box-shadow .12s ease; }
.crew-project-kind-tab:nth-child(2) { --crew-kind-color: var(--crew-macaron-pink); }
.crew-project-kind-tab:nth-child(3) { --crew-kind-color: var(--crew-macaron-lavender); }
.crew-project-kind-tab:nth-child(4) { --crew-kind-color: var(--crew-macaron-peach); }
.crew-project-kind-tab:nth-child(5) { --crew-kind-color: var(--crew-macaron-mint); }
.crew-project-kind-tab:nth-child(6) { --crew-kind-color: var(--crew-macaron-lemon); }
.crew-project-kind-label { color: var(--crew-kind-color); font-weight: 750; }
.crew-project-kind-tab small { padding: 1px 3px; color: var(--dsw-alias-label-secondary); font-size: 14px; font-style: normal; font-weight: 550; }
.crew-project-kind-count { min-width: 20px; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--crew-kind-color) 20%, var(--dsw-alias-bg-base)); color: var(--dsw-alias-label-primary); font-size: 14px; font-style: normal; font-weight: 700; text-align: center; }
.crew-project-kind-tab:hover { border-color: color-mix(in srgb, var(--crew-kind-color) 58%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-kind-color) 17%, var(--dsw-alias-bg-base)); }
.crew-project-kind-tab.active { border-color: color-mix(in srgb, var(--crew-kind-color) 70%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-kind-color) 24%, var(--dsw-alias-bg-base)); color: var(--dsw-alias-label-primary); box-shadow: 0 0 0 1px color-mix(in srgb, var(--crew-kind-color) 18%, transparent); }
.crew-project-knowledge-body { display: flex; flex-direction: column; gap: 12px; padding: 12px 14px 14px; font-size: 14px; }
.crew-file-tree-pane { min-width: 0; display: flex; flex-direction: column; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; overflow: hidden; background: var(--dsw-alias-bg-base); }
.crew-file-tree-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 11px; border-bottom: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); font-size: 14px; font-weight: 650; }
.crew-file-tree-heading span:last-child { font-weight: 500; }
.crew-file-tree { flex: 1; min-height: 0; max-height: 235px; overflow: auto; padding: 5px; }
.crew-file-tree-branch, .crew-file-tree-children { min-width: 0; }
.crew-file-tree-folder, .crew-file-tree-file { width: 100%; min-width: 0; display: flex; align-items: center; gap: 7px; padding: 7px 8px; padding-left: calc(8px + var(--crew-tree-depth, 0) * 16px); border: none; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 14px; line-height: 1.4; text-align: left; cursor: pointer; }
.crew-file-tree-folder:hover, .crew-file-tree-file:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.crew-file-tree-folder { color: var(--dsw-alias-label-primary); font-weight: 600; }
.crew-file-tree-folder > svg:first-child { color: var(--dsw-alias-label-secondary); }
.crew-file-tree-folder > svg:nth-child(2) { color: var(--dsw-alias-brand-primary); }
.crew-file-tree-folder small { margin-left: auto; flex: none; font-size: 14px; color: var(--dsw-alias-label-secondary); font-weight: 500; }
.crew-file-tree-file.active { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); color: var(--dsw-alias-brand-primary); font-weight: 650; }
.crew-file-tree-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-file-tree-generated { flex: none; margin-left: auto; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); color: var(--dsw-alias-state-success-primary); font-size: 14px; }
.crew-file-tree-empty { padding: 20px 10px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 14px; }
.crew-file-tree-chevron { width: 13px; height: 14px; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.crew-file-content { flex: 1; min-width: 0; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); overflow: hidden; display: flex; flex-direction: column; }
.crew-file-content-head { padding: 8px 11px; border-bottom: 1px solid var(--dsw-alias-border-l1); font-size: 14px; color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; display: flex; align-items: center; gap: 8px; overflow-wrap: anywhere; }
.crew-file-content-path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-project-knowledge-body > .crew-file-content { min-height: 135px; }
.crew-file-pre { margin: 0; padding: 14px; overflow: auto; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 14px; line-height: 1.75; color: var(--dsw-alias-label-primary); white-space: pre-wrap; word-break: break-word; max-height: 380px; }
.crew-project-knowledge-body .crew-file-pre { flex: 1; min-height: 280px; max-height: 620px; }
.crew-room-ref { display: flex; align-items: center; gap: 7px; padding: 6px 0; font-size: 12px; color: var(--dsw-alias-label-primary); }
.crew-room-ref + .crew-room-ref { border-top: 1px solid var(--dsw-alias-border-l1); }

/* modals & drawers */
.crew-overlay { position: fixed; inset: 0; z-index: 2000; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(6, 10, 20, .46); animation: crew-fade .16s ease-out; }
.crew-overlay.drawer { padding: 0; justify-content: flex-end; align-items: stretch; }
/* The layer-1 token may be translucent; composite it over the solid base so a
   drawer/modal is always readable above the dimmed page behind it. */
.crew-modal { width: min(100%, var(--crew-modal-w, 560px)); max-height: calc(100vh - 48px); display: flex; flex-direction: column; overflow: hidden; border-radius: 16px; border: 1px solid var(--dsw-alias-border-l2); background-color: var(--dsw-alias-bg-base); background-image: linear-gradient(var(--dsw-alias-bg-layer-1), var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); box-shadow: 0 26px 70px rgba(0, 0, 0, .32); animation: crew-pop .18s ease-out; }
.crew-modal.drawer { width: min(100vw, 552px); height: 100vh; max-height: none; border-radius: 0; border-top: none; border-right: none; border-bottom: none; animation: crew-slide .2s ease-out; }
.crew-modal-head { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 18px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.crew-modal-title { font-size: 15px; font-weight: 750; line-height: 1.45; }
.crew-modal-sub { margin-top: 3px; font-size: 12px; color: var(--dsw-alias-label-secondary); line-height: 1.55; }
.crew-modal-body { flex: 1; min-height: 0; overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 14px; }
.crew-modal-foot { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding: 11px 18px 14px; border-top: 1px solid var(--dsw-alias-border-l1); flex-wrap: wrap; }
.crew-modal-foot .crew-spacer { flex: 1; }
.crew-form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.crew-form-grid.three { grid-template-columns: 1fr 1fr 1fr; }
.crew-avatar-editor { display: flex; align-items: center; gap: 14px; padding: 12px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); }
.crew-avatar-editor-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.crew-chip-toggle { display: inline-flex; align-items: center; gap: 5px; padding: 5px 9px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary); font-size: 11.5px; cursor: pointer; transition: border-color .15s, color .15s, background .15s; }
.crew-chip-toggle:hover { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); color: var(--dsw-alias-label-primary); }
.crew-chip-toggle.on { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); font-weight: 600; }
.crew-skill-grid { display: flex; flex-wrap: wrap; gap: 6px; }
.crew-memory-list { display: flex; flex-direction: column; gap: 7px; }
.crew-memory-row { display: flex; align-items: flex-start; gap: 6px; }
.crew-memory-row .crew-textarea { min-height: 48px; font-size: 12px; padding: 6px 9px; }
.crew-member-pick { display: flex; align-items: flex-start; gap: 9px; padding: 9px 10px; border-radius: 11px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); }
.crew-member-pick.on { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, transparent); }
.crew-member-pick.off { opacity: .72; border-style: dashed; }
.crew-checkbox { width: 16px; height: 16px; border-radius: 5px; border: 1.5px solid var(--dsw-alias-border-l2); display: grid; place-items: center; flex: none; margin-top: 1px; color: var(--dsw-alias-bg-base); background: transparent; }
.crew-checkbox.on { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.crew-member-pick-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.crew-member-pick-top { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.crew-member-pick-name { font-size: 12.5px; font-weight: 650; }
.crew-member-pick-title { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.crew-confirm-text { font-size: 13px; line-height: 1.7; color: var(--dsw-alias-label-primary); }

/* toasts */
.crew-toasts { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); z-index: 3000; display: flex; flex-direction: column; align-items: center; gap: 7px; pointer-events: none; }
.crew-toast { display: inline-flex; align-items: center; gap: 7px; max-width: min(90vw, 520px); padding: 8px 13px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background-color: var(--dsw-alias-bg-base); background-image: linear-gradient(var(--dsw-alias-bg-layer-1), var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); font-size: 12.5px; box-shadow: 0 12px 34px rgba(0, 0, 0, .22); animation: crew-pop .16s ease-out; }
.crew-toast-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-brand-primary); flex: none; }
.crew-toast.success .crew-toast-dot { background: var(--dsw-alias-state-success-primary); }
.crew-toast.warn .crew-toast-dot { background: var(--dsw-alias-state-warn-primary); }
.crew-toast.error .crew-toast-dot { background: var(--dsw-alias-state-error-primary); }

@keyframes crew-spin { to { transform: rotate(360deg); } }
@keyframes crew-bounce { 0%, 80%, 100% { transform: translateY(0); opacity: .45; } 40% { transform: translateY(-3px); opacity: 1; } }
@keyframes crew-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes crew-pop { from { opacity: 0; transform: translateY(6px) scale(.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes crew-slide { from { transform: translateX(24px); opacity: .5; } to { transform: translateX(0); opacity: 1; } }
@media (max-width: 1180px) {
  .crew-brand-sub { display: none; }
  .crew-infopanel { width: 286px; }
  .crew-roomlist { width: 228px; }
}
@media (max-width: 980px) {
  .crew-roomlist { width: 196px; }
  .crew-infopanel { width: 260px; }
  .crew-top-actions .crew-mode-pill { display: none; }
}
  .crew-msg-trace-link { text-decoration: underline; text-underline-offset: 2px; cursor: pointer; color: var(--dsw-alias-brand-primary, #3b82f6); }
  .crew-trace-list { display: flex; flex-direction: column; gap: 10px; max-height: 62vh; overflow: auto; padding-right: 4px; }
  .crew-trace-item { border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.22)); border-radius: 10px; padding: 9px 11px; background: var(--dsw-alias-bg-layer-1, rgba(127,127,127,.05)); }
  .crew-trace-item.tool_call { border-left: 3px solid #d97706; }
  .crew-trace-item.tool_result { border-left: 3px solid #2563eb; }
  .crew-trace-item.user { border-left: 3px solid #64748b; }
  .crew-trace-item.assistant { border-left: 3px solid #16a34a; }
  .crew-trace-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .crew-trace-badge { font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-secondary, #64748b); }
  .crew-trace-text { margin: 0; font-family: var(--dsw-font-mono, ui-monospace, monospace); font-size: 11.5px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; max-height: 260px; overflow: auto; color: var(--dsw-alias-label-primary); }
  .crew-hitl-card { margin: 8px 18px 0; border: 1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.25)); border-left: 3px solid var(--dsw-alias-state-warn-primary, #d97706); border-radius: 12px; background: var(--dsw-alias-bg-layer-1); padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; flex: none; }
  .crew-hitl-head { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--dsw-alias-label-primary); }
  .crew-hitl-head strong { font-weight: 700; }
  .crew-hitl-timeout { margin-left: auto; font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
  .crew-hitl-body { display: flex; flex-direction: column; gap: 6px; }
  .crew-hitl-tool { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
  .crew-hitl-tool code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; background: var(--dsw-alias-bg-base); padding: 1px 6px; border-radius: 5px; color: var(--dsw-alias-label-primary); }
  .crew-hitl-question { font-size: 12.5px; line-height: 1.55; color: var(--dsw-alias-label-primary); font-weight: 550; }
  .crew-hitl-qheader { color: var(--dsw-alias-label-secondary); font-weight: 600; }
  .crew-hitl-q { display: flex; flex-direction: column; gap: 5px; }
  .crew-hitl-options { display: flex; flex-direction: column; gap: 5px; }
  .crew-hitl-option { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; text-align: left; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 6px 9px; font-size: 12px; cursor: pointer; }
  .crew-hitl-option small { width: 100%; color: var(--dsw-alias-label-secondary); font-size: 11px; padding-left: 17px; }
  .crew-hitl-option:hover { border-color: var(--dsw-alias-brand-primary); }
  .crew-hitl-option.active { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
  .crew-hitl-actions { display: flex; justify-content: flex-end; gap: 8px; align-items: center; }
  .crew-recovery-banner { display: flex; align-items: flex-start; gap: 8px; margin: 8px 18px 0; padding: 9px 12px; border: 1px solid var(--dsw-alias-state-warn-primary); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; flex: none; }
  .crew-recovery-banner > div { min-width: 0; flex: 1; word-break: break-word; }
  .crew-boot-error { max-width: 640px; margin: 48px auto; padding: 18px 20px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 13px; }

/* ── Ravendell Studio-inspired group chat + soft macaron icon accents ── */
.crew-root { --crew-macaron-blue: #93bbf7; --crew-macaron-mint: #8fe0c2; --crew-macaron-lavender: #bcaaf5; --crew-macaron-peach: #ffbf99; --crew-macaron-pink: #ffa8c8; --crew-macaron-lemon: #ffe08a; }
.crew-tab svg { color: var(--crew-macaron-blue); }
.crew-tab:nth-child(2) svg { color: var(--crew-macaron-mint); }
.crew-tab:nth-child(3) svg { color: var(--crew-macaron-peach); }
.crew-tab:nth-child(4) svg { color: var(--crew-macaron-lavender); }
.crew-workspace { background: var(--dsw-alias-bg-base); }
.crew-empty-icon svg { color: var(--crew-macaron-blue); }

/* Member rail: vertical round avatars like Ravendell's agent rail, current DSH user first, add button pinned at the bottom */
.crew-member-rail { flex: 0 0 82px; width: 82px; display: flex; flex-direction: column; align-items: center; min-height: 0; padding: 12px 0; box-sizing: border-box; border-right: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.crew-member-rail-scroll { flex: 1; min-height: 0; width: 100%; display: flex; flex-direction: column; align-items: center; gap: 10px; overflow-x: hidden; overflow-y: auto; scrollbar-width: none; }
.crew-member-rail-scroll::-webkit-scrollbar { display: none; }
.crew-member-rail-divider { width: 24px; height: 1px; flex: none; background: var(--dsw-alias-border-l2); }
.crew-member-rail-item { position: relative; flex: none; display: inline-flex; align-items: center; justify-content: center; }
.crew-member-avatar { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px; padding: 0; box-sizing: border-box; border: 1px solid var(--dsw-alias-border-l2); border-radius: 50%; background: var(--dsw-alias-bg-base); color: inherit; cursor: pointer; transition: border-color .15s, box-shadow .15s; }
.crew-member-avatar > .crew-avatar { width: 32px; height: 32px; min-width: 32px; }
.crew-member-avatar:hover { border-color: var(--crew-macaron-blue); box-shadow: 0 0 0 3px color-mix(in srgb, var(--crew-macaron-blue) 22%, transparent); }
.crew-member-avatar.current-user { border-color: var(--crew-macaron-blue); background: color-mix(in srgb, var(--crew-macaron-blue) 16%, var(--dsw-alias-bg-base)); cursor: default; }
.crew-member-avatar.current-user:hover { box-shadow: 0 0 0 3px color-mix(in srgb, var(--crew-macaron-blue) 24%, transparent); }
.crew-member-avatar.typing { border-color: var(--crew-macaron-lavender); animation: crew-member-breathe 1.6s ease-in-out infinite; }
.crew-member-avatar.offline .crew-avatar { filter: grayscale(1); opacity: .45; }
.crew-member-presence { position: absolute; right: -1px; bottom: -1px; width: 9px; height: 9px; border-radius: 50%; background: var(--crew-macaron-mint); border: 2px solid var(--dsw-alias-bg-layer-1); box-sizing: content-box; }
.crew-member-avatar.current-user .crew-member-presence { background: var(--crew-macaron-blue); }
.crew-member-remove { position: absolute; top: -3px; right: -4px; z-index: 2; display: none; align-items: center; justify-content: center; width: 17px; height: 17px; padding: 0; border: 1px solid var(--dsw-alias-border-l2); border-radius: 50%; background: var(--dsw-alias-bg-base); color: var(--crew-macaron-pink); cursor: pointer; }
.crew-member-rail-item:hover .crew-member-remove, .crew-member-rail-item:focus-within .crew-member-remove { display: inline-flex; }
.crew-member-remove:hover { border-color: var(--crew-macaron-pink); background: color-mix(in srgb, var(--crew-macaron-pink) 22%, var(--dsw-alias-bg-base)); }
.crew-member-rescue { position: absolute; left: -4px; bottom: -3px; z-index: 2; display: none; align-items: center; justify-content: center; width: 17px; height: 17px; padding: 0; border: 1px solid var(--dsw-alias-border-l2); border-radius: 50%; background: var(--dsw-alias-bg-base); color: var(--crew-macaron-blue); cursor: pointer; }
.crew-member-rail-item:hover .crew-member-rescue, .crew-member-rail-item:focus-within .crew-member-rescue { display: inline-flex; }
.crew-member-rescue:hover { border-color: var(--crew-macaron-blue); background: color-mix(in srgb, var(--crew-macaron-blue) 22%, var(--dsw-alias-bg-base)); }
.crew-member-add-btn { flex: 0 0 38px; width: 38px; height: 38px; margin-top: 10px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 1.5px dashed var(--crew-macaron-blue); border-radius: 50%; background: color-mix(in srgb, var(--crew-macaron-blue) 14%, var(--dsw-alias-bg-base)); color: var(--crew-macaron-blue); cursor: pointer; transition: background .15s, border-color .15s; }
.crew-member-add-btn:hover { border-style: solid; background: color-mix(in srgb, var(--crew-macaron-blue) 25%, var(--dsw-alias-bg-base)); }
@keyframes crew-member-breathe { 0%, 100% { box-shadow: 0 0 0 2px color-mix(in srgb, var(--crew-macaron-lavender) 24%, transparent); } 50% { box-shadow: 0 0 0 4px color-mix(in srgb, var(--crew-macaron-lavender) 42%, transparent); } }

/* Chat header and messages: roomy, soft tinted bubbles with inline avatar/name header */
.crew-chat-head { padding: 12px 20px; gap: 10px; background: var(--dsw-alias-bg-base); }
.crew-chat-title { font-size: 15px; font-weight: 700; letter-spacing: .1px; }
.crew-chat-topic { font-size: 12px; }
.crew-chat-head-meta { gap: 6px; margin-top: 2px; }
.crew-workspace-chip { border-color: transparent; border-radius: 999px; padding: 2px 8px; background: color-mix(in srgb, var(--crew-macaron-blue) 13%, var(--dsw-alias-bg-layer-1)); }
.crew-workspace-chip svg { color: var(--crew-macaron-blue); }
.crew-messages { padding: 20px 24px 12px; gap: 16px; }
.crew-msg { width: 100%; max-width: 100%; gap: 0; align-items: flex-start; }
.crew-msg-body { flex: 1; min-width: 0; max-width: 100%; display: flex; flex-direction: column; align-items: flex-start; }
.crew-msg-meta { margin: 0 2px 6px; gap: 7px; min-height: 24px; font-size: 11.5px; }
.crew-msg-avatar { display: inline-flex; flex: none; margin-top: 0; }
.crew-msg-avatar .crew-avatar { border: 1px solid var(--dsw-alias-border-l1); box-sizing: border-box; }
.crew-msg-name { font-size: 12.5px; font-weight: 650; color: var(--dsw-alias-label-primary); }
.crew-msg-role { color: var(--dsw-alias-label-secondary); font-size: 10.5px; padding: 1px 7px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--crew-macaron-lavender) 32%, transparent); background: color-mix(in srgb, var(--crew-macaron-lavender) 14%, var(--dsw-alias-bg-layer-1)); line-height: 1.5; }
a.crew-msg-role:hover { border-color: var(--crew-macaron-blue); color: var(--dsw-alias-label-primary); }
.crew-msg-time { margin-left: 2px; font-size: 10.5px; color: var(--dsw-alias-label-secondary); }
.crew-msg-demo { font-size: 10px; color: var(--dsw-alias-label-secondary); border: 1px solid color-mix(in srgb, var(--crew-macaron-lemon) 60%, transparent); background: color-mix(in srgb, var(--crew-macaron-lemon) 20%, var(--dsw-alias-bg-layer-1)); border-radius: 999px; padding: 1px 6px; }
.crew-msg-user { flex-direction: row; justify-content: flex-end; }
.crew-msg-user .crew-msg-body { align-items: flex-end; }
.crew-msg-user .crew-msg-meta { flex-direction: row-reverse; justify-content: flex-start; }
.crew-msg-user .crew-msg-role { display: none; }
.crew-bubble { min-width: min(380px, 100%); max-width: 100%; padding: 11px 14px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--crew-macaron-blue) 42%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-blue) 9%, var(--dsw-alias-bg-layer-1)); font-size: 13px; line-height: 1.7; }
.crew-msg-user .crew-bubble { border-radius: 12px; border-color: color-mix(in srgb, var(--crew-macaron-peach) 58%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-peach) 16%, var(--dsw-alias-bg-layer-1)); }
.crew-event { gap: 6px; padding: 4px 11px; font-size: 11px; color: var(--dsw-alias-label-secondary); border: 1px solid color-mix(in srgb, var(--crew-macaron-blue) 32%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-blue) 8%, var(--dsw-alias-bg-layer-1)); }
.crew-event svg { color: var(--crew-macaron-blue); }
.crew-event.tone-brand { color: var(--dsw-alias-label-secondary); border-color: color-mix(in srgb, var(--crew-macaron-mint) 44%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-mint) 11%, var(--dsw-alias-bg-layer-1)); }
.crew-event.tone-brand svg { color: var(--crew-macaron-mint); }
.crew-event.tone-danger { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--crew-macaron-pink) 52%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-pink) 12%, var(--dsw-alias-bg-layer-1)); }
.crew-event.tone-danger svg { color: var(--crew-macaron-pink); }
.crew-status { margin-left: 32px; padding: 6px 11px; gap: 7px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--crew-macaron-lavender) 36%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-lavender) 9%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.crew-status svg { color: var(--crew-macaron-lavender); }
.crew-spinner { border-color: color-mix(in srgb, var(--crew-macaron-lavender) 32%, var(--dsw-alias-border-l1)); border-top-color: var(--crew-macaron-lavender); }
.crew-typing { margin-left: 32px; gap: 7px; }
.crew-typing-dots i { background: var(--crew-macaron-blue); }
.crew-hitl-card svg { color: var(--crew-macaron-lemon); }

/* Composer: soft rounded input card, macaron mention chips and send button */
.crew-composer { padding: 10px 20px 14px; gap: 8px; background: var(--dsw-alias-bg-base); }
.crew-mention-bar { gap: 6px; font-size: 11px; }
.crew-mention-chip { height: 25px; padding: 0 10px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--chip-color, var(--crew-macaron-blue)) 58%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--chip-color, var(--crew-macaron-blue)) 16%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); font-size: 11.5px; }
.crew-mention-chip:hover { border-color: var(--chip-color, var(--crew-macaron-blue)); background: color-mix(in srgb, var(--chip-color, var(--crew-macaron-blue)) 26%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); }
.crew-mention-chip.off { opacity: .55; }
.crew-composer-box { padding: 9px 9px 9px 14px; border-radius: 14px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent); }
.crew-composer-box:focus-within { border-color: var(--crew-macaron-blue); box-shadow: 0 0 0 3px color-mix(in srgb, var(--crew-macaron-blue) 24%, transparent); }
.crew-send { width: 36px; height: 36px; border-radius: 11px; background: var(--crew-macaron-blue); color: var(--dsw-alias-bg-base); }
.crew-send:hover { filter: brightness(1.03); }
.crew-send:disabled { opacity: .4; }

/* Right panel tabs: pastel distinguish task vs settings icons */
.crew-infotabs { gap: 4px; padding: 7px 9px 0; }
.crew-infotab { padding: 8px 11px 9px; border-radius: 9px 9px 0 0; font-weight: 600; }
.crew-infotab svg { color: var(--crew-macaron-peach); }
.crew-infotab:nth-child(2) svg { color: var(--crew-macaron-lavender); }
.crew-infotab.active { color: var(--dsw-alias-label-primary); border-bottom-color: var(--crew-macaron-blue); background: color-mix(in srgb, var(--crew-macaron-blue) 8%, transparent); }

/* Add-members modal launched from the member rail */
.crew-add-member-search { margin-bottom: 4px; }
.crew-add-member-list { display: flex; flex-direction: column; gap: 8px; max-height: 350px; overflow-y: auto; padding-right: 2px; }
.crew-add-member-row { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.crew-add-member-row.off { opacity: .65; }
.crew-add-member-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.crew-add-member-name { font-size: 12.5px; font-weight: 650; }
.crew-add-member-role { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.crew-add-member-empty { padding: 18px 8px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 12px; }

/* Skill tags + DSH skill-library / custom skill-pack manager */
.crew-skill-tag-editor { display: flex; flex-direction: column; }
.crew-skill-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-height: 30px; }
.crew-skill-tag { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px 4px 10px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--crew-macaron-blue) 45%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-blue) 14%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 1.3; }
.crew-skill-tag button { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 14px; line-height: 1; cursor: pointer; }
.crew-skill-tag button:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent); color: var(--dsw-alias-label-primary); }
.crew-skill-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.crew-skill-tabs { display: inline-flex; align-items: center; gap: 2px; padding: 3px; border-radius: 10px; background: var(--dsw-alias-bg-layer-2); }
.crew-skill-tab { display: inline-flex; align-items: center; gap: 5px; padding: 6px 10px; border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12px; cursor: pointer; }
.crew-skill-tab svg { color: var(--crew-macaron-blue); }
.crew-skill-tab.active { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-weight: 650; box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); }
.crew-skill-search { flex: 1; min-width: 190px; }
.crew-skill-layout { display: grid; grid-template-columns: minmax(250px, 340px) minmax(0, 1fr); gap: 12px; min-height: 420px; max-height: 58vh; }
.crew-skill-list { display: flex; flex-direction: column; gap: 6px; min-height: 0; overflow-y: auto; padding-right: 4px; }
.crew-skill-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 2px 4px; flex: none; }
.crew-skill-section-title { font-size: 12px; font-weight: 650; color: var(--dsw-alias-label-secondary); }
.crew-skill-row { display: flex; align-items: stretch; gap: 4px; flex: none; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.crew-skill-row.active { border-color: var(--crew-macaron-blue); background: color-mix(in srgb, var(--crew-macaron-blue) 8%, var(--dsw-alias-bg-layer-1)); }
.crew-skill-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; border: 0; background: transparent; text-align: left; cursor: pointer; color: var(--dsw-alias-label-primary); }
.crew-skill-row-top { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.crew-skill-row-name { font-size: 12.5px; font-weight: 650; word-break: break-word; }
.crew-skill-row-desc { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-secondary); }
.crew-skill-row-actions { display: flex; flex-direction: column; justify-content: center; gap: 4px; flex: none; padding: 4px 6px; }
.crew-skill-detail { display: flex; flex-direction: column; min-height: 220px; max-height: 100%; overflow-y: auto; padding: 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.crew-skill-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.crew-skill-detail-name { font-size: 13px; font-weight: 700; word-break: break-word; }
.crew-skill-content { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; line-height: 1.65; color: var(--dsw-alias-label-primary); }
.crew-skill-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 24px 14px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }
.crew-skill-detail.crew-skill-empty { border-style: dashed; }
.crew-skill-form { display: flex; flex-direction: column; gap: 10px; }
.crew-skill-form .crew-field { margin-top: 0; }

/* Quick-create modal: template chips, suggested tags, compact memory summary */
.crew-template-chips { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.crew-template-chip { appearance: none; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; padding: 6px 12px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 1.3; cursor: pointer; transition: border-color .12s ease, background .12s ease; }
.crew-template-chip:hover { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-1); }
.crew-template-chip.active { border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, var(--dsw-alias-bg-base)); font-weight: 650; }
.crew-template-chip:focus-visible, .crew-tag-suggestion:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.crew-tag-suggestions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 7px; }
.crew-tag-suggestion { appearance: none; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 999px; padding: 3px 9px; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.35; cursor: pointer; }
.crew-tag-suggestion:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); }
.crew-tag-suggestion:disabled { opacity: .5; cursor: default; }
.crew-memory-card { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-base); }
.crew-memory-card-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.crew-memory-usage { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px; font-size: 13px; line-height: 1.4; }
.crew-memory-usage strong { font-weight: 700; color: var(--dsw-alias-label-primary); }
.crew-memory-usage span { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.crew-memory-bar { height: 6px; border-radius: 999px; overflow: hidden; background: var(--dsw-alias-bg-layer-2); }
.crew-memory-bar-fill { height: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary); transition: width .16s ease; }
.crew-memory-bar-fill.over { background: var(--dsw-alias-state-error-primary); }

/* AI persona writing assistant: explicit button, preview card, apply/discard */
.crew-ai-assist { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }
.crew-ai-assist-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.crew-ai-btn { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 38%, var(--dsw-alias-border-l2)); }
.crew-ai-btn svg { color: var(--dsw-alias-brand-primary); }
.crew-ai-hint { line-height: 1.55; }
.crew-ai-preview { display: flex; flex-direction: column; gap: 10px; margin-top: 4px; padding: 12px; border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, var(--dsw-alias-border-l1)); border-radius: 12px; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-base)); }
.crew-ai-preview-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.crew-ai-preview-head strong { font-size: 12.5px; font-weight: 700; }
.crew-ai-preview-text { white-space: pre-wrap; word-break: break-word; font-size: 12.5px; line-height: 1.65; padding: 9px 10px; border-radius: 9px; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); max-height: 190px; overflow-y: auto; }
.crew-ai-preview-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.crew-ai-applied { font-size: 11.5px; color: var(--dsw-alias-label-secondary); line-height: 1.55; }

/* Project knowledge structured views: issues / plans / tasks */
.crew-structured-view { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.crew-view-hint { font-size: 13px; line-height: 1.65; color: var(--dsw-alias-label-secondary); padding: 8px 11px; border-radius: 9px; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); }
.crew-view-hint-row { display: flex; align-items: flex-start; gap: 10px; }
.crew-view-hint-row .crew-view-hint { flex: 1; min-width: 0; }
.crew-view-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex: none; flex-wrap: wrap; }
.crew-view-readme-btn { flex: none; margin-top: 5px; }
.crew-readme-pre { margin: 0; padding: 14px 16px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-base); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; line-height: 1.75; white-space: pre-wrap; word-break: break-word; color: var(--dsw-alias-label-primary); }
.crew-issue-list { display: flex; flex-direction: column; gap: 9px; }
.crew-issue-card { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 13px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-base); transition: border-color .12s ease, box-shadow .12s ease; }
.crew-issue-card:hover { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 42%, var(--dsw-alias-border-l1)); box-shadow: 0 4px 14px rgba(0,0,0,.06); }
.crew-issue-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.crew-issue-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.crew-issue-summary { appearance: none; border: none; padding: 0; background: transparent; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 700; line-height: 1.5; text-align: left; cursor: pointer; }
.crew-issue-summary:hover { color: var(--dsw-alias-brand-primary); text-decoration: underline; text-underline-offset: 2px; }
.crew-issue-status { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 650; white-space: nowrap; border: 1px solid transparent; }
.crew-issue-status.tone-success { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 13%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 32%, transparent); }
.crew-issue-status.tone-brand { color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, transparent); }
.crew-issue-status.tone-warn { color: var(--dsw-alias-state-warn-primary, #b7791f); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b7791f) 13%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #b7791f) 30%, transparent); }
.crew-issue-status.tone-danger { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 11%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent); }
.crew-issue-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.crew-issue-actions { flex: none; display: flex; align-items: center; gap: 5px; }
.crew-problem-progress-row { display: flex; align-items: center; justify-content: flex-start; gap: 8px; margin-top: 1px; flex-wrap: nowrap; min-width: 0; }
.crew-problem-bar { flex: 0 0 auto; min-width: 0; max-width: calc(100% - 76px); display: flex; align-items: center; justify-content: flex-start; gap: 4px; overflow-x: auto; padding-bottom: 1px; }
.crew-problem-seg { flex: 0 0 40px; width: 40px; min-width: 40px; height: 10px; border-radius: 4px; background: var(--dsw-alias-bg-layer-2); }
.crew-problem-seg.severity-blocker, .crew-problem-dot.severity-blocker { background: #dc2626; }
.crew-problem-seg.severity-critical, .crew-problem-dot.severity-critical { background: #f97316; }
.crew-problem-seg.severity-medium, .crew-problem-dot.severity-medium { background: #f59e0b; }
.crew-problem-seg.severity-low, .crew-problem-dot.severity-low { background: #fde047; }
.crew-problem-seg.is-done, .crew-problem-dot.is-done { background: #22c55e; }
.crew-problem-count { flex: none; font-size: 11.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.crew-problem-list { display: flex; flex-direction: column; gap: 5px; }
.crew-problem-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 9px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); }
.crew-problem-row-title { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 12.5px; line-height: 1.5; overflow-wrap: anywhere; }
.crew-problem-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--dsw-alias-bg-layer-2); }
.crew-problem-severity { flex: none; margin-left: auto; font-size: 11px; line-height: 1.5; padding: 1px 6px; border-radius: 999px; border: 1px solid transparent; }
.crew-problem-severity.sev-blocker { background: #fee2e2; color: #991b1b; border-color: #fca5a5; }
.crew-problem-severity.sev-critical { background: #ffedd5; color: #9a3412; border-color: #fdba74; }
.crew-problem-severity.sev-medium { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
.crew-problem-severity.sev-low { background: #fef9c3; color: #854d0e; border-color: #fde047; }

.crew-topology-scroll { overflow: auto; max-height: 560px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background-color: var(--dsw-alias-bg-base); background-image: radial-gradient(color-mix(in srgb, var(--dsw-alias-border-l2) 55%, transparent) 1px, transparent 1px); background-size: 16px 16px; }
.crew-topology-window .crew-topology-scroll { max-height: calc(100vh - 270px); min-height: 360px; }
.crew-topology { position: relative; min-width: 100%; }
.crew-topology-edges { position: absolute; inset: 0; pointer-events: none; overflow: visible; }
.crew-topology-edge { fill: none; stroke: color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, var(--dsw-alias-border-l2)); stroke-width: 1.6; }
.crew-topology-edge.depends { stroke: color-mix(in srgb, var(--dsw-alias-label-secondary) 55%, transparent); stroke-dasharray: 5 4; }
.crew-topology-edge.task { stroke: color-mix(in srgb, var(--dsw-alias-brand-primary) 50%, transparent); }
.crew-topology-node { position: absolute; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); box-shadow: 0 3px 12px rgba(0,0,0,.06); overflow: hidden; }
.crew-plan-node { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 42%, var(--dsw-alias-border-l2)); }
.crew-task-node { border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 32%, var(--dsw-alias-border-l2)); }
.crew-topology-node-main { appearance: none; width: 100%; height: 100%; border: none; padding: 10px 11px 9px; background: transparent; color: inherit; text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 5px; }
.crew-topology-node-main:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, transparent); }
.crew-topology-node-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.crew-topology-kind { font-size: 10px; font-weight: 800; letter-spacing: .08em; padding: 1px 5px; border-radius: 5px; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent); color: var(--dsw-alias-brand-primary); }
.crew-topology-kind.task { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); color: var(--dsw-alias-state-success-primary); }
.crew-topology-node-head small { font-size: 11px; color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
.crew-topology-state { margin-left: auto; font-size: 11px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.crew-topology-node-title { font-size: 13px; font-weight: 700; line-height: 1.4; color: var(--dsw-alias-label-primary); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.crew-topology-delete { position: absolute; right: 5px; bottom: 5px; opacity: .55; width: 22px; height: 22px; }
.crew-topology-delete:hover { opacity: 1; color: var(--dsw-alias-state-error-primary); }
.crew-plan-progress-line { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 11px; color: var(--dsw-alias-label-secondary); margin-top: auto; }
.crew-plan-progress-line strong { color: var(--dsw-alias-label-primary); font-size: 12px; }
.crew-progress-bar { height: 5px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); overflow: hidden; }
.crew-progress-bar > span { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--dsw-alias-brand-primary), color-mix(in srgb, var(--dsw-alias-brand-primary) 58%, #fff)); transition: width .18s ease; }
.crew-progress-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.crew-progress-row .crew-progress-bar { flex: 1; }

.crew-task-lanes { display: grid; grid-template-columns: repeat(4, minmax(190px, 1fr)); gap: 10px; overflow-x: auto; padding-bottom: 4px; align-items: stretch; }
.crew-task-lane { min-width: 0; display: flex; flex-direction: column; gap: 8px; padding: 9px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l1); background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 72%, var(--dsw-alias-bg-base)); }
.crew-task-lane:nth-child(1) { border-top: 3px solid color-mix(in srgb, var(--dsw-alias-label-secondary) 55%, var(--dsw-alias-border-l1)); }
.crew-task-lane:nth-child(2) { border-top: 3px solid var(--dsw-alias-brand-primary); }
.crew-task-lane:nth-child(3) { border-top: 3px solid var(--dsw-alias-state-warn-primary, #b7791f); }
.crew-task-lane:nth-child(4) { border-top: 3px solid var(--dsw-alias-state-success-primary); }
.crew-task-lane-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 14px; font-weight: 750; color: var(--dsw-alias-label-primary); padding: 1px 2px; }
.crew-task-lane-head small { min-width: 20px; text-align: center; padding: 1px 6px; border-radius: 999px; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); font-size: 12px; font-weight: 650; color: var(--dsw-alias-label-secondary); }
.crew-task-lane-body { display: flex; flex-direction: column; gap: 8px; min-height: 80px; }
.crew-task-lane-empty { padding: 20px 8px; text-align: center; font-size: 12px; color: var(--dsw-alias-label-secondary); border: 1px dashed var(--dsw-alias-border-l2); border-radius: 9px; }
.crew-task-card { display: flex; flex-direction: column; gap: 7px; padding: 10px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); box-shadow: 0 1px 4px rgba(0,0,0,.04); min-width: 0; }
.crew-task-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 5px; }
.crew-task-title { appearance: none; border: none; background: transparent; padding: 0; color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 700; line-height: 1.45; text-align: left; cursor: pointer; }
.crew-task-title:hover { color: var(--dsw-alias-brand-primary); text-decoration: underline; text-underline-offset: 2px; }
.crew-task-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; }
.crew-task-id { font-size: 11px; color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
.crew-task-issues { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.crew-task-issues > small { width: 100%; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.crew-task-issue-link, .crew-linkbtn { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border-radius: 6px; padding: 2px 6px; font-size: 11.5px; line-height: 1.4; cursor: pointer; text-align: left; }
.crew-task-issue-link:hover, .crew-linkbtn:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.crew-task-card-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 1px; }
.crew-select-sm { padding: 4px 6px; font-size: 12px; min-height: 0; flex: 1; min-width: 80px; }

.crew-detail-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.crew-detail-section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.crew-detail-label { font-size: 12px; font-weight: 700; color: var(--dsw-alias-label-secondary); letter-spacing: .01em; }
.crew-detail-row { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.crew-file-chips { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; }
.crew-file-chip { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 11.5px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; overflow-wrap: anywhere; }
.crew-fix-rounds { display: flex; flex-direction: column; gap: 8px; }
.crew-fix-round { display: flex; flex-direction: column; gap: 5px; padding: 10px 11px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); }
.crew-fix-round-head { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
.crew-fix-round-head small { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.crew-fix-result { margin-left: auto; font-size: 11.5px; font-weight: 650; padding: 1px 7px; border-radius: 999px; }
.crew-fix-result.is-pending { color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent); }
.crew-fix-result.is-passed { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); }
.crew-fix-result.is-failed { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 11%, transparent); }
.crew-fix-summary { font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-primary); white-space: pre-wrap; overflow-wrap: anywhere; }
.crew-plan-task-list { display: flex; flex-direction: column; gap: 6px; }
.crew-plan-task-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); }
.crew-task-progress-text { margin-left: auto; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.crew-check-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 5px; max-height: 170px; overflow: auto; padding: 6px; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); }
.crew-check-item { display: flex; align-items: center; gap: 6px; padding: 4px 5px; border-radius: 6px; font-size: 12px; line-height: 1.4; cursor: pointer; }
.crew-check-item:hover { background: var(--dsw-alias-bg-layer-2); }
.crew-check-item span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crew-check-item small { margin-left: auto; flex: none; color: var(--dsw-alias-label-secondary); font-size: 11px; }
/* collapsible project workspace list */
.crew-project-list.collapsed { width: 46px; padding: 6px 4px; align-items: center; gap: 8px; }
.crew-project-list-rail { display: flex; flex-direction: column; align-items: center; gap: 6px; padding-top: 2px; }
.crew-project-list-rail-count { font-size: 11px; color: var(--dsw-alias-label-secondary); line-height: 1; }
/* feature blocks */
.crew-feature-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.crew-feature-filters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.crew-feature-filter-chip { display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; }
.crew-feature-filter-chip:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
.crew-feature-filter-chip.active { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); font-weight: 600; }
.crew-feature-filter-chip.archive-toggle { margin-left: auto; }
.crew-feature-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 350px)); gap: 12px; align-items: stretch; }
.crew-feature-card { box-sizing: border-box; width: 100%; min-height: 200px; display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; border-radius: 14px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); text-align: left; cursor: pointer; transition: border-color .15s ease, box-shadow .15s ease; }
.crew-feature-card:not(.archived):hover { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, var(--dsw-alias-border-l2)); box-shadow: 0 4px 14px color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
.crew-feature-card:not(.archived):focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.crew-feature-card.archived { opacity: .78; border-style: dashed; cursor: default; }
.crew-feature-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.crew-feature-title { margin: 0; min-width: 0; flex: 1 1 auto; font-size: 15px; font-weight: 650; line-height: 1.45; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
.crew-feature-status { display: inline-flex; align-items: center; height: 21px; padding: 0 8px; border-radius: 999px; font-size: 11px; font-weight: 600; border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); }
.crew-feature-status { flex: none; }
.crew-feature-status.tone-success { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 11%, transparent); }
.crew-feature-status.tone-brand { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
.crew-feature-status.tone-warn { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 11%, transparent); }
.crew-feature-modules { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.crew-feature-module-tag { display: inline-flex; align-items: center; min-height: 22px; padding: 0 8px; box-sizing: border-box; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--crew-module-tone, var(--dsw-alias-brand-primary)) 30%, transparent); background: color-mix(in srgb, var(--crew-module-tone, var(--dsw-alias-brand-primary)) 11%, transparent); color: var(--crew-module-tone, var(--dsw-alias-brand-primary)); font-size: 11.5px; font-weight: 600; white-space: nowrap; }
.crew-feature-module-tag.tone-0 { --crew-module-tone: var(--dsw-alias-brand-primary); }
.crew-feature-module-tag.tone-1 { --crew-module-tone: var(--dsw-alias-state-success-primary); }
.crew-feature-module-tag.tone-2 { --crew-module-tone: var(--dsw-alias-state-warn-primary); }
.crew-feature-module-tag.tone-3 { --crew-module-tone: var(--dsw-alias-state-error-primary); }
.crew-feature-module-tag.tone-4 { --crew-module-tone: var(--dsw-alias-state-idle-primary); }
.crew-feature-module-empty { display: inline-flex; align-items: center; min-height: 22px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.crew-feature-summary { margin: 0; flex: 1 1 auto; min-height: 0; font-size: 12.5px; line-height: 1.65; color: var(--dsw-alias-label-secondary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; overflow-wrap: anywhere; }
.crew-decision-list { display: flex; flex-direction: column; gap: 10px; }
.crew-decision-card { --crew-decision-accent: #cbbba6; --crew-decision-card-bg: #f5f0e8; --crew-decision-body-bg: #fcfaf6; --crew-decision-border: #ddcfbd; --crew-decision-ink: #3b352d; display: flex; flex-direction: column; gap: 8px; max-height: 250px; overflow: hidden; padding: 14px 16px; border-radius: 13px; border: 1px solid var(--crew-decision-border); border-left: 4px solid var(--crew-decision-accent); background: var(--crew-decision-card-bg); color: var(--crew-decision-ink); }
.crew-decision-card.level-strict { --crew-decision-accent: #ef8f9b; --crew-decision-card-bg: #ffe0e3; --crew-decision-body-bg: #fff1f2; --crew-decision-border: #f2a9b2; --crew-decision-ink: #62212b; }
.crew-decision-card.level-standard { --crew-decision-accent: #e8c25b; --crew-decision-card-bg: #fff1c5; --crew-decision-body-bg: #fff9e2; --crew-decision-border: #ecd58d; --crew-decision-ink: #5b460d; }
.crew-decision-card.level-advisory { --crew-decision-accent: #80b5e8; --crew-decision-card-bg: #dcefff; --crew-decision-body-bg: #f0f8ff; --crew-decision-border: #a4ccf0; --crew-decision-ink: #1d4269; }
.crew-decision-card.inactive { opacity: .72; }
.crew-decision-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.crew-decision-title-wrap { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex: 1 1 220px; }
.crew-decision-id { flex: none; font-size: 11px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; color: color-mix(in srgb, var(--crew-decision-ink) 72%, transparent); }
.crew-decision-title { margin: 0; font-size: 14px; font-weight: 650; line-height: 1.45; }
.crew-decision-badges { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.crew-decision-level, .crew-decision-scope, .crew-decision-status { display: inline-flex; align-items: center; height: 21px; padding: 0 8px; border-radius: 999px; font-size: 11px; font-weight: 600; border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-base); }
.crew-decision-level.tone-danger, .crew-decision-status.tone-danger { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.crew-decision-level.tone-brand, .crew-decision-status.tone-brand { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent); }
.crew-decision-level.tone-warn, .crew-decision-status.tone-warn { color: var(--dsw-alias-state-warn-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 11%, transparent); }
.crew-decision-status.tone-success { color: var(--dsw-alias-state-success-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 11%, transparent); }
.crew-decision-card .crew-decision-title { color: var(--crew-decision-ink); }
.crew-decision-card .crew-decision-scope, .crew-decision-card .crew-decision-date { color: color-mix(in srgb, var(--crew-decision-ink) 72%, transparent); }
.crew-decision-card .crew-decision-level, .crew-decision-card .crew-decision-status, .crew-decision-card .crew-decision-scope { border-color: var(--crew-decision-border); background: color-mix(in srgb, var(--crew-decision-accent) 26%, #fff); color: var(--crew-decision-ink); }
.crew-decision-body { flex: 0 1 auto; min-height: 0; font-size: 12.5px; line-height: 1.7; color: var(--crew-decision-ink, var(--dsw-alias-label-primary)); white-space: pre-wrap; overflow-wrap: anywhere; padding: 10px 12px; border-radius: 9px; background: var(--crew-decision-body-bg, var(--dsw-alias-bg-base)); border: 1px solid var(--crew-decision-border, var(--dsw-alias-border-l1)); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; max-height: calc(1.7em * 3 + 22px); }
.crew-decision-body.empty { color: color-mix(in srgb, var(--crew-decision-ink, var(--dsw-alias-label-secondary)) 68%, transparent); }
.crew-decision-foot { flex: none; display: flex; align-items: center; gap: 6px; }
.crew-decision-file { flex: 1; min-width: 0; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; color: color-mix(in srgb, var(--crew-decision-ink) 72%, transparent); overflow-wrap: anywhere; }
.crew-decision-card .crew-btn { background: color-mix(in srgb, var(--crew-decision-accent) 18%, #fff); border-color: var(--crew-decision-border); color: var(--crew-decision-ink); }
.crew-decision-card .crew-btn:hover { background: color-mix(in srgb, var(--crew-decision-accent) 30%, #fff); }
.crew-decision-card .crew-btn-danger { color: #8c2637; border-color: #eab0b9; }
/* native conversation "项目" tab: the project knowledge block without the projects shell */
.crew-root.crew-conversation-project-root { height: auto; min-height: 100%; overflow: visible; }
.crew-root.crew-conversation-project-root > .crew-project-detail { flex: 0 0 auto; min-height: 0; overflow: visible; padding: 16px 22px 28px; }
.crew-conversation-project-toast { position: sticky; bottom: 16px; align-self: center; z-index: 5; margin: 8px 16px 14px; max-width: calc(100% - 32px); padding: 8px 14px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-size: 12px; box-shadow: 0 4px 16px color-mix(in srgb, var(--dsw-alias-label-secondary) 22%, transparent); overflow-wrap: anywhere; }
.crew-conversation-project-toast.error { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l2)); color: var(--dsw-alias-state-error-primary); }
/* group-chat live thinking/execution log (detailed mode) */
.crew-status.crew-status-live { display: flex; flex-direction: column; align-items: stretch; gap: 6px; width: min(760px, calc(100% - 32px)); max-width: calc(100% - 32px); padding: 8px 10px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--crew-macaron-lavender) 40%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-lavender) 10%, var(--dsw-alias-bg-layer-1)); }
.crew-status-live-head { display: flex; align-items: center; gap: 7px; font-size: 11.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.crew-live-log { display: flex; flex-direction: column; gap: 7px; max-height: 210px; overflow-y: auto; overscroll-behavior: contain; padding: 8px 10px; border-radius: 9px; border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2) 72%, transparent); background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 72%, var(--dsw-alias-bg-base)); scrollbar-width: thin; }
.crew-live-log-item { display: flex; align-items: flex-start; gap: 6px; min-width: 0; font-size: 11.5px; line-height: 1.65; }
.crew-live-log-label { flex: none; min-width: 30px; padding-top: 1px; font-size: 10.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.crew-live-log-text { min-width: 0; flex: 1 1 auto; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
.crew-live-log-item.reasoning .crew-live-log-text { color: var(--dsw-alias-label-secondary); }
.crew-live-log-item.text .crew-live-log-text { color: var(--dsw-alias-label-primary); }
.crew-live-log-item.tool { align-items: center; gap: 5px; flex-wrap: wrap; color: var(--dsw-alias-label-secondary); }
.crew-live-log-item.tool .crew-live-log-label { padding-top: 0; }
.crew-live-log-item.tool svg { flex: none; color: var(--crew-macaron-lavender); }
.crew-live-log-item.tool.done svg, .crew-live-log-item.tool.done .crew-live-log-state { color: var(--dsw-alias-state-success-primary); }
.crew-live-log-item.tool.error svg, .crew-live-log-item.tool.error .crew-live-log-state { color: var(--dsw-alias-state-error-primary); }
.crew-live-log-item.tool code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; color: var(--dsw-alias-label-primary); }
.crew-live-log-detail { min-width: 0; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.crew-live-log-state { margin-left: auto; flex: none; font-size: 10.5px; color: var(--dsw-alias-label-secondary); }
.crew-live-log-item.note .crew-live-log-text { color: var(--dsw-alias-label-secondary); }
/* completed assistant reply: thinking is collapsed by default, result stays visible */
.crew-msg-thinking { align-self: stretch; max-width: 100%; margin: 0 0 6px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.crew-msg-thinking > summary { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: 999px; border: 1px dashed color-mix(in srgb, var(--crew-macaron-lavender) 48%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--crew-macaron-lavender) 11%, var(--dsw-alias-bg-layer-1)); cursor: pointer; user-select: none; list-style: none; }
.crew-msg-thinking > summary::-webkit-details-marker { display: none; }
.crew-msg-thinking > summary::before { content: '▸'; font-size: 10px; line-height: 1; }
.crew-msg-thinking[open] > summary::before { content: '▾'; }
.crew-msg-thinking-text { margin: 6px 0 0; padding: 9px 11px; max-height: 220px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; border-radius: 9px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11.5px; line-height: 1.65; }
.crew-project-notes { margin-top: 10px; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-left: 3px solid var(--dsw-alias-brand-primary); border-radius: 9px; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-layer-1)); }
.crew-project-notes-label { font-size: 11.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); margin-bottom: 4px; }
.crew-project-notes-body { font-size: 12.5px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
.crew-organize-pre { margin: 0; padding: 11px 13px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-base); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 230px; overflow: auto; font-size: 12px; line-height: 1.7; }
.crew-organize-details { margin-top: 10px; }
.crew-organize-details > summary { cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-secondary); margin-bottom: 6px; }
.crew-msg-actions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; padding-left: 2px; opacity: .72; }
.crew-msg:hover .crew-msg-actions, .crew-msg:focus-within .crew-msg-actions { opacity: 1; }
.crew-msg-action { border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.4; padding: 2px 6px; border-radius: 6px; cursor: pointer; }
.crew-msg-action:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.crew-msg-action.active { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, var(--dsw-alias-bg-base)); }
.crew-msg-action.warn.active { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, var(--dsw-alias-border-l1)); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, var(--dsw-alias-bg-base)); }
.crew-quote-reply { display: flex; align-items: center; gap: 8px; margin: 0 2px 6px; padding: 5px 9px; border-left: 3px solid var(--dsw-alias-brand-primary); border-radius: 6px; background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-base)); font-size: 12px; }
.crew-quote-reply-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary); }
`;
