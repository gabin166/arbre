/* Pont entre l'app d'habitudes (index.html) et l'arbre des objectifs (arbre.html).
 * Les deux pages sont dans le même APK : elles partagent le même stockage, donc l'IA de
 * l'arbre voit tes habitudes et peut modifier tes journées.
 * Ce fichier ajoute un onglet « Arbre » à la barre du bas de l'app d'habitudes, sans toucher
 * à son code. L'app enregistre ses données en quittant la page (pagehide) : rien n'est perdu.
 * À garder dans index.html, juste avant </body> : <script src="pont.js"></script>
 */
(function () {
  'use strict';
  function ajouterOnglet() {
    var nav = document.querySelector('nav.tabbar');
    if (!nav || nav.querySelector('[data-pont="arbre"]')) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-pont', 'arbre');
    b.setAttribute('aria-label', "Ouvrir l'arbre des objectifs et l'assistant IA");
    var ico = document.createElement('span');
    ico.className = 'tab-ico';
    ico.textContent = '△';
    b.appendChild(ico);
    b.appendChild(document.createTextNode('Arbre'));
    b.onclick = function () {
      location.replace('arbre.html');
    };
    nav.appendChild(b);
  }
  // React peut redessiner la barre : on remet l'onglet s'il disparaît
  new MutationObserver(ajouterOnglet).observe(document.documentElement, { childList: true, subtree: true });
  ajouterOnglet();
  // Page restaurée depuis le cache du navigateur : on la recharge pour relire les changements faits par l'IA
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) location.reload();
  });
})();
