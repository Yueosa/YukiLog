/** Load the subscription UI only when requested, preserving all entry points. */
export async function openSubscribeModal(options = {}) {
  const module = await import('./subscribe-modal.js');
  window.dispatchEvent(new CustomEvent('yukilog:subscribe-ready'));
  module.openSubscribeModal(options);
}
