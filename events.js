// Entry point for admin.html: wires data-on<event>="handlerName" attributes to the `ui` handlers in app.js.
import {ui} from './app.js?v=7';

for (const eventName of ['click', 'change', 'input', 'submit']) {
  document.addEventListener(eventName, event => {
    const element = event.target.closest?.('[data-on' + eventName + ']');
    if (!element) return;
    const name = element.dataset['on' + eventName];
    const handler = ui[name];
    if (eventName === 'submit') event.preventDefault();
    if (typeof handler !== 'function') {
      console.error('Unknown UI handler:', name);
      return;
    }
    handler.call(element, event);
  });
}

// Offline support: network-first service worker so the dashboard opens without a connection.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
