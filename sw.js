// Service worker : permet d'installer l'app et de l'ouvrir sans connexion.
//
// Stratégie « réseau d'abord » : quand tu es connecté, tu reçois toujours la dernière
// version publiée sur GitHub ; sans connexion, c'est la copie gardée en cache qui s'ouvre.
// Les requêtes vers Ollama (localhost) ne sont jamais interceptées.

const VERSION = 'arbre-v1';
const FICHIERS = [
  './',
  './index.html',
  './ia.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FICHIERS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((cles) => Promise.all(cles.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return; // Ollama et autres sites : pas touché

  e.respondWith(
    fetch(req)
      .then((rep) => {
        if (rep.ok) {
          const copie = rep.clone();
          caches.open(VERSION).then((c) => c.put(req, copie));
        }
        return rep;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
  );
});
