/*
 * Service worker de El Colo (spec 006, plan §6). Solo avisos: sin caché offline (nunca sirve pantallas viejas).
 * JavaScript simple, sin dependencias. Lo prueban tests/sw/sw.test.ts en un `vm`.
 */
"use strict";

var ICON = "/icons/icon-192.png";

self.addEventListener("install", function () {
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});

/** Solo rutas de esta app: una url externa o "//otro" lleva a la principal. */
function sameOrigin(url) {
  var u = typeof url === "string" && url.charAt(0) === "/" && url.charAt(1) !== "/" ? url : "/";
  return new URL(u, self.location.origin).href;
}

function windows() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true });
}

/** RF-37, RF-41: enfoca una ventana de la app y la lleva a la url; si no hay, abre una. */
function openApp(url) {
  var target = sameOrigin(url);
  return windows().then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var w = list[i];
      if (typeof w.navigate === "function" && typeof w.focus === "function") {
        return w.focus().then(function (focused) {
          return (focused || w).navigate(target);
        });
      }
    }
    return self.clients.openWindow(target);
  });
}

function readPush(event) {
  try {
    return event.data ? event.data.json() : null;
  } catch {
    return null;
  }
}

/** RF-16: las pestañas abiertas actualizan la campana sin recargar. */
function tellWindows() {
  return windows().then(function (list) {
    list.forEach(function (w) {
      w.postMessage({ type: "notice" });
    });
  });
}

function show(title, body, url, actions, tag) {
  var options = {
    body: body,
    icon: ICON,
    badge: ICON,
    data: { url: url, actions: actions },
    actions: actions.map(function (a) {
      return { action: a.action, title: a.title };
    }),
  };
  if (tag) options.tag = tag; // un reintento que llega dos veces reemplaza en lugar de duplicar
  return self.registration.showNotification(title, options);
}

self.addEventListener("push", function (event) {
  var n = readPush(event);
  if (!n || typeof n.title !== "string") return;
  var actions = Array.isArray(n.actions) ? n.actions.slice(0, 2) : [];
  event.waitUntil(Promise.all([show(n.title, n.body || "", n.url || "/", actions, String(n.tag || n.id || "")), tellWindows()]));
});

/** RF-39: una acción directa. Si vale, muestra el resultado sin abrir la app; si no, abre la app donde corresponde. */
function runDirect(action, fallbackUrl) {
  return self.registration.pushManager
    .getSubscription()
    .then(function (sub) {
      return fetch("/api/notifications/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: action.token, endpoint: sub ? sub.endpoint : "" }),
      });
    })
    .then(function (res) {
      return res.ok ? res.json() : { done: false, url: fallbackUrl };
    })
    .then(function (out) {
      if (out && out.done === true) return show(out.title, out.body, out.url || "/", [], "");
      return openApp((out && out.url) || fallbackUrl);
    })
    .catch(function () {
      return openApp(fallbackUrl);
    });
}

self.addEventListener("notificationclick", function (event) {
  var data = event.notification.data || {};
  var url = data.url || "/";
  var actions = Array.isArray(data.actions) ? data.actions : [];
  event.notification.close();
  var chosen = null;
  for (var i = 0; i < actions.length; i++) if (actions[i].action === event.action) chosen = actions[i];
  if (chosen && chosen.mode === "direct") return event.waitUntil(runDirect(chosen, url));
  // RF-38: "Cancelar turno" (y toda acción "open") abre la app, nunca llama al servidor.
  event.waitUntil(openApp(chosen && chosen.mode === "open" ? chosen.url : url));
});

/*
 * El servicio de push cambió la suscripción: se vuelve a suscribir con las mismas opciones. La tarjeta de avisos
 * guarda la suscripción en el servidor cada vez que se abre la app (si el navegador no soporta este evento, igual).
 */
self.addEventListener("pushsubscriptionchange", function (event) {
  var old = event.oldSubscription;
  if (!old || !old.options) return;
  event.waitUntil(self.registration.pushManager.subscribe(old.options).catch(function () {}));
});
