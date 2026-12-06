/* ===== Assistant IA local pour l'Arbre des objectifs =====
 *
 * L'IA tourne sur le Xiaomi 14 grâce à Ollama, dans Termux (http://localhost:11434) : rien ne part sur Internet.
 * Les devoirs Pronote viennent du hub, dans Termux aussi (http://localhost:8765).
 *
 * Ce fichier ne modifie pas le code de l'application. Il lit et écrit les mêmes
 * données (nodes, cats) en passant par les fonctions de l'app (newNode, saveNow,
 * render, basculerFait…), exactement comme si tu cliquais toi-même.
 *
 * L'IA ne fait que PROPOSER : chaque action attend ton clic sur « Valider ».
 * Les réglages (modèle, taille du contexte…) se changent dans l'onglet Réglages.
 */
(function () {
  'use strict';
  if (window.assistantIA) return; // déjà chargé

  // ===================== Réglages =====================
  var DEFAUTS = {
    URL_OLLAMA: 'http://localhost:11434', // Ollama, dans Termux sur le Xiaomi 14
    URL_HUB: 'http://localhost:8765', // hub Pronote, dans Termux aussi
    MOTEUR: 'auto', // 'auto' : l'IA en ligne (Groq, via le hub) si une clé est enregistrée, sinon celle du téléphone ; 'local' : toujours le téléphone
    MODELE: 'qwen3.5:4b', // bon compromis sur téléphone ; essaie 'qwen3.5:9b' si tu acceptes d'attendre
    MODELE_EMBEDDINGS: 'embeddinggemma',
    PRENOM: 'Gabriel',
    CONTEXTE: 8192, // mémoire de travail du modèle, en tokens
    BUDGET_ARBRE: 1500, // au-delà, l'IA ne reçoit que les branches utiles à la demande (en tokens)
    TEMPERATURE: 0.4, // 0 = toujours la même réponse, 1 = plus créatif
    REFLEXION: false, // true = réfléchit avant de répondre (plus lent) ; null = ne rien envoyer
    GARDER_EN_MEMOIRE: '30m', // le modèle reste chargé 30 min : les questions suivantes partent plus vite
    DELAI_MAX_MS: 300000,
    MESSAGES_GARDES: 8,
    QUESTIONS: 'jour', // questions pour mieux te connaître : 'jour', '3jours', 'semaine' ou 'jamais'
    JOURNEE_DEBUT: '07:00', // créneaux libres cherchés entre ces deux heures
    JOURNEE_FIN: '22:30',
    TRAJET_MIN: 30, // trajet avant le premier cours et après le dernier
    SOUVENIRS_MAX: 150, // au-delà, les plus anciens souvenirs partent
    REV_PETITE: 60, // temps total de révision (min) pour une petite interro…
    REV_DS: 180, // … pour un DS sur un chapitre…
    REV_GROS: 360, // … pour un gros examen (bac blanc, plusieurs chapitres)
    REV_FIN_VEILLE: '21:00', // la veille d'une évaluation, la révision finit avant cette heure
  };
  var CONFIG = Object.assign({}, DEFAUTS, lireJSON('ia-config', {}));

  function lire(cle, def) {
    try {
      var v = localStorage.getItem(cle);
      return v === null ? def : v;
    } catch (e) {
      return def;
    }
  }
  function ecrire(cle, v) {
    try {
      localStorage.setItem(cle, v);
    } catch (e) {
      /* stockage indisponible */
    }
  }
  function lireJSON(cle, def) {
    try {
      var v = localStorage.getItem(cle);
      return v ? JSON.parse(v) : def;
    } catch (e) {
      return def;
    }
  }
  function enregistrerConfig() {
    var diff = {};
    Object.keys(DEFAUTS).forEach(function (k) {
      if (CONFIG[k] !== DEFAUTS[k]) diff[k] = CONFIG[k];
    });
    ecrire('ia-config', JSON.stringify(diff));
  }
  function echapper(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  var P = CONFIG.PRENOM;

  // ===================== Profil et mode d'emploi (relus à chaque question) =====================
  var PROFIL_DEFAUT = [
    '# Qui je suis',
    '- Prénom : Gabriel',
    '- Lycéen en Première générale à Cherbourg-en-Cotentin',
    '- Spécialités : mathématiques, physique-chimie, SVT',
    '- Je code en HTML/CSS/JS, React et Python',
    '',
    '# Mes grands objectifs',
    '- Objectif de vie : dépasser la condition humaine, tout comprendre, et pour cela vivre très longtemps',
    "- Deuxième objectif : ouvrir une école qui formerait l'élite du monde futur à redresser le monde",
    "- Ambition professionnelle : devenir chercheur, avec un intérêt fort pour la sécurité de l'IA",
    '',
    '# Ce qui me motive / ce qui me bloque',
    "- Je suis heureux quand je comprends les choses et que j'avance",
    "- Ma grande frustration : ne pas comprendre ce qui m'entoure",
    "- Ma plus grande peur : une vie banale où je n'accomplis rien",
    '- (À compléter : ce qui me fait procrastiner, mes points faibles)',
    '',
    '# Mes contraintes',
    '- (À compléter : emploi du temps du lycée, heures où je suis le plus efficace, temps disponible par jour)',
    '',
    '# Comment je veux que tu me parles',
    '- En français, court et direct',
    '- Des plans d\'action concrets, même pour des objectifs démesurés',
  ].join('\n');

  var GUIDE_DEFAUT = [
    "# Comment fonctionne l'application",
    "- Chaque boîte est un objectif. Ses sous-objectifs (branches noires) sont TOUS requis pour qu'il soit fait (ET), sauf entre deux « alternatives », où un seul suffit (OU).",
    '- Un objectif peut avoir plusieurs parents. L\'étage 1 est en haut ; un sous-objectif est toujours plus bas que ses parents.',
    '- Un objectif ajouté avec « + Objectif » arrive LIBRE (sans parent ni sous-objectif) : il faut ensuite le rattacher à une branche.',
    '- Un objectif qui a des sous-objectifs est fait automatiquement quand ils le sont.',
    "- Type : terminal (se fait une fois), récurrent (une habitude : « fait aujourd'hui » se remet à zéro chaque jour), cumulatif (un compteur jusqu'à une cible). Sans type : forme normale.",
    '- Importance : peu important, important, essentiel. Elle sert à classer « Cette semaine ».',
    "- Date limite : seulement pour ce qui a une fin, jamais pour un récurrent.",
    "- « Ne dépend pas que de moi » : résultat incertain (jury, réponse de quelqu'un). Exclu de « Cette semaine », jamais compté en retard.",
    '- « Cette semaine » : 7 objectifs au maximum, uniquement des objectifs sans sous-objectif, qui dépendent de moi et ne sont pas faits. La limite oblige à choisir.',
    "- Autres liens : « Alimente » = aide sans être obligatoire ; « Alternative » = l'un ou l'autre suffit ; « À faire d'abord » = ordre.",
    '',
    '# Bonnes pratiques',
    "- L'arbre a tendance à grossir sans fin : avant d'ajouter des sous-objectifs, vérifie qu'ils sont vraiment requis. Ce qui aide sans être requis se relie avec « Alimente ».",
    '- Préfère des objectifs du bas concrets, faisables en une séance.',
    "- Pour planifier, pars des objectifs actionnables, des dates limites et de l'importance.",
  ].join('\n');

  // Questions posées une à une, au rythme choisi dans Réglages (voir « Questions pour mieux te connaître »).
  // Les plus utiles pour planifier viennent en premier.
  var BANQUE_QUESTIONS = [
    { id: 'rythme-heures', q: 'À quelles heures de la journée es-tu le plus efficace ?' },
    { id: 'rythme-temps', q: 'Combien de temps peux-tu consacrer à tes objectifs un jour de cours ? Et un jour sans cours ?' },
    { id: 'rythme-pris', q: 'Quels moments de ta semaine sont déjà pris (sport, activités, trajets) ?' },
    { id: 'bloc-procrastination', q: "Qu'est-ce qui te fait procrastiner, concrètement ? Donne un exemple récent." },
    { id: 'priorites-annee', q: 'Quels sont tes 3 objectifs les plus importants pour cette année ?' },
    { id: 'methode-marche', q: 'Quelle méthode de travail a déjà marché pour toi ? Laquelle a échoué ?' },
    { id: 'bloc-aide', q: "Quand tu n'avances plus, tu préfères que je te pousse, que je te propose une étape plus petite, ou qu'on cherche pourquoi ?" },
    { id: 'rythme-sommeil', q: 'À quelle heure te couches-tu et te lèves-tu, en général ?' },
    { id: 'bloc-abandon', q: "Quand tu abandonnes un objectif, c'est en général pour quelle raison ?" },
    { id: 'bloc-distraction', q: "Qu'est-ce qui te déconcentre le plus quand tu travailles ?" },
    { id: 'methode-apprendre', q: "Comment apprends-tu le mieux : en lisant, en faisant des exercices, en expliquant à quelqu'un, en regardant des vidéos ?" },
    { id: 'methode-focus', q: 'Tu avances mieux sur une seule chose à fond, ou sur plusieurs en parallèle ?' },
    { id: 'force-points', q: 'Quels sont tes deux plus grands points forts ?' },
    { id: 'force-faible', q: 'Quel point faible te freine le plus en ce moment ?' },
    { id: 'avenir-trimestre', q: 'Dans quelle matière ou compétence veux-tu le plus progresser ce trimestre ?' },
    { id: 'motiv-fierte', q: "Quelle est la dernière fois où tu as été fier de toi ? Qu'avais-tu fait ?" },
    { id: 'motiv-energie', q: "Qu'est-ce qui te donne de l'énergie, et qu'est-ce qui t'en enlève ?" },
    { id: 'motiv-semaine', q: 'À quoi ressemblerait une semaine parfaitement réussie pour toi ?' },
    { id: 'motiv-comprendre', q: '« Tout comprendre » : concrètement, par quoi veux-tu commencer ?' },
    { id: 'motiv-un-seul', q: 'Si tu ne pouvais garder qu\'un seul de tes objectifs, lequel garderais-tu, et pourquoi ?' },
    { id: 'methode-temoin', q: "Est-ce que tu tiens mieux un objectif quand quelqu'un d'autre est au courant ?" },
    { id: 'avenir-etudes', q: 'Quelles études vises-tu après le bac ?' },
    { id: 'avenir-ete', q: "Qu'aimerais-tu avoir appris d'ici l'été ?" },
    { id: 'avenir-horizons', q: 'Où veux-tu en être dans un an ? Et dans cinq ans ?' },
  ];

  var profil = lire('ia-profil', PROFIL_DEFAUT);
  var guide = lire('ia-guide-app', GUIDE_DEFAUT);

  // ===================== Client Ollama =====================
  function erreurIA(message, conseil) {
    var e = new Error(message);
    e.conseil = conseil || '';
    return e;
  }

  async function appeler(chemin, corps, opts) {
    opts = opts || {};
    var ctrl = new AbortController();
    var minuteur = setTimeout(function () {
      ctrl.abort();
    }, opts.delai || CONFIG.DELAI_MAX_MS);
    var rep;
    try {
      rep = await fetch(CONFIG.URL_OLLAMA + chemin, {
        method: opts.methode || 'POST',
        headers: corps ? { 'Content-Type': 'application/json' } : undefined,
        body: corps ? JSON.stringify(corps) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      if (e && e.name === 'AbortError') {
        throw erreurIA("L'IA a mis trop de temps à répondre.", 'Essaie un modèle plus petit (qwen3.5:4b) ou ferme les programmes gourmands.');
      }
      if (window.Capacitor) {
        throw erreurIA(
          'Impossible de joindre Ollama.',
          "Dans Termux, lance « bash ~/hub-pronote/demarrer.sh ». Si ça ne change rien, l'APK bloque peut-être les connexions locales : ajoute le réglage réseau décrit dans INSTALLER-DANS-L-APK.md, puis reconstruis l'APK."
        );
      }
      throw erreurIA(
        'Impossible de joindre Ollama.',
        "L'IA tourne sur le Xiaomi 14 : utilise l'app sur ce téléphone. Dans Termux, lance « bash ~/hub-pronote/demarrer.sh », et vérifie que l'adresse " +
          location.origin +
          " a bien été autorisée par installer.sh (ton pseudo GitHub)."
      );
    } finally {
      clearTimeout(minuteur);
    }
    if (!rep.ok) {
      var detail = '';
      try {
        detail = (await rep.json()).error || '';
      } catch (e) {
        /* pas de JSON */
      }
      var modele = corps && corps.model;
      if (rep.status === 403) {
        throw erreurIA('Ollama refuse la connexion (403).', 'Relance « bash ~/hub-pronote/installer.sh » dans Termux et tape ton pseudo GitHub, pour autoriser ' + location.origin + '.');
      }
      if (rep.status === 404 && modele) throw erreurIA('Modèle introuvable : ' + modele, 'Dans Termux : ollama pull ' + modele);
      if (/think/i.test(detail)) {
        throw erreurIA('Ce modèle ne gère pas le réglage « réflexion ».', 'Dans Réglages, choisis « Réflexion : ne rien envoyer ».');
      }
      throw erreurIA('Erreur Ollama ' + rep.status + ' : ' + detail, "Regarde la section Dépannage du mode d'emploi.");
    }
    return rep.json();
  }

  function estInstalle(noms, nom) {
    return noms.some(function (n) {
      return n === nom || n === nom + ':latest';
    });
  }

  async function verifierOllama() {
    var rep = await appeler('/api/tags', null, { methode: 'GET', delai: 5000 });
    var noms = (rep.models || []).map(function (m) {
      return m.name;
    });
    var manquants = [CONFIG.MODELE, CONFIG.MODELE_EMBEDDINGS].filter(function (m) {
      return !estInstalle(noms, m);
    });
    return { ok: manquants.length === 0, manquants: manquants };
  }

  // ---------- IA en ligne (Groq) : le hub relaie, la clé reste dans Termux ----------
  var etatEnLigne = null; // réponse du hub à /api/ia/etat : { cle, modeles, aujourdhui… }
  function enLigneActif(opts) {
    return CONFIG.MOTEUR !== 'local' && !(opts && opts.moteur === 'local') && !!(etatEnLigne && etatEnLigne.cle);
  }
  var CONSEILS_EN_LIGNE = {
    LIMITE: "La limite gratuite se recharge au fil de la journée. En attendant, tu peux utiliser l'IA du téléphone (lente).",
    HORS_LIGNE: "Sans Internet, seule l'IA du téléphone marche (lente).",
    CLE_REFUSEE: 'Sur http://localhost:8765, efface la clé puis colles-en une nouvelle.',
    PAS_DE_CLE: "Ajoute ta clé Groq sur http://localhost:8765, ou utilise l'IA du téléphone (lente).",
  };
  async function appelerEnLigne(corps) {
    var ctrl = new AbortController();
    var minuteur = setTimeout(function () {
      ctrl.abort();
    }, 120000);
    var rep;
    try {
      rep = await fetch(CONFIG.URL_HUB + '/api/ia/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps), signal: ctrl.signal });
    } catch (e) {
      var err =
        e && e.name === 'AbortError'
          ? erreurIA("L'IA en ligne met trop de temps à répondre.", 'Réessaie dans un instant.')
          : erreurIA('Impossible de joindre le hub.', 'Dans Termux, lance « bash ~/hub-pronote/demarrer.sh ».');
      err.repli = true;
      throw err;
    } finally {
      clearTimeout(minuteur);
    }
    var json = await rep.json().catch(function () {
      return {};
    });
    if (!rep.ok) {
      var x = erreurIA(json.erreur || 'Erreur du hub ' + rep.status, CONSEILS_EN_LIGNE[json.code] || '');
      x.repli = json.code !== 'CLE_REFUSEE';
      if (json.code === 'PAS_DE_CLE') etatEnLigne = { cle: false };
      throw x;
    }
    return json;
  }

  async function discuter(messages, outils, opts) {
    var corps = {
      model: CONFIG.MODELE,
      messages: messages,
      stream: false,
      options: { num_ctx: Number(CONFIG.CONTEXTE), temperature: Number(CONFIG.TEMPERATURE) },
    };
    if (outils && outils.length) corps.tools = outils;
    if (CONFIG.REFLEXION !== null) corps.think = CONFIG.REFLEXION;
    if (CONFIG.GARDER_EN_MEMOIRE) corps.keep_alive = CONFIG.GARDER_EN_MEMOIRE;
    if (enLigneActif(opts)) {
      var r = await appelerEnLigne(corps);
      if (r.moteur && r.moteur.aujourdhui && etatEnLigne) etatEnLigne.aujourdhui = r.moteur.aujourdhui;
      return { message: r.message || { role: 'assistant', content: '' }, contextePlein: false, moteur: (r.moteur && r.moteur.modele) || 'en ligne' };
    }
    var rep = await appeler('/api/chat', corps);
    var lus = rep.prompt_eval_count || 0;
    return { message: rep.message || { role: 'assistant', content: '' }, contextePlein: lus >= Number(CONFIG.CONTEXTE) * 0.95, moteur: CONFIG.MODELE };
  }

  async function vectoriser(textes) {
    // reste sur le téléphone (petit modèle) ; sans réponse rapide, la mémoire cherche par mots-clés
    var rep = await appeler('/api/embed', { model: CONFIG.MODELE_EMBEDDINGS, input: textes }, { delai: 20000 });
    return rep.embeddings;
  }

  // ===================== Accès aux données de l'app =====================
  function noeuds() {
    return window.nodes || [];
  }
  function fait(n) {
    try {
      return typeof window.estFait === 'function' ? !!window.estFait(n) : !!n.faitLe;
    } catch (e) {
      return !!n.faitLe;
    }
  }
  function nomCategorie(id) {
    var c = (window.cats || []).filter(function (x) {
      return x.id === id;
    })[0];
    return c ? c.name : null;
  }
  function enregistrerEtRedessiner() {
    if (typeof window.saveNow === 'function') window.saveNow();
    else if (typeof window.save === 'function') window.save();
    if (typeof window.render === 'function') window.render();
  }

  var NOMS_TYPES = { terminal: 'terminal', recurrent: 'récurrent', cumulatif: 'cumulatif' };
  var NOMS_IMP = { 1: 'peu important', 2: 'important', 3: 'essentiel' };

  // ===================== L'arbre en texte, avec des références courtes =====================
  // Les petits modèles recopient bien « N12 » et mal un identifiant comme « mfx3k2ab9 ».
  // Ordre : parcours en profondeur depuis chaque racine, donc chaque objectif apparaît
  // juste après son parent principal.
  function preparerArbre() {
    var liste = noeuds();
    var parId = Object.create(null);
    liste.forEach(function (n) {
      parId[n.id] = n;
    });
    var parentsValides = function (n) {
      return (n.parents || []).filter(function (p) {
        return parId[p];
      });
    };
    var enfantsPrincipaux = Object.create(null);
    var aDesEnfants = Object.create(null);
    liste.forEach(function (n) {
      var ps = parentsValides(n);
      ps.forEach(function (p) {
        aDesEnfants[p] = true;
      });
      if (ps.length) (enfantsPrincipaux[ps[0]] = enfantsPrincipaux[ps[0]] || []).push(n);
    });
    var ordre = [];
    var vus = Object.create(null);
    function visiter(n) {
      if (vus[n.id]) return;
      vus[n.id] = 1;
      ordre.push(n);
      (enfantsPrincipaux[n.id] || []).forEach(visiter);
    }
    liste.forEach(function (n) {
      if (!parentsValides(n).length) visiter(n);
    });
    liste.forEach(visiter); // éléments pris dans une boucle

    var refVersId = Object.create(null);
    var idVersRef = Object.create(null);
    ordre.forEach(function (n, i) {
      refVersId['N' + (i + 1)] = n.id;
      idVersRef[n.id] = 'N' + (i + 1);
    });
    var R = function (id) {
      return idVersRef[id];
    };

    var lignes = ordre.map(function (n) {
      var ps = parentsValides(n).map(R);
      var libre = !ps.length && !aDesEnfants[n.id];
      var morceaux = [R(n.id), ps.length ? '← ' + ps.join(', ') : libre ? 'LIBRE' : 'racine', n.title];
      var r = [];
      if (n.otype) r.push(NOMS_TYPES[n.otype] || n.otype);
      if (n.otype === 'cumulatif' && n.rep) r.push(n.rep.cur + '/' + n.rep.tgt);
      if (n.imp) r.push(NOMS_IMP[n.imp]);
      if (n.deadline) r.push('date limite ' + n.deadline);
      var c = n.cat && nomCategorie(n.cat);
      if (c) r.push('catégorie ' + c);
      if (n.ext) r.push('ne dépend pas que de moi');
      if (n.semaine) r.push('dans cette semaine');
      (n.deps || []).forEach(function (d) {
        if (idVersRef[d]) r.push('après ' + R(d));
      });
      (n.rels || []).forEach(function (l) {
        if (!idVersRef[l.to]) return;
        if (l.t === 'alimente') r.push('alimente ' + R(l.to));
        if (l.t === 'alternatif') r.push('alternative à ' + R(l.to));
      });
      if (fait(n)) r.push('FAIT');
      return morceaux.join(' · ') + (r.length ? ' · ' + r.join(', ') : '');
    });

    var ligneDe = Object.create(null);
    ordre.forEach(function (n, i) {
      ligneDe[n.id] = lignes[i];
    });

    return {
      texte: lignes.length ? lignes.join('\n') : '(arbre vide)',
      ligneDe: ligneDe,
      refVersId: refVersId,
      idVersRef: idVersRef,
      parId: parId,
      ordre: ordre,
      aDesEnfants: aDesEnfants,
      parentsValides: parentsValides,
      enfantsPrincipaux: enfantsPrincipaux,
      devoirs: Object.create(null), // devoirs Pronote à ranger, ajoutés au moment d'envoyer (D1, D2…)
    };
  }

  function resoudre(arbre, valeur) {
    if (valeur == null) return null;
    var m = String(valeur).match(/N?\s*(\d+)/i);
    return m ? arbre.refVersId['N' + m[1]] || null : null;
  }

  // Vrai si `cible` est `depart` lui-même ou l'un de ses ancêtres (tous les parents, pas seulement le principal)
  function estAncetreOuSoi(arbre, cible, depart) {
    var pile = [depart];
    var vus = Object.create(null);
    while (pile.length) {
      var id = pile.pop();
      if (id === cible) return true;
      if (vus[id]) continue;
      vus[id] = 1;
      var n = arbre.parId[id];
      if (n) arbre.parentsValides(n).forEach(function (p) {
        pile.push(p);
      });
    }
    return false;
  }

  function cheminTexte(n, arbre) {
    var bouts = [n.title];
    var cur = n;
    for (var i = 0; i < 3; i++) {
      var p = arbre.parentsValides(cur)[0];
      if (!p) break;
      cur = arbre.parId[p];
      bouts.unshift(cur.title);
    }
    return bouts.join(' > ');
  }

  // ===================== Les actions que l'IA peut proposer =====================
  function sansAccents(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .trim();
  }
  function normType(t) {
    if (t == null || t === '') return null;
    var s = sansAccents(t);
    return ['terminal', 'recurrent', 'cumulatif'].indexOf(s) >= 0 ? s : undefined;
  }
  function normImp(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number' && v >= 1 && v <= 3) return Math.round(v);
    var s = sansAccents(v);
    if (/^[123]$/.test(s)) return Number(s);
    if (s.indexOf('peu') === 0) return 1;
    if (s === 'important') return 2;
    if (s === 'essentiel') return 3;
    return undefined;
  }
  function idCategorie(nom) {
    var s = sansAccents(nom);
    var c = (window.cats || []).filter(function (x) {
      return sansAccents(x.name) === s;
    })[0];
    return c ? c.id : undefined;
  }
  function dateValide(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d))) return false;
    var t = new Date(d + 'T12:00:00');
    return !isNaN(t) && t.toISOString().slice(0, 10) === d;
  }
  function listeSous(a) {
    var brut = a.sous_objectifs;
    if (typeof brut === 'string') {
      try {
        brut = JSON.parse(brut);
      } catch (e) {
        brut = [];
      }
    }
    return (Array.isArray(brut) ? brut : [])
      .map(function (s) {
        return typeof s === 'string' ? { titre: s } : s;
      })
      .filter(function (s) {
        return s && s.titre && String(s.titre).trim();
      });
  }
  function creerNoeud(titre, parentId, type) {
    var n = window.newNode(String(titre).trim().slice(0, 120), parentId || null);
    var t = normType(type);
    if (t) {
      n.otype = t;
      if (t === 'cumulatif') n.rep = { cur: 0, tgt: 5 };
    }
    window.nodes.push(n);
    // la catégorie vient du parent, comme quand tu relies à la main (le parent existe déjà dans l'index de l'app)
    if (parentId && typeof window.heriterDuParent === 'function') window.heriterDuParent(n);
    return n;
  }
  function trouver(id) {
    return (
      noeuds().filter(function (n) {
        return n.id === id;
      })[0] || null
    );
  }

  var RAISON = { type: 'string', description: 'Une phrase courte qui explique ton choix' };
  function REF(q) {
    return { type: 'string', description: 'Référence de ' + q + " telle qu'écrite dans l'arbre, par exemple N12" };
  }
  var TYPE = { type: 'string', enum: ['terminal', 'récurrent', 'cumulatif'], description: "Type de l'objectif (facultatif)" };

  var CATALOGUE = [
    {
      nom: 'ajouter_sous_objectif',
      description: 'Ajoute un sous-objectif (ou une action concrète) sous un objectif existant. Il devient REQUIS pour que le parent soit fait.',
      proprietes: { titre: { type: 'string', description: 'Titre court' }, parent: REF("l'objectif parent"), type: TYPE, raison: RAISON },
      obligatoires: ['titre', 'parent'],
      references: ['parent'],
      libelle: function (a, t) {
        return 'Ajouter « ' + a.titre + ' » sous « ' + t(a.parent) + ' »';
      },
      verifier: function (a) {
        return a.type && normType(a.type) === undefined ? 'Type inconnu : ' + a.type : null;
      },
      executer: function (a, ids) {
        creerNoeud(a.titre, ids.parent, a.type);
      },
    },
    {
      nom: 'decomposer',
      description: "Décompose un objectif en 2 à 6 sous-objectifs requis, concrets et sans chevauchement.",
      proprietes: {
        parent: REF("l'objectif à décomposer"),
        sous_objectifs: {
          type: 'array',
          description: 'Les sous-objectifs, du premier à faire au dernier',
          items: { type: 'object', properties: { titre: { type: 'string' }, type: TYPE }, required: ['titre'] },
        },
        raison: RAISON,
      },
      obligatoires: ['parent', 'sous_objectifs'],
      references: ['parent'],
      libelle: function (a, t) {
        return 'Décomposer « ' + t(a.parent) + ' » en ' + listeSous(a).length + ' sous-objectifs';
      },
      verifier: function (a) {
        return listeSous(a).length ? null : 'Aucun sous-objectif lisible';
      },
      executer: function (a, ids) {
        listeSous(a).forEach(function (s) {
          creerNoeud(s.titre, ids.parent, s.type);
        });
      },
    },
    {
      nom: 'creer_objectif',
      description: "Crée un nouvel objectif tout en haut de l'arbre (sans parent).",
      proprietes: { titre: { type: 'string', description: "Titre de l'objectif" }, type: TYPE, raison: RAISON },
      obligatoires: ['titre'],
      references: [],
      libelle: function (a) {
        return "Créer l'objectif « " + a.titre + ' »';
      },
      executer: function (a) {
        creerNoeud(a.titre, null, a.type);
      },
    },
    {
      nom: 'rattacher',
      description: "Range un objectif (souvent un objectif LIBRE) sous un parent. Un objectif peut avoir plusieurs parents.",
      proprietes: { element: REF("l'objectif à ranger"), parent: REF('son nouveau parent'), raison: RAISON },
      obligatoires: ['element', 'parent'],
      references: ['element', 'parent'],
      libelle: function (a, t) {
        return 'Ranger « ' + t(a.element) + ' » sous « ' + t(a.parent) + ' »';
      },
      verifier: function (a, ids, arbre) {
        var n = arbre.parId[ids.element];
        if ((n.parents || []).indexOf(ids.parent) >= 0) return 'Déjà rangé sous cet objectif.';
        if (estAncetreOuSoi(arbre, ids.element, ids.parent)) return 'Impossible : il se retrouverait sous lui-même ou sous un de ses sous-objectifs.';
        return null;
      },
      executer: function (a, ids) {
        var n = trouver(ids.element);
        var p = trouver(ids.parent);
        n.parents = n.parents || [];
        n.parents.push(ids.parent);
        if (p) p.collapsed = false;
        if (typeof window.heriterDuParent === 'function') window.heriterDuParent(n);
      },
    },
    {
      nom: 'renommer',
      description: "Reformule le titre d'un objectif pour le rendre plus clair ou plus concret.",
      proprietes: { element: REF("l'objectif"), nouveau_titre: { type: 'string' }, raison: RAISON },
      obligatoires: ['element', 'nouveau_titre'],
      references: ['element'],
      libelle: function (a, t) {
        return 'Renommer « ' + t(a.element) + ' » en « ' + a.nouveau_titre + ' »';
      },
      executer: function (a, ids) {
        trouver(ids.element).title = String(a.nouveau_titre).trim().slice(0, 120);
      },
    },
    {
      nom: 'marquer_fait',
      description: "Marque un objectif comme fait quand il dit l'avoir fini.",
      proprietes: { element: REF("l'objectif fini"), raison: RAISON },
      obligatoires: ['element'],
      references: ['element'],
      libelle: function (a, t) {
        return 'Marquer « ' + t(a.element) + ' » comme fait';
      },
      verifier: function (a, ids, arbre) {
        return fait(arbre.parId[ids.element]) ? 'Déjà fait.' : null;
      },
      // Mêmes règles que le bouton « Fait » de l'app (basculerFait), sans rouvrir son panneau
      executer: function (a, ids) {
        var n = trouver(ids.element);
        if (fait(n)) return;
        if (n.otype === 'cumulatif' && n.rep && n.rep.tgt > 0) n.rep.cur = n.rep.tgt;
        n.faitLe = typeof window.aujourdhui === 'function' ? window.aujourdhui() : new Date().toISOString().slice(0, 10);
        n.semaine = false;
      },
    },
    {
      nom: 'regler',
      description: "Règle les paramètres d'un objectif : type, importance, date limite, catégorie, « ne dépend pas que de moi ».",
      proprietes: {
        element: REF("l'objectif"),
        type: TYPE,
        importance: { type: 'string', enum: ['peu important', 'important', 'essentiel'] },
        date_limite: { type: 'string', description: 'Au format AAAA-MM-JJ' },
        categorie: { type: 'string', description: 'Nom exact d\'une catégorie existante' },
        ne_depend_pas_de_moi: { type: 'boolean' },
        raison: RAISON,
      },
      obligatoires: ['element'],
      references: ['element'],
      libelle: function (a, t) {
        var r = [];
        if (a.type) r.push('type ' + a.type);
        if (a.importance != null) r.push(NOMS_IMP[normImp(a.importance)] || a.importance);
        if (a.date_limite) r.push('date limite ' + String(a.date_limite).split('-').reverse().join('/'));
        if (a.categorie) r.push('catégorie ' + a.categorie);
        if (a.ne_depend_pas_de_moi === true) r.push('ne dépend pas que de toi');
        if (a.ne_depend_pas_de_moi === false) r.push('dépend de toi');
        return 'Régler « ' + t(a.element) + ' » : ' + r.join(', ');
      },
      verifier: function (a, ids, arbre) {
        var n = arbre.parId[ids.element];
        var champs = ['type', 'importance', 'date_limite', 'categorie', 'ne_depend_pas_de_moi'].filter(function (k) {
          return a[k] != null && a[k] !== '';
        });
        if (!champs.length) return 'Aucun réglage à appliquer.';
        if (a.type && normType(a.type) === undefined) return 'Type inconnu : ' + a.type;
        if (a.importance != null && a.importance !== '' && normImp(a.importance) === undefined) return 'Importance inconnue : ' + a.importance;
        if (a.date_limite && !dateValide(a.date_limite)) return 'Date invalide : ' + a.date_limite + ' (format AAAA-MM-JJ)';
        var typeFinal = a.type ? normType(a.type) : n.otype;
        if (a.date_limite && typeFinal === 'recurrent') return "Une habitude (récurrent) n'a pas de date limite.";
        if (a.categorie && idCategorie(a.categorie) === undefined) return 'Catégorie inconnue : ' + a.categorie;
        return null;
      },
      executer: function (a, ids) {
        var n = trouver(ids.element);
        if (a.type) {
          n.otype = normType(a.type);
          if (n.otype === 'cumulatif') {
            if (!n.rep || !(n.rep.tgt > 0)) n.rep = { cur: 0, tgt: 5 };
          } else n.rep = null;
          if (n.otype === 'recurrent') n.deadline = null;
        }
        if (a.importance != null && a.importance !== '') n.imp = normImp(a.importance);
        if (a.date_limite) n.deadline = a.date_limite;
        if (a.categorie) n.cat = idCategorie(a.categorie);
        if (typeof a.ne_depend_pas_de_moi === 'boolean') {
          n.ext = a.ne_depend_pas_de_moi;
          if (n.ext) n.semaine = false;
        }
      },
    },
    {
      nom: 'ajouter_a_la_semaine',
      description: "Ajoute un objectif à « Cette semaine » (7 places au maximum, objectifs sans sous-objectif, qui dépendent de lui et ne sont pas faits).",
      proprietes: { element: REF("l'objectif"), raison: RAISON },
      obligatoires: ['element'],
      references: ['element'],
      libelle: function (a, t) {
        return 'Mettre « ' + t(a.element) + ' » dans Cette semaine';
      },
      verifier: function (a, ids, arbre) {
        var n = arbre.parId[ids.element];
        if (n.semaine) return 'Déjà dans Cette semaine.';
        if (arbre.aDesEnfants[n.id]) return 'Il a des sous-objectifs : choisis plutôt un de ceux-là.';
        if (n.ext) return 'Il ne dépend pas que de toi.';
        if (fait(n)) return 'Déjà fait.';
        if (typeof window.placeDansLaSemaine === 'function' && !window.placeDansLaSemaine()) return 'Cette semaine est pleine (7 objectifs).';
        return null;
      },
      executer: function (a, ids) {
        trouver(ids.element).semaine = true;
      },
    },
    {
      nom: 'lier',
      description:
        "Crée un lien entre deux objectifs : « alimente » (element aide cible sans être requis), « alternative » (l'un ou l'autre suffit), « avant » (element doit être fait avant cible).",
      proprietes: {
        element: REF('le premier objectif'),
        cible: REF('le second objectif'),
        lien: { type: 'string', enum: ['alimente', 'alternative', 'avant'] },
        raison: RAISON,
      },
      obligatoires: ['element', 'cible', 'lien'],
      references: ['element', 'cible'],
      libelle: function (a, t) {
        if (a.lien === 'alimente') return '« ' + t(a.element) + ' » alimente « ' + t(a.cible) + ' »';
        if (a.lien === 'alternative') return '« ' + t(a.element) + ' » et « ' + t(a.cible) + ' » deviennent des alternatives';
        return 'Faire « ' + t(a.element) + ' » avant « ' + t(a.cible) + ' »';
      },
      verifier: function (a, ids) {
        if (ids.element === ids.cible) return 'Un objectif ne peut pas être lié à lui-même.';
        if (['alimente', 'alternative', 'avant'].indexOf(a.lien) < 0) return 'Lien inconnu : ' + a.lien;
        if (a.lien === 'avant' && typeof window.wouldCycle === 'function' && window.wouldCycle(ids.cible, ids.element)) {
          return "Impossible : les deux objectifs s'attendraient l'un l'autre.";
        }
        return null;
      },
      executer: function (a, ids) {
        var src = trouver(ids.element);
        var dst = trouver(ids.cible);
        if (a.lien === 'avant') {
          dst.deps = dst.deps || [];
          if (dst.deps.indexOf(src.id) < 0) dst.deps.push(src.id);
          return;
        }
        var t = a.lien === 'alimente' ? 'alimente' : 'alternatif';
        src.rels = src.rels || [];
        if (!src.rels.some(function (r) {
          return r.t === t && r.to === dst.id;
        })) src.rels.push({ t: t, to: dst.id });
      },
    },
    {
      nom: 'importer_devoir',
      devoir: true, // n'est proposé à l'IA que s'il y a des devoirs Pronote à ranger
      description: "Range un devoir Pronote (D1, D2…) dans l'arbre, sous l'objectif le plus précis qui lui correspond. Sa date limite est reprise de Pronote.",
      proprietes: {
        devoir: { type: 'string', description: 'Référence du devoir, par exemple D1' },
        parent: REF("l'objectif sous lequel le ranger"),
        titre: { type: 'string', description: 'Titre court et concret (facultatif, sinon il est fabriqué à partir de Pronote)' },
        raison: RAISON,
      },
      obligatoires: ['devoir', 'parent'],
      references: ['parent'],
      libelle: function (a, t, p) {
        var d = p && p.devoir;
        return 'Ranger le devoir « ' + (a.titre || (d ? titreDevoir(d) : a.devoir)) + ' » sous « ' + t(a.parent) + ' »' + (d ? ', pour le ' + jourCourt(d.pourLe) : '');
      },
      verifier: function (a, ids, arbre, p) {
        if (!p || !p.devoir) return 'Devoir inconnu : ' + a.devoir;
        if (devoirDejaTraite(p.devoir.id)) return 'Ce devoir est déjà rangé dans ton arbre.';
        return null;
      },
      executer: function (a, ids, p) {
        creerNoeudDevoir(p.devoir, ids.parent, a.titre);
      },
    },
    {
      nom: 'proposer_ajout_profil',
      description: "Propose d'ajouter à son profil un fait durable appris dans la discussion (préférence, contrainte, objectif).",
      proprietes: { fait: { type: 'string', description: 'Le fait, en une phrase' }, raison: RAISON },
      obligatoires: ['fait'],
      references: [],
      libelle: function (a) {
        return 'Ajouter à ton profil : « ' + a.fait + ' »';
      },
      executer: function (a) {
        ajouterAuProfil(a.fait);
      },
    },
    // ---------- Journées (app d'habitudes) : proposés seulement quand une journée est montrée ----------
    {
      nom: 'placer_tache',
      journee: true,
      description:
        "Réserve un créneau dans une journée pour une tâche (devoir, révision, étape d'un objectif…). Donne le moment souhaité : le code trouve l'heure exacte dans les créneaux libres.",
      proprietes: {
        jour: { type: 'string', description: "« aujourd'hui », « demain », un jour de la semaine ou AAAA-MM-JJ" },
        titre: { type: 'string', description: 'Ce qu\'il va faire, court et concret' },
        duree: { type: 'integer', description: 'Durée estimée en minutes (15 à 240), pour un élève moyen : l\'app la corrige avec son rythme réel' },
        matiere: { type: 'string', description: 'Matière, si c\'est du travail scolaire (pour apprendre son rythme par matière)' },
        moment: { type: 'string', enum: ['au plus tôt', 'matin', 'midi', 'après-midi', 'soir'], description: 'Moment souhaité' },
        heure: { type: 'string', description: 'Heure précise HH:MM, seulement si ' + P + ' l\'a demandée' },
        objectif: REF("l'objectif de l'arbre que la tâche fait avancer (facultatif)"),
        raison: RAISON,
      },
      obligatoires: ['jour', 'titre', 'duree'],
      references: ['objectif'],
      libelle: function (a, t, p) {
        var quand = p && p.date ? ' ' + J.nomJour(p.date) : '';
        var h = p && p.creneau && p.creneau.debut ? ', ' + p.creneau.debut + '–' + p.creneau.fin : '';
        var aj = p && p.ajuste && p.ajuste.facteur !== 1 ? ' (' + p.ajuste.brute + ' min estimées → ' + p.ajuste.duree + ' à ton rythme)' : '';
        return 'Placer « ' + a.titre + ' »' + quand + h + aj;
      },
      verifier: function (a, ids, arbre, p) {
        if (!habitudesDispo()) return "Ouvre l'arbre depuis l'app d'habitudes pour modifier tes journées.";
        if (!p || !p.date) return 'Jour inconnu : ' + a.jour;
        var duree = Math.round(Number(a.duree));
        if (!(duree >= 15 && duree <= 240)) return 'Durée hors limites (15 à 240 min) : ' + a.duree;
        if (!p.creneau || p.creneau.erreur) return (p.creneau && p.creneau.erreur) || 'Aucun créneau trouvé.';
        var c = conflits(p.date, p.creneau.debut, p.ajuste ? p.ajuste.duree : duree);
        return c.length ? "Ce créneau n'est plus libre : " + c[0] : null;
      },
      executer: function (a, ids, p) {
        var aj = p.ajuste || { duree: Math.round(Number(a.duree)), brute: Math.round(Number(a.duree)) };
        var r = J.ajouter(J.lire(), p.date, { nom: a.titre, debut: p.creneau.debut, duree: aj.duree, estime: aj.brute, matiere: a.matiere ? joliMatiere(a.matiere) : undefined, noeudId: ids.objectif });
        ecrireHabitudes(r.donnees);
      },
    },
    {
      nom: 'deplacer_bloc',
      journee: true,
      description: "Change l'heure de début d'un bloc (B1, B2…) pour ce jour-là seulement. Son planning habituel ne change pas.",
      proprietes: { bloc: { type: 'string', description: 'Référence du bloc, par exemple B2' }, heure: { type: 'string', description: 'Nouvelle heure de début, HH:MM' }, raison: RAISON },
      obligatoires: ['bloc', 'heure'],
      references: [],
      libelle: function (a, t, p) {
        var b = p && p.bloc;
        return b ? 'Déplacer « ' + b.nom + ' » (' + J.nomJour(b.date) + ') de ' + b.debut + ' à ' + a.heure : 'Déplacer ' + a.bloc;
      },
      verifier: function (a, ids, arbre, p) {
        if (!p || !p.bloc) return 'Bloc inconnu : ' + a.bloc;
        if (!J.heureValide(a.heure)) return 'Heure invalide : ' + a.heure + ' (format HH:MM)';
        var b = blocActuel(p.bloc);
        if (!b) return "Ce bloc n'existe plus dans cette journée.";
        var c = conflits(p.bloc.date, a.heure, b.duree, b.id);
        return c.length ? 'Ça chevaucherait ' + c[0] + '.' : null;
      },
      executer: function (a, ids, p) {
        ecrireHabitudes(J.deplacer(J.lire(), p.bloc.date, p.bloc.id, a.heure));
      },
    },
    {
      nom: 'changer_duree',
      journee: true,
      description: "Change la durée d'un bloc (B1, B2…) pour ce jour-là seulement.",
      proprietes: { bloc: { type: 'string', description: 'Référence du bloc, par exemple B2' }, minutes: { type: 'integer', description: 'Nouvelle durée en minutes (15 à 600)' }, raison: RAISON },
      obligatoires: ['bloc', 'minutes'],
      references: [],
      libelle: function (a, t, p) {
        var b = p && p.bloc;
        return b ? 'Passer « ' + b.nom + ' » (' + J.nomJour(b.date) + ') de ' + b.duree + ' à ' + a.minutes + ' min' : 'Changer la durée de ' + a.bloc;
      },
      verifier: function (a, ids, arbre, p) {
        if (!p || !p.bloc) return 'Bloc inconnu : ' + a.bloc;
        var m = Math.round(Number(a.minutes));
        if (!(m >= 15 && m <= 600)) return 'Durée hors limites (15 à 600 min) : ' + a.minutes;
        var b = blocActuel(p.bloc);
        if (!b) return "Ce bloc n'existe plus dans cette journée.";
        var c = conflits(p.bloc.date, b.debut, m, b.id);
        return c.length ? 'Ça chevaucherait ' + c[0] + '.' : null;
      },
      executer: function (a, ids, p) {
        ecrireHabitudes(J.changerDuree(J.lire(), p.bloc.date, p.bloc.id, a.minutes));
      },
    },
    {
      nom: 'retirer_bloc',
      journee: true,
      description: 'Retire un bloc (B1, B2…) de cette journée seulement. Un groupe d\'habitudes reste dans son planning habituel les autres jours.',
      proprietes: { bloc: { type: 'string', description: 'Référence du bloc, par exemple B2' }, raison: RAISON },
      obligatoires: ['bloc'],
      references: [],
      libelle: function (a, t, p) {
        var b = p && p.bloc;
        return b ? 'Retirer « ' + b.nom + ' » (' + b.debut + ') de la journée du ' + J.nomJour(b.date) + (b.sorte === 'bloc' ? '' : ' (ton planning habituel ne change pas)') : 'Retirer ' + a.bloc;
      },
      verifier: function (a, ids, arbre, p) {
        if (!p || !p.bloc) return 'Bloc inconnu : ' + a.bloc;
        return blocActuel(p.bloc) ? null : "Ce bloc n'existe plus dans cette journée.";
      },
      executer: function (a, ids, p) {
        ecrireHabitudes(J.retirer(J.lire(), p.bloc.date, p.bloc.id));
      },
    },
    // ---------- Révisions : proposé dès que l'app d'habitudes est là ----------
    {
      nom: 'planifier_revision',
      revision: true,
      description:
        "Planifie les révisions d'une évaluation (E1, E2… ou une nouvelle) : le code calcule le temps total selon la taille, étale les séances (apprendre tôt, se tester plusieurs fois, court auto-test la veille) et trouve les créneaux libres. Remplace les séances déjà prévues pour cette évaluation.",
      proprietes: {
        evaluation: { type: 'string', description: 'Référence E1, E2… si elle est dans la liste ; sinon laisse vide et donne matiere, date et titre' },
        matiere: { type: 'string', description: 'Matière (seulement pour une évaluation absente de la liste)' },
        date: { type: 'string', description: "Date de l'évaluation, AAAA-MM-JJ (seulement pour une évaluation absente de la liste)" },
        titre: { type: 'string', description: 'Sur quoi elle porte, court (seulement pour une évaluation absente de la liste)' },
        taille: { type: 'string', enum: ['petite', 'ds', 'gros'], description: 'petite = interro, QCM ; ds = contrôle sur un chapitre ; gros = bac blanc, examen, plusieurs chapitres' },
        minutes: { type: 'integer', description: 'Temps total de révision en minutes, seulement si ' + P + ' le demande' },
        raison: RAISON,
      },
      obligatoires: ['taille'],
      references: [],
      libelle: function (a, t, p) {
        var ev = p && p.ev;
        if (!ev) return 'Planifier des révisions';
        var pl = p.plan && !p.plan.erreur ? ' : ' + p.plan.seances.length + ' séance' + (p.plan.seances.length > 1 ? 's' : '') + ', ' + dureeTexte(p.plan.total - p.plan.manque) : '';
        return 'Réviser ' + ev.matiere + ' (' + titreCourt(ev) + ', ' + J.nomJour(ev.date) + ', ' + TAILLES[ev.taille].nom + ')' + pl;
      },
      verifier: function (a, ids, arbre, p) {
        if (!habitudesDispo()) return "Ouvre l'arbre depuis l'app d'habitudes pour planifier tes révisions.";
        if (!TAILLES[a.taille]) return 'Taille inconnue : ' + a.taille + ' (petite, ds ou gros)';
        if (!p || !p.ev) return p && p.evErreur ? p.evErreur : 'Évaluation inconnue : ' + (a.evaluation || a.matiere || '?');
        if (!p.plan || p.plan.erreur) return (p.plan && p.plan.erreur) || 'Aucun plan.';
        if (!p.plan.seances.length) return 'Aucun créneau libre avant l\'évaluation.';
        return null;
      },
      executer: function (a, ids, p) {
        appliquerPlanRevision(p.ev, p.plan);
      },
    },
    // ---------- Mémoire : l'IA écrit seule ses souvenirs (tu peux les effacer dans Réglages) ----------
    {
      nom: 'retenir',
      auto: true,
      description:
        "Note dans ta mémoire quelque chose d'utile pour vos prochaines discussions : une décision, un engagement, une difficulté, une préférence du moment. Une phrase courte, au passé. S'enregistre tout de suite.",
      proprietes: { souvenir: { type: 'string', description: 'Le souvenir, en une phrase' } },
      obligatoires: ['souvenir'],
      references: [],
      libelle: function (a) {
        return 'Retenu : « ' + a.souvenir + ' »';
      },
      executer: function (a) {
        ajouterSouvenir(a.souvenir, 'ia');
      },
    },
    {
      nom: 'corriger_souvenir',
      auto: true,
      description: 'Corrige un souvenir (M1, M2…) devenu faux ou dépassé. S\'enregistre tout de suite.',
      proprietes: { souvenir: { type: 'string', description: 'Référence du souvenir, par exemple M2' }, texte: { type: 'string', description: 'Le souvenir corrigé, en une phrase' } },
      obligatoires: ['souvenir', 'texte'],
      references: [],
      libelle: function (a) {
        return 'Souvenir corrigé : « ' + a.texte + ' »';
      },
      verifier: function (a, ids, arbre, p) {
        return p && p.souvenirId ? null : 'Souvenir inconnu : ' + a.souvenir;
      },
      executer: function (a, ids, p) {
        if (!modifierSouvenir(p.souvenirId, a.texte)) throw new Error("Ce souvenir n'existe plus.");
      },
    },
    {
      nom: 'oublier_souvenir',
      description: 'Propose d\'effacer un souvenir (M1, M2…) inutile ou faux.',
      proprietes: { souvenir: { type: 'string', description: 'Référence du souvenir, par exemple M2' }, raison: RAISON },
      obligatoires: ['souvenir'],
      references: [],
      libelle: function (a, t, p) {
        return 'Oublier le souvenir « ' + ((p && p.souvenirTexte) || a.souvenir) + ' »';
      },
      verifier: function (a, ids, arbre, p) {
        return p && p.souvenirId ? null : 'Souvenir inconnu : ' + a.souvenir;
      },
      executer: function (a, ids, p) {
        supprimerSouvenir(p.souvenirId);
      },
    },
  ];
  // Ce que l'IA apprend va dans une section à part du profil, pour ne pas se mélanger
  // avec « Comment je veux que tu me parles » (qui est la dernière section au départ).
  var TITRE_APPRIS = "# Ce que l'IA a appris sur moi";
  function ajouterAuProfil(fait) {
    var ligne = '- ' + String(fait).trim();
    var t = profil.replace(/\s+$/, '');
    var i = t.indexOf(TITRE_APPRIS);
    if (i < 0) t += '\n\n' + TITRE_APPRIS + '\n' + ligne;
    else {
      var j = t.indexOf('\n#', i + TITRE_APPRIS.length);
      t = j < 0 ? t + '\n' + ligne : t.slice(0, j).replace(/\s+$/, '') + '\n' + ligne + '\n' + t.slice(j);
    }
    profil = t + '\n';
    ecrire('ia-profil', profil);
  }

  var PAR_NOM = Object.create(null);
  CATALOGUE.forEach(function (o) {
    PAR_NOM[o.nom] = o;
  });

  function outils(avecDevoirs, avecJournee, avecRevision) {
    return CATALOGUE.filter(function (o) {
      return (!o.devoir || avecDevoirs) && (!o.journee || avecJournee) && (!o.revision || avecRevision);
    }).map(function (o) {
      return {
        type: 'function',
        function: { name: o.nom, description: o.description, parameters: { type: 'object', properties: o.proprietes, required: o.obligatoires } },
      };
    });
  }

  function normaliser(appel, arbre) {
    var nom = appel && appel.function && appel.function.name;
    var args = (appel && appel.function && appel.function.arguments) || {};
    if (typeof args === 'string') {
      try {
        args = JSON.parse(args);
      } catch (e) {
        args = {};
      }
    }
    var base = { nom: nom, args: args, ids: {}, libelle: nom || 'Action inconnue', raison: args.raison || '', erreur: null };
    var o = PAR_NOM[nom];
    if (!o) return Object.assign(base, { erreur: 'Action inconnue : ' + nom });
    for (var i = 0; i < o.obligatoires.length; i++) {
      var v = args[o.obligatoires[i]];
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) return Object.assign(base, { erreur: 'Information manquante : ' + o.obligatoires[i] });
    }
    var ids = {};
    for (var j = 0; j < o.references.length; j++) {
      var champ = o.references[j];
      if (args[champ] == null || args[champ] === '') continue;
      var id = resoudre(arbre, args[champ]);
      if (!id) return Object.assign(base, { erreur: 'Référence inconnue : ' + args[champ] });
      ids[champ] = id;
    }
    var titreDe = function (ref) {
      var id2 = resoudre(arbre, ref);
      return id2 && arbre.parId[id2] ? arbre.parId[id2].title : String(ref);
    };
    // Un devoir Pronote est retrouvé tout de suite et gardé dans la proposition :
    // les références D1, D2… peuvent changer d'un message à l'autre.
    var extra = {};
    if (o.devoir) {
      var m = String(args.devoir || '').match(/D?\s*(\d+)/i);
      extra.devoir = (m && arbre.devoirs && arbre.devoirs['D' + m[1]]) || null;
    }
    // Pareil pour les blocs (B1…) et les souvenirs (M1…) ; le créneau d'une tâche est calculé
    // tout de suite par le code, pour que tu voies l'heure exacte avant de valider.
    if (o.journee) {
      if (args.bloc != null) {
        var mb = String(args.bloc).match(/B?\s*(\d+)/i);
        extra.bloc = (mb && arbre.blocs && arbre.blocs['B' + mb[1]]) || null;
      }
      if (o.nom === 'placer_tache') {
        extra.date = resoudreJour(args.jour);
        var duree = Math.round(Number(args.duree));
        if (duree >= 15 && duree <= 240) extra.ajuste = ajusterDuree(duree, args.matiere);
        if (extra.date && habitudesDispo() && extra.ajuste) extra.creneau = creneauPour(extra.date, extra.ajuste.duree, args.moment, args.heure);
      }
    }
    // Une évaluation (E1…) est retrouvée tout de suite ; le plan est calculé par le code, pour
    // que tu voies chaque séance avant de valider.
    if (o.revision && J) {
      var me = String(args.evaluation || '').match(/E?\s*(\d+)/i);
      var ev = me && arbre.evals ? arbre.evals['E' + me[1]] : null;
      if (!ev && args.matiere && args.date) {
        if (!dateValide(args.date)) extra.evErreur = 'Date invalide : ' + args.date + ' (format AAAA-MM-JJ)';
        else {
          var mat = joliMatiere(args.matiere);
          var cle = cleEval(mat, args.date);
          ev = evaluationsAVenir().filter(function (x) {
            return x.cle === cle;
          })[0] || { cle: cle, matiere: mat, date: args.date, titre: String(args.titre || 'Évaluation').slice(0, 70), source: 'ia' };
        }
      }
      if (ev && TAILLES[args.taille]) {
        extra.ev = Object.assign({}, ev, { taille: args.taille });
        extra.plan = planRevision(extra.ev, { minutes: args.minutes });
      }
    }
    if (o.nom === 'corriger_souvenir' || o.nom === 'oublier_souvenir') {
      var ms = String(args.souvenir || '').match(/M?\s*(\d+)/i);
      extra.souvenirId = (ms && arbre.souvenirs && arbre.souvenirs['M' + ms[1]]) || null;
      var sv = lireMemoire().filter(function (x) {
        return x.id === extra.souvenirId;
      })[0];
      extra.souvenirTexte = sv ? sv.texte : null;
    }
    var erreur = o.verifier ? o.verifier(args, ids, arbre, extra) : null;
    return Object.assign(base, extra, { ids: ids, libelle: o.libelle(args, titreDe, extra), erreur: erreur });
  }

  // Exécute une proposition validée, après avoir revérifié sur l'arbre ACTUEL
  // (il a pu changer depuis que l'IA a fait sa proposition).
  function executer(p) {
    var o = PAR_NOM[p.nom];
    if (!o) throw new Error('Action inconnue');
    if (p.erreur) throw new Error(p.erreur);
    var arbre = preparerArbre();
    Object.keys(p.ids).forEach(function (k) {
      if (!arbre.parId[p.ids[k]]) throw new Error("Un objectif visé n'existe plus.");
    });
    var v = o.verifier ? o.verifier(p.args, p.ids, arbre, p) : null;
    if (v) throw new Error(v);
    o.executer(p.args, p.ids, p);
    enregistrerEtRedessiner();
  }

  // ===================== Le prompt système =====================
  // Ordre étudié pour aller vite sur téléphone : la partie qui ne change jamais (règles, profil,
  // mode d'emploi) vient en premier. Ollama garde en mémoire le calcul de ce début de texte
  // d'une question à l'autre ; seul ce qui suit (date, devoirs, arbre) est recalculé.
  // Le prompt est en deux parties. La partie fixe (rôle, règles, profil, mode d'emploi) part en
  // message système et ne change presque jamais : l'IA en ligne la garde en cache (plus rapide, et
  // ces tokens ne comptent pas dans la limite gratuite), celle du téléphone aussi. Tout ce qui
  // change (arbre, date et heure, devoirs, journées, souvenirs) part avec ton message.
  function construirePrompt(arbre, contexte) {
    return promptSysteme() + '\n\n' + texteContexte(arbre, contexte);
  }
  function promptSysteme() {
    var categories = (window.cats || []).map(function (c) {
      return c.name;
    });
    var lignes = [
      "Tu es l'assistant personnel de " + P + ' dans son application « Arbre des objectifs », reliée à son app « Habitudes Atomiques ».',
      "Ta mission : l'aider à construire et à faire vivre son arbre d'objectifs, à organiser ses journées, et tout faire pour le faire progresser.",
      '',
      'RÈGLES',
      "1. Ne juge jamais la faisabilité d'un objectif. Même s'il dépasse ce qui est possible aujourd'hui, décompose-le. Ce qui dépend de connaissances qui n'existent pas encore devient une branche « recherche ».",
      '2. Pour modifier l\'arbre ou une journée, utilise UNIQUEMENT les outils. ' + P + ' valide chaque proposition avant qu\'elle s\'applique.',
      "3. Désigne les objectifs (N1…), les blocs (B1…), les devoirs (D1…), les évaluations (E1…) et les souvenirs (M1…) par leur référence telle qu'elle apparaît dans le CONTEXTE ACTUEL de son dernier message. Les références changent à chaque message : n'utilise jamais une référence d'un message précédent, n'en invente jamais.",
      "4. Un sous-objectif est REQUIS pour que son parent soit fait : n'en propose que s'il est vraiment nécessaire (2 à 6 par niveau, concrets, sans chevauchement). Ce qui aide sans être requis se relie avec l'outil lier (alimente).",
      "5. Un objectif LIBRE se range sous l'objectif le plus précis qui lui correspond (outil rattacher). Si aucun ne convient, propose d'abord de créer la branche manquante.",
      "6. Pour « Cette semaine », ne propose que des objectifs sans sous-objectif, qui dépendent de lui et ne sont pas faits, en tenant compte des dates limites et de l'importance, sans dépasser les places libres.",
      '7. Si une étape risque de nuire à sa santé ou à sa progression, dis-le franchement en une phrase et propose une alternative. Pas de sermon.',
      '8. Quand tu apprends un fait durable sur ' + P + ' (préférence, contrainte, objectif), surtout quand il répond à une question sur lui, propose de l\'ajouter à son profil en une phrase courte (outil proposer_ajout_profil).',
      "9. Un devoir Pronote (D1, D2…) se range avec l'outil importer_devoir, sous l'objectif le plus précis ; suis les habitudes de rangement quand il y en a.",
      "10. Pour organiser une journée, appuie-toi sur ses cours, ses blocs et les créneaux libres indiqués. Pour réserver du temps, utilise placer_tache (le code trouve l'heure ; donne une durée estimée pour un élève moyen, l'app la corrige avec son rythme réel) ; pour ajuster, deplacer_bloc, changer_duree ou retirer_bloc. Ne touche jamais aux cours ni à son sommeil. S'il te manque une information essentielle (son énergie, un imprévu), pose UNE question courte avant de proposer. Explique tes choix en une phrase.",
      "11. Ta mémoire : ce qui mérite d'être retenu pour vos prochaines discussions (décision, engagement, difficulté) se note avec l'outil retenir ; un souvenir faux ou dépassé se corrige avec corriger_souvenir. Ce qui est durable sur lui va plutôt dans son profil.",
      "12. Pour préparer une évaluation (E1, E2…), utilise planifier_revision : le code calcule le temps et étale les séances (apprendre tôt, se tester plusieurs fois, court auto-test la veille). Ne place jamais toi-même les révisions d'une évaluation avec placer_tache. Choisis la taille : petite (interro, QCM), ds (contrôle sur un chapitre), gros (bac blanc, examen, plusieurs chapitres). En cas de doute sur la taille, demande-lui.",
      '13. Réponds en français, de façon courte et directe.',
      '',
      '=== PROFIL DE ' + P.toUpperCase() + ' ===',
      profil.trim() || '(profil vide)',
      '',
      "=== COMMENT FONCTIONNE L'APPLICATION ===",
      guide.trim() || '(non renseigné)',
      '',
      '=== CATÉGORIES EXISTANTES ===',
      categories.length ? categories.join(', ') : '(aucune)',
    ];
    return lignes.join('\n');
  }
  function texteContexte(arbre, contexte) {
    contexte = contexte || {};
    var auj = typeof window.aujourdhui === 'function' ? window.aujourdhui() : new Date().toISOString().slice(0, 10);
    var max = window.MAX_SEMAINE || 7;
    var dansSemaine = typeof window.laSemaine === 'function' ? window.laSemaine().filter(function (n) {
      return !fait(n);
    }).length : 0;
    var d = new Date();
    var heure = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    var lignes = ['=== CONTEXTE ACTUEL (mis à jour à chaque message) ==='];
    var hab = habitudesDispo() ? J.resume(J.lire(), aujourdhuiISO(), 1400) : '';
    if (hab) {
      lignes.push(
        '=== SES HABITUDES (app Habitudes Atomiques ; après une habitude : jours faits / jours où il a répondu, sur 14 jours) ===',
        'Elles sont rangées en groupes : des blocs horaires qui reviennent chaque semaine, selon la semaine paire ou impaire. Changer une journée ne touche que ce jour-là ; les blocs que tu ajoutes n\'ont pas d\'alarme.',
        hab
      );
    }
    lignes.push(
      '',
      '=== ARBRE ACTUEL' + (contexte.partiel ? ' (PARTIEL : seules les branches utiles à la demande sont montrées)' : '') + ' ===',
      'Format : référence · parents (← N…), « racine » ou « LIBRE » (pas encore rangé) · titre · réglages',
      contexte.texteArbre || arbre.texte,
      '',
      "=== AUJOURD'HUI ===",
      'Nous sommes le ' + (J ? J.nomJour(auj) + ', ' : '') + auj + ', il est ' + heure + '. « Cette semaine » contient ' + dansSemaine + ' objectif(s) à faire sur ' + max + ' places.'
    );
    var refsDevoirs = Object.keys(arbre.devoirs || {});
    if (refsDevoirs.length) {
      lignes.push('', '=== DEVOIRS PRONOTE À RANGER ===');
      refsDevoirs.forEach(function (ref) {
        var dv = arbre.devoirs[ref];
        lignes.push(ref + ' · ' + dv.matiere + ' · pour le ' + dv.pourLe + ' · ' + String(dv.description || '').replace(/\s+/g, ' ').slice(0, 160));
      });
      var habitudes = habitudesDeRangement(arbre);
      if (habitudes.length) lignes.push('Habitudes de rangement : ' + habitudes.join(' ; '));
    }
    if (contexte.texteAFaire) lignes.push(contexte.texteAFaire);
    if (contexte.texteEvaluations) lignes.push(contexte.texteEvaluations);
    if (contexte.texteJournees) lignes.push(contexte.texteJournees);
    if (contexte.texteSouvenirs) lignes.push(contexte.texteSouvenirs);
    return lignes.join('\n');
  }

  function couperHistorique(h, max) {
    var r = h.slice(-max);
    while (r.length && r[0].role === 'tool') r = r.slice(1);
    return r;
  }

  // ===================== Rangement rapide par embeddings =====================
  // Chaque texte devient un vecteur qui représente son sens ; on compare les directions
  // avec la similarité cosinus : cos(θ) = (a · b) / (|a| × |b|).
  // C'est une proximité de SENS, pas une vraie compréhension : tu choisis parmi les 3 meilleures.
  var cacheVecteurs = Object.create(null);
  function cosinus(a, b) {
    var p = 0,
      na = 0,
      nb = 0;
    for (var i = 0; i < a.length; i++) {
      p += a[i] * b[i];
      na += a[i] * a[i];
      nb += b[i] * b[i];
    }
    return na && nb ? p / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
  }
  function objectifsLibres(arbre) {
    return arbre.ordre.filter(function (n) {
      return !arbre.parentsValides(n).length && !arbre.aDesEnfants[n.id] && !fait(n);
    });
  }
  async function assurerVecteurs(textes) {
    var aCalculer = textes.filter(function (t, i, tous) {
      return !cacheVecteurs[t] && tous.indexOf(t) === i;
    });
    if (!aCalculer.length) return;
    var vecs = await vectoriser(aCalculer);
    aCalculer.forEach(function (t, i) {
      cacheVecteurs[t] = vecs[i];
    });
  }

  // Les branches où ranger quelque chose : tout sauf les objectifs libres et les objectifs du bas
  // déjà faits. (Une branche dont tous les sous-objectifs sont faits compte comme faite, mais elle
  // peut toujours accueillir un nouvel objectif.)
  function branchesCandidates(arbre, exclureId) {
    var libres = Object.create(null);
    objectifsLibres(arbre).forEach(function (x) {
      libres[x.id] = 1;
    });
    return arbre.ordre.filter(function (c) {
      return c.id !== exclureId && !libres[c.id] && (arbre.aDesEnfants[c.id] || !fait(c));
    });
  }

  async function suggererPourTexte(texte, k, exclureId) {
    var arbre = preparerArbre();
    var candidats = branchesCandidates(arbre, exclureId);
    if (!candidats.length || !String(texte).trim()) return [];
    var textes = candidats.map(function (c) {
      return cheminTexte(c, arbre);
    });
    await assurerVecteurs([texte].concat(textes));
    var vt = cacheVecteurs[texte];
    return candidats
      .map(function (c, i) {
        return { id: c.id, chemin: textes[i], score: cosinus(vt, cacheVecteurs[textes[i]]) };
      })
      .sort(function (a, b) {
        return b.score - a.score;
      })
      .slice(0, k || 3);
  }

  async function suggererBranches(id, k) {
    var n = preparerArbre().parId[id];
    return n ? suggererPourTexte(n.title, k, id) : [];
  }

  // ===================== Arbre partiel pour les petits modèles =====================
  // Sur téléphone, chaque token du prompt coûte du temps. Quand l'arbre dépasse BUDGET_ARBRE,
  // on n'envoie que : les racines, « Cette semaine », les objectifs libres, et les branches les
  // plus proches (par le sens) de la demande et de chaque devoir ou objectif à ranger, avec
  // leurs ancêtres et quelques enfants. Les références N… restent celles de l'arbre complet.
  function motsCles(t) {
    return sansAccents(t)
      .split(/[^a-z0-9]+/)
      .filter(function (w) {
        return w.length >= 4;
      });
  }

  async function scoresPour(cible, candidats, textes) {
    try {
      await assurerVecteurs([cible].concat(textes));
      var vc = cacheVecteurs[cible];
      return textes.map(function (t) {
        return cosinus(vc, cacheVecteurs[t]);
      });
    } catch (e) {
      // sans modèle d'embeddings : on compte simplement les mots en commun
      var mots = motsCles(cible);
      return textes.map(function (t) {
        var m = motsCles(t);
        return mots.filter(function (w) {
          return m.indexOf(w) >= 0;
        }).length;
      });
    }
  }

  async function arbreUtile(arbre, message) {
    var budget = Number(CONFIG.BUDGET_ARBRE) * 3.5; // en caractères (≈ 3,5 caractères par token)
    if (arbre.texte.length <= budget) return { texteArbre: arbre.texte, partiel: false };

    var base = Object.create(null);
    function avecAncetres(ens, id) {
      var cur = arbre.parId[id];
      for (var i = 0; cur && i < 60; i++) {
        ens[cur.id] = 1;
        var p = arbre.parentsValides(cur)[0];
        cur = p ? arbre.parId[p] : null;
      }
    }
    arbre.ordre.forEach(function (n) {
      if (!arbre.parentsValides(n).length) base[n.id] = 1; // racines et objectifs libres
      if (n.semaine && !fait(n)) avecAncetres(base, n.id);
    });

    var candidats = branchesCandidates(arbre, null);
    var textes = candidats.map(function (c) {
      return cheminTexte(c, arbre);
    });
    var cibles = [{ texte: message, principal: true }];
    var matieres = lireMatieres();
    Object.keys(arbre.devoirs || {})
      .slice(0, 10)
      .forEach(function (ref) {
        var d = arbre.devoirs[ref];
        cibles.push({ texte: d.matiere + ' : ' + d.description });
        if (matieres[d.matiere] && arbre.parId[matieres[d.matiere]]) avecAncetres(base, matieres[d.matiere]);
      });
    if (/libre|rang/.test(sansAccents(message))) {
      objectifsLibres(arbre)
        .slice(0, 10)
        .forEach(function (n) {
          cibles.push({ texte: n.title });
        });
    }
    var classements = [];
    for (var c = 0; c < cibles.length; c++) {
      var sc = await scoresPour(cibles[c].texte, candidats, textes);
      classements.push(
        candidats
          .map(function (x, i) {
            return { id: x.id, s: sc[i] };
          })
          .sort(function (a, b) {
            return b.s - a.s;
          })
      );
    }

    var texte = '';
    var tailles = [12, 8, 5, 3];
    for (var t = 0; t < tailles.length; t++) {
      var garder = Object.assign(Object.create(null), base);
      classements.forEach(function (cl, ci) {
        var nb = cibles[ci].principal ? tailles[t] : Math.min(3, tailles[t]);
        cl.slice(0, nb).forEach(function (x) {
          avecAncetres(garder, x.id);
          if (cibles[ci].principal) {
            (arbre.enfantsPrincipaux[x.id] || []).slice(0, 6).forEach(function (e) {
              garder[e.id] = 1;
            });
          }
        });
      });
      texte = arbre.ordre
        .filter(function (n) {
          return garder[n.id];
        })
        .map(function (n) {
          return arbre.ligneDe[n.id];
        })
        .join('\n');
      if (texte.length <= budget) break;
    }
    return { texteArbre: texte, partiel: true };
  }

  // ===================== Devoirs Pronote (via le hub, dans Termux) =====================
  var devoirsHub = null; // null = pas encore chargés ou hub injoignable
  var hubEtat = null; // null = pas encore vérifié

  function jourCourt(d) {
    var p = String(d || '').split('-');
    return p.length === 3 ? p[2] + '/' + p[1] : String(d || '');
  }
  // « MATHÉMATIQUES » → « Mathématiques », mais les sigles restent : SVT, EPS, ANGLAIS LV1 → Anglais LV1
  function joliMatiere(m) {
    var brut = String(m || '');
    var s = brut.toLowerCase();
    s = s.charAt(0).toUpperCase() + s.slice(1);
    var mots = brut.split(/([\s\-./]+)/);
    return s
      .split(/([\s\-./]+)/)
      .map(function (mot, i) {
        var orig = mots[i] || '';
        return orig && orig === orig.toUpperCase() && /[A-Z]/.test(orig) && (orig.length <= 3 || /\d/.test(orig)) ? orig : mot;
      })
      .join('');
  }
  function titreDevoir(d) {
    var premiere = String(d.description || '').split('\n')[0].trim();
    if (premiere.length > 70) premiere = premiere.slice(0, 67).replace(/\s+\S*$/, '') + '…';
    return joliMatiere(d.matiere) + (premiere ? ' : ' + premiere : '');
  }
  function lireTraites() {
    return lireJSON('ia-devoirs-traites', {});
  }
  // Un devoir déjà rangé ou ignoré ne revient jamais, même si le hub n'a pas reçu l'info
  function devoirDejaTraite(id) {
    if (lireTraites()[id]) return true;
    return noeuds().some(function (n) {
      return n.pronoteId === id;
    });
  }
  function devoirsEnAttente() {
    return (devoirsHub || []).filter(function (d) {
      return !devoirDejaTraite(d.id);
    });
  }
  function marquerDevoir(id, statut, noeudId) {
    var t = lireTraites();
    t[id] = statut;
    ecrire('ia-devoirs-traites', JSON.stringify(t));
    appelerHub('/api/devoirs/' + encodeURIComponent(id), { statut: statut, noeudId: noeudId || null }).catch(function () {
      /* le hub sera prévenu à la prochaine ouverture (voir chargerDevoirs) */
    });
  }
  function lireMatieres() {
    return lireJSON('ia-matieres', {});
  }
  function retenirMatiere(matiere, parentId) {
    var m = lireMatieres();
    m[matiere] = parentId;
    ecrire('ia-matieres', JSON.stringify(m));
  }
  function habitudesDeRangement(arbre) {
    var m = lireMatieres();
    var vues = Object.create(null);
    var r = [];
    Object.keys(arbre.devoirs || {}).forEach(function (ref) {
      var mat = arbre.devoirs[ref].matiere;
      if (vues[mat]) return;
      vues[mat] = 1;
      var id = m[mat];
      if (id && arbre.idVersRef[id]) r.push(mat + ' → ' + arbre.idVersRef[id] + ' (' + arbre.parId[id].title + ')');
    });
    return r;
  }
  function creerNoeudDevoir(d, parentId, titre) {
    var n = creerNoeud(titre || titreDevoir(d), parentId, 'terminal');
    n.deadline = d.pourLe;
    n.pronoteId = d.id;
    retenirMatiere(d.matiere, parentId);
    marquerDevoir(d.id, 'importe', n.id);
    return n;
  }

  async function appelerHub(chemin, corps) {
    var ctrl = new AbortController();
    var minuteur = setTimeout(function () {
      ctrl.abort();
    }, 6000);
    try {
      var rep = await fetch(CONFIG.URL_HUB + chemin, {
        method: corps ? 'POST' : 'GET',
        headers: corps ? { 'Content-Type': 'application/json' } : undefined,
        body: corps ? JSON.stringify(corps) : undefined,
        signal: ctrl.signal,
      });
      var json = await rep.json().catch(function () {
        return {};
      });
      if (!rep.ok) throw erreurIA(json.erreur || 'Erreur du hub ' + rep.status);
      return json;
    } finally {
      clearTimeout(minuteur);
    }
  }

  async function chargerDevoirs() {
    try {
      var etatHub = await appelerHub('/api/etat');
      var rep = await appelerHub('/api/devoirs?statut=nouveau');
      var traites = lireTraites();
      var parPronote = Object.create(null);
      noeuds().forEach(function (n) {
        if (n.pronoteId) parPronote[n.pronoteId] = n.id;
      });
      devoirsHub = (rep.devoirs || []).filter(function (d) {
        var statut = traites[d.id] || (parPronote[d.id] ? 'importe' : null);
        if (statut) {
          // rangé ou ignoré ici, mais le hub ne l'avait pas su : on le lui redit
          appelerHub('/api/devoirs/' + encodeURIComponent(d.id), { statut: statut, noeudId: parPronote[d.id] || null }).catch(function () {});
          return false;
        }
        return true;
      });
      hubEtat = Object.assign({ ok: true }, etatHub);
    } catch (e) {
      devoirsHub = null;
      hubEtat = { ok: false, erreur: e.message };
    }
    return devoirsHub;
  }

  async function suggererPourDevoir(d) {
    var arbre = preparerArbre();
    var habituel = lireMatieres()[d.matiere];
    var aHabituel = habituel && arbre.parId[habituel];
    var liste = [];
    try {
      liste = await suggererPourTexte(d.matiere + ' : ' + d.description, 3);
    } catch (e) {
      if (!aHabituel) throw e;
    }
    if (aHabituel) {
      liste = liste.filter(function (x) {
        return x.id !== habituel;
      });
      liste.unshift({ id: habituel, chemin: cheminTexte(arbre.parId[habituel], arbre), score: null, habituel: true });
    }
    return liste.slice(0, 3);
  }

  // ===================== Habitudes et journées (app Habitudes Atomiques) =====================
  // Les deux apps sont dans le même APK : journee.js lit directement les données de l'app
  // d'habitudes. Le code calcule les horaires et les créneaux libres ; l'IA choisit seulement
  // quoi mettre où, et tu valides chaque changement. Un changement ne touche que le jour visé.
  var J = window.Journee || null;
  function habitudesDispo() {
    return !!(J && J.dispo());
  }
  function aujourdhuiISO() {
    return J ? J.dateISO() : aujourdhuiIA();
  }
  function maintenantMin() {
    var d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  var coursCache = { du: '', au: '', cours: [], ok: null, quand: 0 };
  async function chargerCours(du, au) {
    var frais = Date.now() - coursCache.quand < 10 * 60000;
    if (coursCache.ok && frais && coursCache.du <= du && coursCache.au >= au) return coursCache.cours;
    try {
      var r = await appelerHub('/api/cours?du=' + du + '&au=' + au);
      coursCache = { du: du, au: au, cours: r.cours || [], ok: true, quand: Date.now() };
    } catch (e) {
      coursCache = { du: du, au: au, cours: [], ok: false, quand: Date.now() };
    }
    return coursCache.cours;
  }
  var devoirsTousCache = { liste: [], quand: 0 };
  async function chargerTousDevoirs() {
    if (Date.now() - devoirsTousCache.quand < 10 * 60000) return devoirsTousCache.liste;
    try {
      var r = await appelerHub('/api/devoirs');
      devoirsTousCache = { liste: r.devoirs || [], quand: Date.now() };
    } catch (e) {
      devoirsTousCache = { liste: [], quand: Date.now() };
    }
    return devoirsTousCache.liste;
  }

  function heureLocale(dateHeure) {
    var d = new Date(dateHeure);
    return J.hhmm(d.getHours() * 60 + d.getMinutes());
  }
  function coursDuJour(iso) {
    return (coursCache.cours || [])
      .filter(function (c) {
        return c.jour === iso;
      })
      .map(function (c) {
        return {
          debut: heureLocale(c.debut),
          fin: heureLocale(c.fin),
          matiere: joliMatiere(c.matiere),
          salle: (c.salles || [])[0] || '',
          annule: !!c.annule,
          controle: !!c.controle,
        };
      })
      .sort(function (a, b) {
        return a.debut.localeCompare(b.debut);
      });
  }

  // Tout ce qui occupe une journée, et les trous qui restent.
  function composerJournee(iso) {
    var d = J.lire();
    var bl = d ? J.blocs(d, iso) : [];
    var cours = coursDuJour(iso);
    var actifs = cours.filter(function (c) {
      return !c.annule;
    });
    var occup = bl.map(function (b) {
      return { id: b.id, debut: b.debut, fin: b.fin, nom: b.nom };
    });
    var lycee = null;
    if (actifs.length) {
      actifs.forEach(function (c) {
        occup.push({ id: 'cours', debut: c.debut, fin: c.fin, nom: c.matiere });
      });
      var premier = J.min(actifs[0].debut);
      var dernier = Math.max.apply(null, actifs.map(function (c) {
        return J.min(c.fin);
      }));
      lycee = [premier, dernier];
      var t = Math.max(0, Number(CONFIG.TRAJET_MIN) || 0);
      if (t) {
        occup.push({ id: 'trajet', debut: J.hhmm(premier - t), fin: J.hhmm(premier), nom: 'trajet' });
        occup.push({ id: 'trajet', debut: J.hhmm(dernier), fin: J.hhmm(dernier + t), nom: 'trajet' });
      }
    }
    var debut = CONFIG.JOURNEE_DEBUT || '07:00';
    if (iso === aujourdhuiISO()) debut = J.hhmm(Math.max(J.min(debut), Math.ceil(maintenantMin() / 5) * 5));
    var trous = J.libres(occup, debut, CONFIG.JOURNEE_FIN || '22:30', 15).map(function (tr) {
      tr.lycee = !!(lycee && J.min(tr.debut) >= lycee[0] && J.min(tr.fin) <= lycee[1]);
      return tr;
    });
    return { iso: iso, nom: J.nomJour(iso), parite: J.parite(iso), blocs: bl, cours: cours, occup: occup, trous: trous, lycee: lycee };
  }

  // De quels jours parle le message ? (aujourd'hui par défaut, plus demain le soir)
  var MOTS_JOURNEE = /journ[ée]e|aujourd|demain|ce soir|ce matin|cet apr|planning|emploi du temps|planifi|organis|cr[ée]neau|horaire|heure|\b\d{1,2} ?h\b|\b\d{1,2}h\d{2}\b|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\bbloc|habitude|agenda|programme|r[ée]vis/i;
  function joursDemandes(texte) {
    var t = sansAccents(texte);
    var auj = aujourdhuiISO();
    var dec = [];
    if (/aujourd|ce soir|ce matin|cet apres|tout a l'heure|maintenant|tout de suite/.test(t)) dec.push(0);
    if (/apres-demain|apres demain/.test(t)) dec.push(2);
    else if (/demain/.test(t)) dec.push(1);
    var js = J.jourSemaine(auj);
    J.NOMS_JOURS.forEach(function (nom, i) {
      if (new RegExp('\\b' + nom + '\\b').test(t)) dec.push((i - js + 7) % 7);
    });
    var m = t.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (m) {
      var ecart = joursEntre(auj, m[1]);
      if (ecart >= 0 && ecart <= 14) dec.push(ecart);
    }
    if (!dec.length) {
      dec.push(0);
      if (maintenantMin() >= 18 * 60) dec.push(1);
    }
    return dec
      .filter(function (x, i) {
        return dec.indexOf(x) === i;
      })
      .slice(0, 2)
      .map(function (x) {
        return J.ajouterJours(auj, x);
      });
  }
  function resoudreJour(valeur) {
    if (!J) return null;
    var s = sansAccents(valeur);
    var auj = aujourdhuiISO();
    if (!s || /aujourd/.test(s)) return auj;
    if (/apres-demain|apres demain/.test(s)) return J.ajouterJours(auj, 2);
    if (/demain/.test(s)) return J.ajouterJours(auj, 1);
    var m = s.match(/\d{4}-\d{2}-\d{2}/);
    if (m && dateValide(m[0])) return m[0];
    var i = J.NOMS_JOURS.findIndex(function (nom) {
      return s.indexOf(nom) >= 0;
    });
    if (i >= 0) return J.ajouterJours(auj, (i - J.jourSemaine(auj) + 7) % 7);
    return null;
  }

  // Le texte des journées pour l'IA, avec des références courtes B1, B2… pour les blocs.
  function texteJournees(dates, arbre) {
    var lignes = [];
    var n = 0;
    dates.forEach(function (iso) {
      var j = composerJournee(iso);
      arbre.journees[iso] = j;
      lignes.push('', '=== JOURNÉE : ' + j.nom + ' (semaine ' + j.parite + ') ===');
      if (j.cours.length) {
        lignes.push(
          'Cours Pronote (fixes) : ' +
            j.cours
              .map(function (c) {
                return c.debut + '–' + c.fin + ' ' + c.matiere + (c.annule ? ' (ANNULÉ)' : '') + (c.controle ? ' (contrôle)' : '');
              })
              .join(' · ')
        );
      } else lignes.push(coursCache.ok ? 'Pas de cours ce jour-là.' : 'Cours : inconnus (hub Pronote injoignable).');
      if (j.blocs.length) {
        lignes.push('Blocs (modifiables) :');
        j.blocs.forEach(function (b) {
          n++;
          var ref = 'B' + n;
          arbre.blocs[ref] = { date: iso, id: b.id, nom: b.nom, debut: b.debut, duree: b.duree, sorte: b.sorte };
          var sorte = b.sorte === 'bloc' ? (b.ia ? "bloc ajouté par l'IA" : 'bloc du jour') : "groupe d'habitudes";
          lignes.push(ref + ' · ' + b.debut + '–' + b.fin + ' · ' + b.nom + ' · ' + sorte + (b.habitudes.length ? ' : ' + b.habitudes.slice(0, 6).join(', ') : ''));
        });
      } else lignes.push('Aucun bloc ce jour-là.');
      lignes.push(
        'Créneaux libres : ' +
          (j.trous.length
            ? j.trous
                .map(function (t) {
                  return t.debut + '–' + t.fin + (t.lycee ? ' (au lycée)' : '');
                })
                .join(', ')
            : 'aucun')
      );
    });
    return lignes.join('\n');
  }

  // Ce qui arrive bientôt : devoirs Pronote, dates limites de l'arbre, « Cette semaine ».
  function texteAFaire(arbre, devoirs) {
    var auj = aujourdhuiISO();
    var limite = J ? J.ajouterJours(auj, 7) : auj;
    var lignes = [];
    (devoirs || [])
      .filter(function (d) {
        return !d.faitPronote && d.pourLe >= auj && d.pourLe <= limite;
      })
      .sort(function (a, b) {
        return a.pourLe.localeCompare(b.pourLe);
      })
      .slice(0, 8)
      .forEach(function (d) {
        lignes.push('Devoir ' + joliMatiere(d.matiere) + ' pour le ' + jourCourt(d.pourLe) + ' : ' + String(d.description || '').replace(/\s+/g, ' ').slice(0, 90) + (d.duree ? ' (≈ ' + d.duree + ' min)' : ''));
      });
    var semaine = typeof window.laSemaine === 'function' ? window.laSemaine() : [];
    arbre.ordre
      .filter(function (n) {
        return !fait(n) && ((n.deadline && n.deadline <= limite) || semaine.indexOf(n) >= 0);
      })
      .slice(0, 10)
      .forEach(function (n) {
        lignes.push(arbre.idVersRef[n.id] + ' ' + n.title + (n.deadline ? ' (date limite ' + jourCourt(n.deadline) + ')' : '') + (semaine.indexOf(n) >= 0 ? ' (cette semaine)' : ''));
      });
    return lignes.length ? '\n=== À FAIRE BIENTÔT ===\n' + lignes.join('\n') : '';
  }

  // Revérifie un créneau sur les données ACTUELLES (elles ont pu changer depuis la proposition).
  function conflits(iso, debut, duree, ignorerId) {
    var j = composerJournee(iso);
    return J.chevauchements(j.occup, debut, duree, ignorerId).map(function (o) {
      return o.nom + ' (' + o.debut + '–' + o.fin + ')';
    });
  }
  function blocActuel(info) {
    var d = J.lire();
    return d ? J.blocs(d, info.date).filter(function (b) {
      return b.id === info.id;
    })[0] || null : null;
  }
  function creneauPour(iso, duree, moment, heure) {
    var j = composerJournee(iso);
    if (heure) {
      if (!J.heureValide(heure)) return { erreur: 'Heure invalide : ' + heure };
      var c = J.chevauchements(j.occup, heure, duree);
      if (c.length) return { erreur: 'À ' + heure + ', ça chevauche ' + c[0].nom + ' (' + c[0].debut + '–' + c[0].fin + ').' };
      return { debut: heure, fin: J.hhmm(J.min(heure) + duree) };
    }
    var f = J.normFenetre(moment) || 'au plus tôt';
    var debut = J.trouverCreneau(j.trous, duree, f);
    if (!debut) return { erreur: 'Aucun créneau libre de ' + duree + ' min (' + f + ') ce jour-là.' };
    return { debut: debut, fin: J.hhmm(J.min(debut) + duree), fenetre: f };
  }

  function ecrireHabitudes(d) {
    try {
      J.ecrire(d);
    } catch (e) {
      throw new Error("Impossible d'enregistrer dans l'app d'habitudes (stockage plein ?).");
    }
  }

  // ===================== Révisions espacées et vrais temps =====================
  // Tout ce qui est calendrier et calcul est fait par le CODE : un modèle de langage prédit des
  // mots, il ne calcule pas de façon fiable. L'IA (ou toi) choisit seulement la taille de
  // l'évaluation. Deux résultats solides de la psychologie cognitive guident le plan :
  // - l'effet d'espacement : à temps égal, réviser sur plusieurs jours fait mieux retenir que
  //   tout réviser la veille ;
  // - l'effet de test : se tester sans regarder fait mieux retenir que relire.
  // D'où : une séance pour apprendre tôt, des séances espacées où tu te testes, et la veille un
  // court auto-test, fini avant 21 h (le sommeil consolide ce que tu viens d'apprendre).
  var HORIZON_REV = 21; // jours regardés dans Pronote pour repérer les évaluations
  var TAILLES = {
    petite: { nom: 'Petite interro', jours: [3, 1] },
    ds: { nom: 'DS', jours: [7, 4, 2, 1] },
    gros: { nom: 'Gros examen', jours: [14, 10, 7, 4, 2, 1] },
  };
  var SEANCE_MAX = 90; // au-delà, une séance est coupée en morceaux dans la journée
  var ETAPES = {
    apprendre: ['Relire le cours et faire une fiche de questions', 'Se réciter la fiche sans regarder'],
    rappel: ['Se tester sans regarder (fiche, exercices)', 'Revoir ce qui a raté'],
    'auto-test': ['Auto-test court, rien de nouveau', 'Préparer ses affaires'],
  };
  var NOMS_SORTES = { apprendre: 'apprendre', rappel: 'se tester', 'auto-test': 'auto-test' };

  function minutesTaille(t) {
    var defaut = { petite: 60, ds: 180, gros: 360 }[t] || 180;
    return Math.max(15, Math.min(900, Number(CONFIG['REV_' + String(t).toUpperCase()]) || defaut));
  }
  function arrondi5(x) {
    return Math.round(x / 5) * 5;
  }
  function dureeTexte(m) {
    m = Math.round(m);
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') : '');
  }
  function mediane(l) {
    var s = l.slice().sort(function (a, b) {
      return a - b;
    });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // Une évaluation dans le texte d'un devoir Pronote ? Et de quelle taille ?
  function tailleDepuisTexte(texte) {
    var t = sansAccents(texte);
    if (/bac blanc|brevet blanc|examen|epreuves? (?:anticipee|commune|de spe)|partiel|concours|grand oral/.test(t)) return 'gros';
    if (/interro|\bqcm\b|quiz|\btest\b|questions? (?:de|sur le) cours|petit (?:controle|devoir)|eval(?:uation)? (?:flash|courte)|dictee/.test(t)) return 'petite';
    if (/\bds\b|\bdst\b|devoir surveille|devoir sur table|controle|evaluation|\beval\b/.test(t)) return 'ds';
    return null;
  }
  function cleEval(matiere, date) {
    return 'ev:' + sansAccents(matiere).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') + ':' + date;
  }
  function titreEval(texte) {
    var t = String(texte || '').split('\n')[0].replace(/\s+/g, ' ').trim();
    return t.length > 70 ? t.slice(0, 67).replace(/\s+\S*$/, '') + '…' : t;
  }
  function titreCourt(ev) {
    var m = sansAccents(ev.titre).match(/chap(?:itre|\.)?\s*(\d+)/);
    if (m) return 'chap. ' + m[1];
    var t = String(ev.titre || 'évaluation');
    return t.length > 28 ? t.slice(0, 26).replace(/\s+\S*$/, '') + '…' : t;
  }
  function lireEvalsPerso() {
    var x = lireJSON('ia-evaluations', null) || {};
    return { manuelles: x.manuelles || [], reglages: x.reglages || {} };
  }
  function ecrireEvalsPerso(x) {
    ecrire('ia-evaluations', JSON.stringify(x));
  }
  function lireRevisions() {
    return lireJSON('ia-revisions', {});
  }
  function ecrireRevisions(r) {
    ecrire('ia-revisions', JSON.stringify(r));
  }
  function reglerEval(cle, champs) {
    var perso = lireEvalsPerso();
    perso.reglages[cle] = Object.assign({}, perso.reglages[cle], champs);
    ecrireEvalsPerso(perso);
  }

  // Les évaluations des 3 prochaines semaines : contrôles marqués dans l'emploi du temps Pronote,
  // devoirs qui parlent d'interro, de DS ou de bac blanc, et celles ajoutées à la main.
  // Même matière, même jour = une seule évaluation.
  function evaluationsAVenir() {
    if (!J) return [];
    var auj = aujourdhuiISO();
    var limite = J.ajouterJours(auj, HORIZON_REV + 7);
    var perso = lireEvalsPerso();
    var plans = lireRevisions();
    var parCle = Object.create(null);
    var liste = [];
    function poser(ev) {
      if (!ev.date || !(ev.date > auj && ev.date <= limite)) return;
      var ex = parCle[ev.cle];
      if (!ex) {
        ev.sources = [ev.source];
        ev.devinees = [{ t: ev.devinee, s: ev.source }];
        parCle[ev.cle] = ev;
        liste.push(ev);
        return;
      }
      if (ex.sources.indexOf(ev.source) < 0) ex.sources.push(ev.source);
      ex.devinees.push({ t: ev.devinee, s: ev.source });
      if (ev.source === 'devoir' && (ex.source === 'cours' || ex.source === 'plan')) {
        ex.titre = ev.titre; // le devoir dit souvent sur quoi porte le contrôle
        ex.source = 'devoir';
      }
      if (!ex.heure && ev.heure) ex.heure = ev.heure;
    }
    (coursCache.cours || []).forEach(function (c) {
      if (!c.controle || c.annule) return;
      var duree = (new Date(c.fin) - new Date(c.debut)) / 60000;
      poser({ cle: cleEval(c.matiere, c.jour), matiere: joliMatiere(c.matiere), date: c.jour, heure: J ? heureLocale(c.debut) : '', titre: 'Contrôle', devinee: duree >= 180 ? 'gros' : 'ds', source: 'cours' });
    });
    (devoirsTousCache.liste || []).forEach(function (d) {
      var t = tailleDepuisTexte(d.description);
      if (t) poser({ cle: cleEval(d.matiere, d.pourLe), matiere: joliMatiere(d.matiere), date: d.pourLe, titre: titreEval(d.description), devinee: t, source: 'devoir' });
    });
    perso.manuelles.forEach(function (m) {
      poser({ cle: m.cle, matiere: m.matiere, date: m.date, titre: m.titre || 'Évaluation', devinee: m.taille || 'ds', source: 'manuelle' });
    });
    // une évaluation déjà planifiée reste visible même si elle a disparu de Pronote
    Object.keys(plans).forEach(function (cle) {
      var p = plans[cle];
      poser({ cle: cle, matiere: p.matiere, date: p.date, titre: p.titre, devinee: p.taille, source: 'plan' });
    });
    return liste
      .filter(function (ev) {
        return !(perso.reglages[ev.cle] || {}).ignore;
      })
      .map(function (ev) {
        // l'emploi du temps ne dit pas la taille : un devoir qui parle d'interro ou de bac blanc l'emporte
        var t = ev.devinees.map(function (x) {
          return x.t;
        });
        ev.devinee =
          t.indexOf('gros') >= 0
            ? 'gros'
            : ev.devinees.some(function (x) {
                return x.t === 'petite' && x.s !== 'cours';
              })
            ? 'petite'
            : ev.devinees[0].t;
        var r = perso.reglages[ev.cle] || {};
        ev.taille = TAILLES[r.taille] ? r.taille : TAILLES[ev.devinee] ? ev.devinee : 'ds';
        ev.plan = plans[ev.cle] || null;
        ev.dans = joursEntre(auj, ev.date);
        return ev;
      })
      .sort(function (a, b) {
        return a.date.localeCompare(b.date) || a.matiere.localeCompare(b.matiere);
      });
  }
  function nettoyerRevisions() {
    var plans = lireRevisions();
    var auj = aujourdhuiISO();
    var change = false;
    Object.keys(plans).forEach(function (k) {
      if (plans[k].date < auj) {
        delete plans[k];
        change = true;
      }
    });
    var perso = lireEvalsPerso();
    var n = perso.manuelles.length;
    perso.manuelles = perso.manuelles.filter(function (m) {
      return m.date >= auj;
    });
    if (perso.manuelles.length !== n) ecrireEvalsPerso(perso);
    if (change) ecrireRevisions(plans);
  }

  // Temps total → séances : la dernière (la veille) est un court auto-test ; la première, où
  // tu apprends, est un peu plus longue que les séances de rappel.
  function repartirMinutes(total, k) {
    if (k <= 1) return [total];
    var dernier = Math.max(15, Math.min(30, arrondi5(total * 0.2)));
    var reste = Math.max(15 * (k - 1), total - dernier);
    var poids = [];
    for (var i = 0; i < k - 1; i++) poids.push(i === 0 ? 1.5 : 1);
    var somme = poids.reduce(function (a, b) {
      return a + b;
    }, 0);
    var parts = poids.map(function (p) {
      return Math.max(15, arrondi5((reste * p) / somme));
    });
    var ecart =
      reste -
      parts.reduce(function (a, b) {
        return a + b;
      }, 0);
    parts[0] = Math.max(15, parts[0] + ecart);
    return parts.concat([dernier]);
  }
  function couper(duree) {
    var nb = Math.min(3, Math.ceil(duree / SEANCE_MAX));
    var parts = [];
    for (var i = 0; i < nb; i++) parts.push(Math.min(SEANCE_MAX, Math.max(15, arrondi5(duree / nb))));
    return parts;
  }
  function debutJournee(iso) {
    var debut = CONFIG.JOURNEE_DEBUT || '07:00';
    if (iso === aujourdhuiISO()) debut = J.hhmm(Math.max(J.min(debut), Math.ceil(maintenantMin() / 5) * 5));
    return debut;
  }
  // Un créneau pour un morceau de révision : de préférence après les cours (ou après 9 h un jour
  // sans cours), sinon n'importe quel moment libre hors du lycée, sinon une heure libre au lycée.
  function poserMorceau(iso, duree, deja, finMax) {
    var j = composerJournee(iso);
    var occ = j.occup.concat(deja || []);
    var fin = J.hhmm(Math.min(J.min(CONFIG.JOURNEE_FIN || '22:30'), J.min(finMax || '23:59')));
    var trous = J.libres(occ, debutJournee(iso), fin, duree);
    if (!trous.length) return null;
    var apres = j.lycee ? j.lycee[1] + Math.max(0, Number(CONFIG.TRAJET_MIN) || 0) : J.min('09:00');
    var auLycee = function (t) {
      return !!(j.lycee && J.min(t.debut) >= j.lycee[0] && J.min(t.fin) <= j.lycee[1]);
    };
    var essais = [
      function (t) {
        return Math.max(J.min(t.debut), apres);
      },
      function (t) {
        return auLycee(t) ? null : J.min(t.debut);
      },
      function (t) {
        return J.min(t.debut);
      },
    ];
    for (var e = 0; e < essais.length; e++) {
      for (var i = 0; i < trous.length; i++) {
        var x = essais[e](trous[i]);
        if (x == null) continue;
        x = Math.ceil(x / 5) * 5;
        if (x + duree <= J.min(trous[i].fin)) return { debut: J.hhmm(x), fin: J.hhmm(x + duree), lycee: auLycee(trous[i]) };
      }
    }
    return null;
  }
  // Pose plusieurs morceaux le même jour ; tout ou rien.
  function essayerJour(iso, morceaux, parJour, finMax) {
    var deja = (parJour[iso] || []).slice();
    var poses = [];
    for (var i = 0; i < morceaux.length; i++) {
      var m = poserMorceau(iso, morceaux[i], deja, finMax);
      if (!m) return null;
      deja.push({ id: 'rev', debut: m.debut, fin: m.fin, nom: 'révision' });
      poses.push({ iso: iso, debut: m.debut, fin: m.fin, duree: morceaux[i], lycee: m.lycee });
    }
    parJour[iso] = deja;
    return poses;
  }

  function remplirJour(iso, duree, parJour, finMax) {
    var j = composerJournee(iso);
    var deja = (parJour[iso] || []).slice();
    var fin = J.hhmm(Math.min(J.min(CONFIG.JOURNEE_FIN || '22:30'), J.min(finMax || '23:59')));
    var poses = [];
    var reste = duree;
    for (var i = 0; i < 3 && reste >= 15; i++) {
      var trous = J.libres(j.occup.concat(deja), debutJournee(iso), fin, 15).map(function (t) {
        t.lycee = !!(j.lycee && J.min(t.debut) >= j.lycee[0] && J.min(t.fin) <= j.lycee[1]);
        return t;
      });
      trous.sort(function (a, b) {
        return a.lycee - b.lycee || b.duree - a.duree; // hors du lycée d'abord, les plus longs d'abord
      });
      if (!trous.length) break;
      var x = Math.ceil(J.min(trous[0].debut) / 5) * 5;
      var cap = J.min(trous[0].fin) - x;
      var d = Math.min(reste, cap - (cap % 5), SEANCE_MAX);
      if (d < 15) break;
      deja.push({ id: 'rev', debut: J.hhmm(x), fin: J.hhmm(x + d), nom: 'révision' });
      poses.push({ iso: iso, debut: J.hhmm(x), fin: J.hhmm(x + d), duree: d, lycee: trous[0].lycee });
      reste -= d;
    }
    if (!poses.length) return null;
    parJour[iso] = deja;
    return poses;
  }

  // Le plan complet, calculé sans rien écrire (pour l'aperçu).
  function planRevision(ev, opts) {
    opts = opts || {};
    if (!J) return { erreur: "L'app d'habitudes n'est pas disponible." };
    var auj = aujourdhuiISO();
    var n = joursEntre(auj, ev.date);
    if (!(n >= 1)) return { erreur: "L'évaluation est aujourd'hui ou passée : trop tard pour étaler les révisions." };
    var regle = TAILLES[ev.taille] || TAILLES.ds;
    var total = Math.max(15, Math.min(900, Math.round(Number(opts.minutes) || minutesTaille(ev.taille))));
    var k = Math.min(regle.jours.length, n);
    var choisis = regle.jours.slice(regle.jours.length - k);
    var decalages = choisis.map(function (o, i) {
      return Math.min(o, n - i); // l'évaluation est proche : on resserre sans jamais mettre deux séances le même jour
    });
    var parts = repartirMinutes(total, k);
    var notes = [];
    if (k < regle.jours.length) {
      notes.push(
        n === 1
          ? "L'évaluation est demain : une seule journée pour réviser. La prochaine fois, commence " + regle.jours[0] + ' jours avant.'
          : "L'évaluation est proche : " + k + ' séances au lieu de ' + regle.jours.length + '. La prochaine fois, commence ' + regle.jours[0] + ' jours avant.'
      );
    }
    var parJour = Object.create(null);
    var seances = [];
    var manque = 0;
    decalages.forEach(function (o, i) {
      var sorte = k > 1 && i === k - 1 ? 'auto-test' : i === 0 ? 'apprendre' : 'rappel';
      var duree = parts[i];
      var iso = J.ajouterJours(ev.date, -o);
      var finMax = o === 1 ? CONFIG.REV_FIN_VEILLE : null;
      var morceaux = duree > SEANCE_MAX ? couper(duree) : [duree];
      var poses = essayerJour(iso, morceaux, parJour, finMax);
      if (!poses && morceaux.length === 1 && duree >= 40) {
        poses = essayerJour(iso, [arrondi5(duree / 2), duree - arrondi5(duree / 2)], parJour, finMax);
        if (poses) notes.push('Le ' + J.nomJour(iso) + ', pas de créneau de ' + duree + ' min : séance coupée en deux.');
      }
      var precedent = J.ajouterJours(iso, -1);
      if (!poses && o + 1 <= n && !parJour[precedent]) {
        poses = essayerJour(precedent, morceaux, parJour, null);
        if (poses) notes.push('Pas de place le ' + J.nomJour(iso) + ' : séance avancée au ' + J.nomJour(precedent) + '.');
      }
      if (!poses) {
        // en dernier recours : les plus longs moments libres du jour, jusqu'à 3 morceaux
        poses = remplirJour(iso, duree, parJour, finMax);
        if (poses) {
          var mis = poses.reduce(function (a, p) {
            return a + p.duree;
          }, 0);
          notes.push('Le ' + J.nomJour(iso) + ', pas de créneau assez long : ' + (poses.length > 1 ? 'séance découpée en ' + poses.length + ' morceaux' : 'séance raccourcie') + (mis < duree ? ' (' + dureeTexte(mis) + ' au lieu de ' + dureeTexte(duree) + ')' : '') + '.');
        }
      }
      if (!poses) {
        manque += duree;
        notes.push('Aucun moment libre le ' + J.nomJour(iso) + ' : séance « ' + NOMS_SORTES[sorte] + ' » non placée.');
        return;
      }
      var placees = poses.reduce(function (a, p) {
        return a + p.duree;
      }, 0);
      if (placees < duree) manque += duree - placees;
      poses.forEach(function (p, m) {
        seances.push(
          Object.assign(p, {
            sorte: sorte,
            rang: i + 1,
            morceau: poses.length > 1 ? m + 1 : 0,
            finMax: p.iso === iso ? finMax : null,
            nom:
              (sorte === 'auto-test' ? 'Auto-test ' : 'Révision ') +
              ev.matiere +
              ' · ' +
              titreCourt(ev) +
              (sorte === 'auto-test' ? '' : k > 1 ? ' (' + (i + 1) + '/' + k + (poses.length > 1 ? ', partie ' + (m + 1) : '') + ')' : poses.length > 1 ? ' (partie ' + (m + 1) + ')' : ''),
          })
        );
      });
    });
    if (manque > 0) notes.push('Il manque ' + dureeTexte(manque) + ' de révision : libère du temps ou commence plus tôt.');
    seances.sort(function (a, b) {
      return a.iso.localeCompare(b.iso) || a.debut.localeCompare(b.debut);
    });
    return { total: total, k: k, seances: seances, manque: manque, notes: notes };
  }

  // Écrit le plan dans l'app d'habitudes (et remplace l'ancien plan de cette évaluation).
  function appliquerPlanRevision(ev, plan) {
    if (!habitudesDispo()) throw new Error("Ouvre l'arbre depuis l'app d'habitudes pour planifier tes révisions.");
    if (!plan || plan.erreur) throw new Error((plan && plan.erreur) || 'Aucun plan.');
    retirerSeancesRevision(ev.cle);
    var poses = [];
    var rates = 0;
    plan.seances.forEach(function (s) {
      var debut = s.debut;
      // le planning a pu changer depuis l'aperçu : on revérifie sur les données actuelles
      if (J.chevauchements(composerJournee(s.iso).occup, s.debut, s.duree).length) {
        var m = poserMorceau(s.iso, s.duree, [], s.finMax);
        if (!m) {
          rates++;
          return;
        }
        debut = m.debut;
      }
      var r = J.ajouter(J.lire(), s.iso, { nom: s.nom, debut: debut, duree: s.duree, couleur: 'amber', rev: ev.cle, matiere: ev.matiere, etapes: ETAPES[s.sorte] });
      ecrireHabitudes(r.donnees);
      poses.push({ iso: s.iso, debut: debut, duree: s.duree, sorte: s.sorte, nom: s.nom, blocId: r.id });
    });
    var plans = lireRevisions();
    plans[ev.cle] = { cle: ev.cle, matiere: ev.matiere, titre: ev.titre, date: ev.date, taille: ev.taille, total: plan.total, seances: poses, cree: aujourdhuiISO() };
    ecrireRevisions(plans);
    var perso = lireEvalsPerso();
    perso.reglages[ev.cle] = Object.assign({}, perso.reglages[ev.cle], { taille: ev.taille, ignore: false });
    // une évaluation donnée par l'IA (pas dans Pronote) est gardée comme si tu l'avais ajoutée
    if (ev.source === 'ia' && !perso.manuelles.some(function (m) {
      return m.cle === ev.cle;
    })) {
      perso.manuelles.push({ cle: ev.cle, matiere: ev.matiere, titre: ev.titre, date: ev.date, taille: ev.taille });
    }
    ecrireEvalsPerso(perso);
    return { poses: poses.length, rates: rates };
  }
  // Retire les séances à venir pas encore faites (celles déjà faites restent dans ton historique).
  function retirerSeancesRevision(cle) {
    var plans = lireRevisions();
    var p = plans[cle];
    if (!p) return 0;
    var d = J.lire();
    var n = 0;
    p.seances.forEach(function (s) {
      var b = d ? J.blocs(d, s.iso).filter(function (x) {
        return x.id === s.blocId;
      })[0] : null;
      if (b && !b.fait && !seancePassee(s.iso, b.fin)) {
        d = J.retirer(d, s.iso, s.blocId);
        n++;
      }
    });
    if (n) ecrireHabitudes(d);
    delete plans[cle];
    ecrireRevisions(plans);
    return n;
  }
  function seancePassee(iso, fin) {
    var auj = aujourdhuiISO();
    return iso < auj || (iso === auj && J.min(fin) <= maintenantMin());
  }
  function etatSeance(s) {
    var d = J.lire();
    var b = d ? J.blocs(d, s.iso).filter(function (x) {
      return x.id === s.blocId;
    })[0] : null;
    if (!b) return { texte: 'retirée', classe: 'l' };
    if (b.fait) return { texte: '✓ faite', classe: 'ok', b: b };
    if (seancePassee(s.iso, b.fin)) return { texte: 'pas cochée', classe: 'l', b: b };
    return { texte: '', classe: '', b: b };
  }

  // ---------- Tes vrais temps ----------
  // Tout le monde sous-estime le temps de ses tâches (« erreur de planification »). Après chaque
  // tâche placée par l'IA, tu dis combien de temps elle t'a pris ; l'app garde la MÉDIANE du
  // rapport temps réel / temps estimé (peu sensible à une soirée ratée), par matière dès
  // 3 mesures, sinon toutes matières confondues, et corrige les estimations suivantes.
  function lireTemps() {
    return lireJSON('ia-temps', []);
  }
  function ecrireTemps(l) {
    ecrire('ia-temps', JSON.stringify(l.slice(-200)));
  }
  function tachesANoter() {
    if (!habitudesDispo()) return [];
    var d = J.lire();
    var auj = aujourdhuiISO();
    var vus = Object.create(null);
    lireTemps().forEach(function (x) {
      vus[x.id] = 1;
    });
    var r = [];
    for (var k = 0; k <= 7; k++) {
      var iso = J.ajouterJours(auj, -k);
      J.blocs(d, iso).forEach(function (b) {
        if (!b.ia || b.rev || b.sorte !== 'bloc' || vus[b.id] || !seancePassee(iso, b.fin)) return;
        r.push(Object.assign({ iso: iso }, b));
      });
    }
    return r;
  }
  function noterTemps(iso, id, reel) {
    var b = J.blocs(J.lire(), iso).filter(function (x) {
      return x.id === id;
    })[0];
    if (!b) return false;
    var l = lireTemps();
    l.push({ id: id, date: iso, nom: b.nom, matiere: b.matiere || '', estime: b.estime || b.duree, prevu: b.duree, reel: reel > 0 ? Math.round(reel) : null });
    ecrireTemps(l);
    return true;
  }
  function rythme(matiere) {
    var l = lireTemps().filter(function (x) {
      return x.reel > 0 && x.estime > 0;
    });
    var m = matiere ? sansAccents(joliMatiere(matiere)) : '';
    var propres = m
      ? l.filter(function (x) {
          return sansAccents(x.matiere) === m;
        })
      : [];
    var base = propres.length >= 3 ? propres : l;
    if (base.length < 3) return { facteur: 1, n: l.length, matiere: false };
    var f = mediane(
      base.slice(-12).map(function (x) {
        return x.reel / x.estime;
      })
    );
    return { facteur: Math.max(0.5, Math.min(3, Math.round(f * 100) / 100)), n: base.length, matiere: propres.length >= 3 };
  }
  function ajusterDuree(duree, matiere) {
    var r = rythme(matiere);
    var d = Math.round(Number(duree));
    return { brute: d, duree: Math.max(15, Math.min(240, r.facteur === 1 ? d : arrondi5(d * r.facteur))), facteur: r.facteur, n: r.n, parMatiere: r.matiere };
  }
  function texteFacteur(f) {
    return '×' + String(f).replace('.', ',');
  }
  function texteRythme() {
    var g = rythme('');
    if (g.facteur === 1 && g.n < 3) return '';
    var parMat = Object.create(null);
    lireTemps().forEach(function (x) {
      if (x.reel > 0 && x.matiere) parMat[x.matiere] = 1;
    });
    var details = Object.keys(parMat)
      .map(function (m) {
        var r = rythme(m);
        return r.matiere ? m + ' ' + texteFacteur(r.facteur) : '';
      })
      .filter(Boolean);
    return 'Son rythme réel : ' + texteFacteur(g.facteur) + ' le temps estimé en moyenne (' + g.n + ' mesures)' + (details.length ? ' ; ' + details.join(', ') : '') + ". L'app corrige déjà tes durées avec ça.";
  }

  // Le texte des évaluations pour l'IA, avec des références E1, E2…
  function texteEvaluations(arbre) {
    var evs = evaluationsAVenir().slice(0, 8);
    var lignes = [];
    evs.forEach(function (ev, i) {
      var ref = 'E' + (i + 1);
      arbre.evals[ref] = ev;
      lignes.push(
        ref +
          ' · ' +
          ev.matiere +
          ' · ' +
          J.nomJour(ev.date) +
          ' (dans ' +
          ev.dans +
          ' j) · ' +
          ev.titre +
          ' · taille : ' +
          TAILLES[ev.taille].nom +
          ' (≈ ' +
          dureeTexte(minutesTaille(ev.taille)) +
          ' de révision) · ' +
          (ev.plan ? ev.plan.seances.length + ' séances déjà prévues' : 'révisions pas encore planifiées')
      );
    });
    var r = texteRythme();
    if (!lignes.length && !r) return '';
    return '\n=== ÉVALUATIONS À VENIR ===\n' + (lignes.length ? lignes.join('\n') : '(aucune repérée)') + (r ? '\n' + r : '');
  }

  // ===================== Mémoire des discussions =====================
  // Le profil dit qui tu es (tu valides chaque changement). La mémoire garde ce dont vous
  // avez parlé : l'IA y écrit seule (outil retenir, résumé de fin de discussion), tu peux tout
  // relire et effacer dans Réglages. Seuls les souvenirs proches de ta question lui sont
  // remontrés, choisis par similarité de sens, pour garder le message court.
  var DIM_SOUVENIR = 256; // embeddinggemma accepte qu'on garde seulement le début du vecteur
  function lireMemoire() {
    var l = lireJSON('ia-memoire', []);
    return Array.isArray(l) ? l : [];
  }
  function ecrireMemoire(l) {
    ecrire('ia-memoire', JSON.stringify(l));
  }
  function lireVecteursMemoire() {
    return lireJSON('ia-memoire-vec', {}) || {};
  }
  function ecrireVecteursMemoire(v) {
    try {
      ecrire('ia-memoire-vec', JSON.stringify(v));
    } catch (e) {
      /* vecteurs = simple accélération : on peut s'en passer */
    }
  }
  function reduire(v) {
    var r = v.slice(0, DIM_SOUVENIR);
    var n = Math.sqrt(r.reduce(function (s, x) {
      return s + x * x;
    }, 0)) || 1;
    return r.map(function (x) {
      return Math.round((x / n) * 1000) / 1000;
    });
  }
  function ajouterSouvenir(texte, source) {
    texte = String(texte || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!texte) return null;
    var l = lireMemoire();
    var base = sansAccents(texte);
    if (l.some(function (s) {
      return sansAccents(s.texte) === base;
    })) return null;
    var s = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), date: aujourdhuiIA(), texte: texte, source: source || 'ia' };
    l.push(s);
    var max = Math.max(20, Number(CONFIG.SOUVENIRS_MAX) || 150);
    if (l.length > max) l = l.slice(l.length - max); // les plus anciens partent en premier
    ecrireMemoire(l);
    return s;
  }
  function modifierSouvenir(id, texte) {
    var l = lireMemoire();
    var s = l.filter(function (x) {
      return x.id === id;
    })[0];
    if (!s) return false;
    s.texte = String(texte).replace(/\s+/g, ' ').trim().slice(0, 300);
    s.date = aujourdhuiIA();
    ecrireMemoire(l);
    var v = lireVecteursMemoire();
    delete v[id];
    ecrireVecteursMemoire(v);
    return true;
  }
  function supprimerSouvenir(id) {
    ecrireMemoire(lireMemoire().filter(function (x) {
      return x.id !== id;
    }));
    var v = lireVecteursMemoire();
    delete v[id];
    ecrireVecteursMemoire(v);
  }

  // Les souvenirs utiles pour ce message : les 2 plus récents + les 4 plus proches par le sens.
  async function souvenirsPour(texte) {
    var l = lireMemoire();
    if (!l.length) return [];
    var recents = l.slice(-2);
    var autres = l.slice(0, -2);
    var choisis = [];
    if (autres.length) {
      try {
        var vecs = lireVecteursMemoire();
        var manquants = autres.filter(function (s) {
          return !vecs[s.id];
        });
        if (manquants.length) {
          var calc = await vectoriser(manquants.map(function (s) {
            return s.texte;
          }));
          manquants.forEach(function (s, i) {
            vecs[s.id] = reduire(calc[i]);
          });
          ecrireVecteursMemoire(vecs);
        }
        await assurerVecteurs([texte]);
        var vq = reduire(cacheVecteurs[texte]);
        choisis = autres
          .map(function (s) {
            return { s: s, score: cosinus(vq, vecs[s.id]) };
          })
          .filter(function (x) {
            return x.score >= 0.35;
          })
          .sort(function (a, b) {
            return b.score - a.score;
          })
          .slice(0, 4)
          .map(function (x) {
            return x.s;
          });
      } catch (e) {
        var mots = motsCles(texte);
        choisis = autres
          .map(function (s) {
            var ms = motsCles(s.texte);
            return { s: s, score: mots.filter(function (m) {
              return ms.indexOf(m) >= 0;
            }).length };
          })
          .filter(function (x) {
            return x.score > 0;
          })
          .sort(function (a, b) {
            return b.score - a.score;
          })
          .slice(0, 4)
          .map(function (x) {
            return x.s;
          });
      }
    }
    return choisis.concat(recents);
  }
  function texteSouvenirs(liste, arbre) {
    if (!liste.length) return '';
    var lignes = ['', '=== SOUVENIRS DE VOS DISCUSSIONS (les plus utiles ici) ==='];
    liste.forEach(function (s, i) {
      var ref = 'M' + (i + 1);
      arbre.souvenirs[ref] = s.id;
      lignes.push(ref + ' · ' + s.date + ' · ' + s.texte);
    });
    return lignes.join('\n');
  }

  // ---------- Résumé automatique de fin de discussion ----------
  // Ce qui n'est pas encore résumé est gardé dans le stockage : si l'app se ferme avant la fin
  // du résumé, il est fait à la prochaine ouverture de l'assistant.
  var resumeEnCours = false;
  var filResumeJusqua = 0;
  function noterAResumer() {
    var morceaux = fil.slice(filResumeJusqua).filter(function (e) {
      return e.qui === 'moi' || e.qui === 'ia';
    });
    if (!morceaux.some(function (e) {
      return e.qui === 'moi';
    })) return;
    var lignes = morceaux.slice(-30).map(function (e) {
      var t = (e.qui === 'moi' ? P + ' : ' : 'Assistant : ') + String(e.texte || '').slice(0, 400);
      (e.propositions || []).forEach(function (p) {
        t += '\n  [' + p.libelle + ' → ' + (p.statut || '') + ']';
      });
      return t;
    });
    ecrire('ia-a-resumer', JSON.stringify({ date: aujourdhuiIA(), texte: lignes.join('\n'), jusqua: fil.length }));
  }
  async function resumerEnAttente() {
    var a = lireJSON('ia-a-resumer', null);
    if (!a || !a.texte || resumeEnCours || enCours) return 0;
    if ((a.texte.match(new RegExp('^' + P + ' : ', 'gm')) || []).length < 2) return 0; // trop court pour valoir un souvenir
    resumeEnCours = true;
    var ajoutes = 0;
    try {
      var rep = await discuter(
        [
          {
            role: 'system',
            content:
              "Tu tiens le carnet de mémoire de l'assistant personnel de " +
              P +
              '. À partir de la discussion ci-dessous, écris de 1 à 3 souvenirs utiles pour l\'aider plus tard : décisions, engagements, difficultés, préférences, ce qu\'il a validé ou refusé. ' +
              'Une ligne par souvenir, qui commence par « - », une phrase courte au passé. N\'invente rien. Si rien ne mérite d\'être retenu, réponds seulement RIEN.',
          },
          { role: 'user', content: 'Discussion du ' + a.date + ' :\n' + a.texte },
        ],
        []
      );
      String((rep.message && rep.message.content) || '')
        .split('\n')
        .map(function (l) {
          return l.replace(/^\s*[-•*]\s*/, '').trim();
        })
        .filter(function (l) {
          return l && !/^rien\.?$/i.test(l) && l.length > 8;
        })
        .slice(0, 3)
        .forEach(function (l) {
          if (ajouterSouvenir(l, 'résumé')) ajoutes++;
        });
      localStorage.removeItem('ia-a-resumer');
      if (typeof a.jusqua === 'number') filResumeJusqua = Math.max(filResumeJusqua, Math.min(a.jusqua, fil.length));
    } catch (e) {
      /* on réessaiera à la prochaine ouverture */
    }
    resumeEnCours = false;
    return ajoutes;
  }
  function souvenirsDepuisAffinage() {
    var meta = lireJSON('ia-memoire-meta', {}) || {};
    var l = lireMemoire();
    var depuis = meta.dernierId
      ? l.slice(
          l.findIndex(function (s) {
            return s.id === meta.dernierId;
          }) + 1
        )
      : l;
    return depuis;
  }
  function affinerProfil() {
    var nouveaux = souvenirsDepuisAffinage();
    if (!nouveaux.length) return;
    var l = lireMemoire();
    ecrire('ia-memoire-meta', JSON.stringify({ dernierId: l[l.length - 1].id, date: aujourdhuiIA() }));
    envoyer(
      'Voici tes souvenirs récents de nos discussions :\n' +
        nouveaux
          .slice(-15)
          .map(function (s) {
            return '- ' + s.texte;
          })
          .join('\n') +
        '\n\nRepère seulement ce qui est DURABLE (préférences, contraintes, façons de fonctionner) et pas déjà dans mon profil, puis propose au plus 4 ajouts à mon profil (outil proposer_ajout_profil). Si rien ne mérite d\'y être, dis-le en une phrase.',
      'Affine mon profil à partir de tes souvenirs (' + nouveaux.length + ').'
    );
  }

  // ===================== Développer une branche avec Claude (copier / coller) =====================
  // Sans API : tu copies une branche avec les bonnes instructions, tu la colles dans Claude
  // (ton abonnement), tu copies sa réponse — une liste avec retraits — et l'app crée les
  // sous-objectifs au bon endroit, après un aperçu. Un ajout peut être annulé d'un geste.
  var NIVEAUX_CLAUDE = [
    ['1', '1 niveau'],
    ['2', '2 niveaux'],
    ['3', '3 niveaux'],
    ['tout', "Jusqu'aux actions"],
  ];
  function niveauxClaude() {
    var v = lire('claude-niveaux');
    return NIVEAUX_CLAUDE.some(function (x) {
      return x[0] === v;
    })
      ? v
      : '3';
  }
  function parentPrincipal(n) {
    var ps = (n.parents || []).map(trouver).filter(Boolean);
    return ps[0] || null;
  }
  function enfantsDe(id) {
    return noeuds().filter(function (x) {
      return (x.parents || []).indexOf(id) >= 0;
    });
  }
  function cheminDe(n) {
    var ch = [];
    var vus = Object.create(null);
    var c = n;
    while (c && !vus[c.id] && ch.length < 30) {
      vus[c.id] = true;
      ch.unshift(c.title);
      c = parentPrincipal(c);
    }
    return ch.join(' > ');
  }
  function sousArbreTexte(n, profondeur, retrait, vus) {
    vus = vus || Object.create(null);
    if (profondeur <= 0 || vus[n.id]) return [];
    vus[n.id] = true;
    var lignes = [];
    enfantsDe(n.id).forEach(function (e) {
      lignes.push(retrait + '- ' + e.title + (fait(e) ? ' (fait)' : ''));
      lignes = lignes.concat(sousArbreTexte(e, profondeur - 1, retrait + '  ', vus));
    });
    return lignes;
  }

  function texteClaude(n, niveaux) {
    var auj = aujourdhuiIA();
    var t = '« ' + n.title + ' »';
    var p = parentPrincipal(n);
    var voisins = p
      ? enfantsDe(p.id)
          .filter(function (x) {
            return x.id !== n.id;
          })
          .map(function (x) {
            return x.title;
          })
      : [];
    var existants = sousArbreTexte(n, 4, '', null);
    var lignes = ["Aide-moi à développer mon arbre d'objectifs. Nous sommes le " + auj + '.', '', 'OBJECTIF À DÉVELOPPER : ' + t, 'Chemin depuis la racine : ' + cheminDe(n)];
    if (existants.length) {
      lignes.push('', 'Ses sous-objectifs actuels (ne les répète pas ; pour en ajouter sous l\'un d\'eux, recopie son titre à l\'identique) :');
      lignes = lignes.concat(existants.slice(0, 120));
    }
    if (voisins.length) lignes.push('', 'Objectifs voisins, déjà traités ailleurs (ne les duplique pas) : ' + voisins.slice(0, 20).join(' ; '));
    var pr = profil.trim();
    if (pr) lignes.push('', 'Qui je suis (pour adapter le plan) :', pr.length > 2500 ? pr.slice(0, 2500) + '…' : pr);
    lignes.push(
      '',
      'CE QUE JE VEUX',
      niveaux === 'tout'
        ? '- Décompose ' + t + " jusqu'à des actions concrètes, en autant de niveaux que nécessaire (5 au maximum)."
        : '- Décompose ' + t + ' sur ' + niveaux + ' niveau' + (niveaux === '1' ? '' : 'x') + '.',
      "- Ne juge pas la faisabilité : même si l'objectif dépasse ce qui est possible aujourd'hui, décompose-le. Ce qui dépend de connaissances qui n'existent pas encore devient une branche « recherche ».",
      '- Un sous-objectif est une condition NÉCESSAIRE pour atteindre son parent : 2 à 6 par niveau, concrets, sans chevauchement.',
      niveaux === '1' ? '- Des sous-objectifs clairs, chacun vérifiable.' : '- Le dernier niveau doit être des actions concrètes, faisables en une séance ou en une semaine.',
      '- Titres courts (moins de 80 caractères), en français.',
      '',
      'FORMAT DE RÉPONSE (obligatoire : mon application va le lire)',
      'Mets toute la liste dans UN SEUL bloc de code. Un tiret par ligne, 2 espaces de retrait par niveau. Le premier niveau, ce sont les sous-objectifs directs de ' + t + '.',
      'Tu peux ajouter à la fin d\'une ligne : [récurrent] pour une habitude, [cumulatif: 30] pour une chose à faire 30 fois, [essentiel] ou [important], [date: AAAA-MM-JJ] pour une date limite.',
      'Exemple :',
      '```',
      '- Sous-objectif A [essentiel]',
      '  - Étape A1',
      '    - Action concrète [récurrent]',
      '- Sous-objectif B',
      '```',
      'Après le bloc, explique tes choix principaux en quelques phrases.'
    );
    return lignes.join('\n');
  }

  // Lit une liste à retraits (tirets, puces ou numéros ; 2 ou 4 espaces, tabulations).
  // Ignore tout ce qui n'est pas un élément de liste (explications, titres…).
  function lireListe(texte) {
    var s = String(texte || '').replace(/\r/g, '');
    var bloc = s.match(/```[^\n]*\n([\s\S]*?)```/);
    if (bloc && /^\s*(?:[-*•+]|\d+[.)])\s+/m.test(bloc[1])) s = bloc[1];
    var racine = { enfants: [] };
    var pile = [{ retrait: -1, item: racine }];
    var total = 0;
    s.split('\n').forEach(function (ligne) {
      var m = ligne.replace(/\t/g, '    ').match(/^(\s*)(?:[-*•+]|\d+[.)])\s+(.+)$/);
      if (!m) return;
      var lu = lireTitre(m[2]);
      if (!lu.titre) return;
      var r = m[1].length;
      while (pile.length > 1 && pile[pile.length - 1].retrait >= r) pile.pop();
      var item = Object.assign({ enfants: [] }, lu);
      pile[pile.length - 1].item.enfants.push(item);
      pile.push({ retrait: r, item: item });
      total++;
    });
    return { enfants: racine.enfants, total: total };
  }
  function lireTitre(brut) {
    var t = String(brut);
    var r = { titre: '', type: null, cible: null, imp: null, date: null };
    t = t.replace(/\[([^\]]*)\]/g, function (tout, dedans) {
      var x = sansAccents(dedans).trim();
      var m;
      if ((m = x.match(/^(?:date(?: limite)?\s*:?\s*)?(\d{4}-\d{2}-\d{2})$/)) && dateValide(m[1])) r.date = m[1];
      else if (/^(recurrent|habitude)$/.test(x)) r.type = 'recurrent';
      else if ((m = x.match(/^cumulatif(?:\s*:?\s*(\d+))?/))) {
        r.type = 'cumulatif';
        r.cible = m[1] ? Math.max(1, Math.min(10000, parseInt(m[1], 10))) : null;
      } else if (/^terminal$/.test(x)) r.type = 'terminal';
      else if (/^essentiel$/.test(x)) r.imp = 3;
      else if (/^important$/.test(x)) r.imp = 2;
      else if (/^peu important$/.test(x)) r.imp = 1;
      else return tout; // crochets qui font partie du titre : on les garde
      return '';
    });
    t = t
      .replace(/\*\*|__|`/g, '')
      .replace(/^\[[ xX]\]\s*/, '') // case à cocher markdown
      .replace(/\s*[:：]\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    r.titre = t.slice(0, 120);
    return r;
  }

  // Compare la liste lue à l'arbre : un titre identique sous le même parent = objectif existant.
  function planAjout(cible, liste) {
    var nouveaux = 0;
    function marquer(items, parentExistant) {
      var deja = parentExistant ? enfantsDe(parentExistant.id) : [];
      return items.map(function (it) {
        var ex = deja.filter(function (e) {
          return sansAccents(e.title) === sansAccents(it.titre);
        })[0];
        if (!ex) nouveaux++;
        return Object.assign({}, it, { existant: ex || null, enfants: marquer(it.enfants, ex || null) });
      });
    }
    var items = marquer(liste.enfants, cible);
    return { items: items, nouveaux: nouveaux };
  }
  function appliquerAjout(cible, plan) {
    var crees = [];
    function creer(items, parent) {
      items.forEach(function (it) {
        var n = it.existant;
        if (!n) {
          n = window.newNode(it.titre, parent.id);
          n.cat = parent.cat || null; // même règle que quand tu relies à la main
          if (it.type) {
            n.otype = it.type;
            if (it.type === 'cumulatif') n.rep = { cur: 0, tgt: it.cible || 5 };
          }
          if (it.imp) n.imp = it.imp;
          if (it.date) n.deadline = it.date;
          window.nodes.push(n);
          crees.push(n.id);
        }
        creer(it.enfants, n);
      });
    }
    creer(plan.items, cible);
    enregistrerEtRedessiner();
    return crees;
  }
  function annulerAjout(ids) {
    var aRetirer = Object.create(null);
    ids.forEach(function (id) {
      aRetirer[id] = true;
    });
    var garde = window.nodes.filter(function (n) {
      return !aRetirer[n.id];
    });
    garde.forEach(function (n) {
      ['parents', 'deps'].forEach(function (k) {
        if (Array.isArray(n[k])) n[k] = n[k].filter(function (x) {
          return !aRetirer[typeof x === 'string' ? x : x && x.id];
        });
      });
      if (Array.isArray(n.rels)) n.rels = n.rels.filter(function (r) {
        return !(r && aRetirer[r.to || r.id || r.cible]);
      });
    });
    window.nodes.length = 0;
    Array.prototype.push.apply(window.nodes, garde);
    enregistrerEtRedessiner();
  }

  // ---------- Interface : un bloc dans le panneau d'un objectif + une fenêtre pour coller ----------
  var CSS_CLAUDE = [
    '#claude-modal{position:fixed;inset:0;z-index:60;background:rgba(26,23,20,.45);display:none;align-items:flex-end;justify-content:center}',
    '#claude-modal.open{display:flex}',
    '#claude-modal .cm{background:var(--s);width:100%;max-width:560px;max-height:88vh;overflow:auto;border-radius:16px 16px 0 0;padding:14px 16px 18px;box-shadow:0 -8px 30px rgba(0,0,0,.2)}',
    '#claude-modal textarea{width:100%;min-height:140px;font:13px/1.4 ui-monospace,Menlo,Consolas,monospace;padding:9px;border:1px solid var(--bd);border-radius:8px;background:var(--s2);color:var(--ink);box-sizing:border-box}',
    '#claude-modal .ap{font-size:13px;line-height:1.5;margin:8px 0;max-height:40vh;overflow:auto;border:1px solid var(--bd);border-radius:8px;padding:8px 10px;background:var(--bg)}',
    '#claude-modal .ap .ex{color:var(--i3)}',
    '#claude-modal .ap small{color:var(--i2)}',
  ].join('\n');
  var modal = null;
  var ciblePaste = null;
  var planEnCours = null;
  var dernierAjout = null;

  function installerClaude() {
    var st = document.createElement('style');
    st.textContent = CSS_CLAUDE;
    document.head.appendChild(st);
    var feuille = document.getElementById('sheet');
    if (!feuille || !window.MutationObserver) return;
    var injecter = function () {
      if (!feuille.classList.contains('open') || feuille.querySelector('[data-claude-bloc]')) return;
      if (!window.sel || !feuille.querySelector('#ren-i')) return; // seulement le panneau d'un objectif
      var bloc = document.createElement('div');
      bloc.setAttribute('data-claude-bloc', '1');
      bloc.innerHTML = htmlBlocClaude();
      var modifier = Array.prototype.filter.call(feuille.querySelectorAll('.lbl'), function (l) {
        return l.textContent.trim() === 'Modifier';
      })[0];
      if (modifier) feuille.insertBefore(bloc, modifier);
      else feuille.appendChild(bloc);
    };
    new MutationObserver(injecter).observe(feuille, { childList: true, attributes: true, attributeFilter: ['class'] });
    feuille.addEventListener('click', function (e) {
      var el = e.target.closest && e.target.closest('[data-claude]');
      if (!el) return;
      e.stopPropagation();
      var a = el.getAttribute('data-claude');
      var n = trouver(window.sel);
      if (!n) return;
      if (a === 'niveaux') {
        ecrire('claude-niveaux', el.getAttribute('data-v'));
        var b = feuille.querySelector('[data-claude-bloc]');
        if (b) b.innerHTML = htmlBlocClaude();
      } else if (a === 'copier') copierPourClaude(n, el);
      else if (a === 'coller') ouvrirCollage(n);
    });
  }
  function htmlBlocClaude() {
    var nv = niveauxClaude();
    var h = '<div class="lbl">Développer avec Claude</div><div class="tog" style="margin-bottom:6px">';
    NIVEAUX_CLAUDE.forEach(function (x) {
      h += '<span class="tg' + (nv === x[0] ? ' on' : '') + '" data-claude="niveaux" data-v="' + x[0] + '">' + x[1] + '</span>';
    });
    h += '</div><div class="ar"><button class="ab" data-claude="copier" style="flex:1">Copier pour Claude</button><button class="ab" data-claude="coller" style="flex:1">Coller la réponse</button></div>';
    h += '<div class="hint">Colle le texte dans Claude. Copie ensuite sa réponse, puis touche « Coller la réponse » : tu verras un aperçu avant que quoi que ce soit soit ajouté.</div>';
    return h;
  }
  function copierPourClaude(n, bouton) {
    var texte = texteClaude(n, niveauxClaude());
    var ok = function () {
      var avant = bouton.textContent;
      bouton.textContent = '✓ Copié';
      setTimeout(function () {
        bouton.textContent = avant;
      }, 2000);
    };
    var repli = function () {
      ouvrirModal(
        '<div class="lbl" style="margin-top:0">Copie ce texte pour Claude</div><div class="hint" style="margin-bottom:6px">Appuie longuement dans la zone, « Tout sélectionner », puis « Copier ».</div>' +
          '<textarea readonly id="claude-a-copier">' +
          echapper(texte) +
          '</textarea><div class="ar" style="margin-top:8px"><button class="ab" data-cm="fermer" style="flex:1">Fermer</button></div>'
      );
      var z = document.getElementById('claude-a-copier');
      z.focus();
      z.select();
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(texte).then(ok, repli);
      else repli();
    } catch (e) {
      repli();
    }
  }
  function ouvrirModal(html) {
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'claude-modal';
      modal.innerHTML = '<div class="cm"></div>';
      document.body.appendChild(modal);
      modal.addEventListener('click', surClicModal);
    }
    modal.querySelector('.cm').innerHTML = html;
    modal.classList.add('open');
  }
  function fermerModal() {
    if (modal) modal.classList.remove('open');
    planEnCours = null;
  }
  function ouvrirCollage(n) {
    ciblePaste = n;
    planEnCours = null;
    dernierAjout = null;
    ouvrirModal(
      '<div class="lbl" style="margin-top:0">Réponse de Claude, à ajouter sous « ' +
        echapper(n.title) +
        ' »</div>' +
        '<textarea id="claude-reponse" placeholder="Colle ici toute la réponse de Claude (le bloc de code suffit)."></textarea>' +
        '<div class="ar" style="margin-top:8px"><button class="ab" data-cm="presse-papiers" style="flex:1">Coller depuis le presse-papiers</button><button class="ab" data-cm="lire" style="flex:1">Lire la réponse</button></div>' +
        '<div id="claude-apercu"></div>' +
        '<div class="ar" style="margin-top:8px"><button class="ab" data-cm="fermer" style="flex:1">Fermer</button></div>'
    );
  }
  function htmlApercu(items, profondeur) {
    return items
      .map(function (it) {
        var tags = [];
        if (it.type) tags.push(NOMS_TYPES[it.type] + (it.cible ? ' ×' + it.cible : ''));
        if (it.imp) tags.push(NOMS_IMP[it.imp]);
        if (it.date) tags.push('avant le ' + jourCourt(it.date));
        return (
          '<div style="padding-left:' +
          profondeur * 14 +
          'px"' +
          (it.existant ? ' class="ex"' : '') +
          '>' +
          (it.existant ? '· ' : '+ ') +
          echapper(it.titre) +
          (tags.length ? ' <small>(' + echapper(tags.join(', ')) + ')</small>' : '') +
          (it.existant ? ' <small>(existe déjà)</small>' : '') +
          '</div>' +
          htmlApercu(it.enfants, profondeur + 1)
        );
      })
      .join('');
  }
  function lireReponse() {
    var z = document.getElementById('claude-reponse');
    var zone = document.getElementById('claude-apercu');
    if (!z || !zone || !ciblePaste) return;
    var liste = lireListe(z.value);
    if (!liste.total) {
      planEnCours = null;
      zone.innerHTML = '<div class="hint" style="margin-top:8px">Je ne trouve pas de liste dans ce texte. Vérifie que tu as copié la réponse de Claude en entier : une ligne par objectif, qui commence par un tiret.</div>';
      return;
    }
    var plan = planAjout(ciblePaste, liste);
    planEnCours = plan;
    if (plan.nouveaux > 400) {
      zone.innerHTML = '<div class="hint" style="margin-top:8px">' + plan.nouveaux + ' nouveaux objectifs : c\'est trop pour un seul ajout (400 au maximum). Demande à Claude de développer une branche plus petite.</div>';
      planEnCours = null;
      return;
    }
    zone.innerHTML =
      '<div class="ap">' +
      htmlApercu(plan.items, 0) +
      '</div>' +
      (plan.nouveaux
        ? '<div class="ar"><button class="ab g" data-cm="ajouter" style="flex:1">Ajouter ' + plan.nouveaux + ' objectif' + (plan.nouveaux > 1 ? 's' : '') + ' sous « ' + echapper(ciblePaste.title) + ' »</button></div>'
        : '<div class="hint">Tous ces objectifs existent déjà : rien à ajouter.</div>');
  }
  function surClicModal(e) {
    if (e.target === modal) return fermerModal();
    var el = e.target.closest && e.target.closest('[data-cm]');
    if (!el) return;
    var a = el.getAttribute('data-cm');
    if (a === 'fermer') return fermerModal();
    if (a === 'lire') return lireReponse();
    if (a === 'presse-papiers') {
      try {
        navigator.clipboard.readText().then(
          function (t) {
            document.getElementById('claude-reponse').value = t;
            lireReponse();
          },
          function () {
            el.textContent = 'Colle à la main (appui long)';
          }
        );
      } catch (err) {
        el.textContent = 'Colle à la main (appui long)';
      }
      return;
    }
    if (a === 'ajouter' && planEnCours && ciblePaste) {
      var ids = appliquerAjout(ciblePaste, planEnCours);
      dernierAjout = ids;
      planEnCours = null;
      if (typeof window.openSheet === 'function' && window.sel) window.openSheet();
      document.getElementById('claude-apercu').innerHTML =
        '<div class="hint" style="margin-top:8px">✓ ' +
        ids.length +
        ' objectif' +
        (ids.length > 1 ? 's ajoutés' : ' ajouté') +
        ' sous « ' +
        echapper(ciblePaste.title) +
        ' ».</div><div class="ar"><button class="ab r" data-cm="annuler" style="flex:1">Annuler cet ajout</button></div>';
      return;
    }
    if (a === 'annuler' && dernierAjout) {
      annulerAjout(dernierAjout);
      var nb = dernierAjout.length;
      dernierAjout = null;
      if (typeof window.openSheet === 'function' && window.sel) window.openSheet();
      document.getElementById('claude-apercu').innerHTML = '<div class="hint" style="margin-top:8px">Ajout annulé : ' + nb + ' objectif' + (nb > 1 ? 's retirés' : ' retiré') + '.</div>';
    }
  }

  // ===================== Questions pour mieux te connaître =====================
  // Une question à la fois, au rythme choisi dans Réglages. C'est le code qui choisit la
  // question (instantané, sans IA) ; ta réponse part à l'IA, qui propose d'en garder
  // l'essentiel dans ton profil. Ordre : d'abord les questions tirées de ton arbre
  // (objectifs en retard, grands objectifs), puis la banque ; une question passée revient
  // plus tard ; quand tout est répondu, l'IA invente une nouvelle question.
  var INTERVALLES = { jour: 1, '3jours': 3, semaine: 7 };
  var forcerQuestion = false;

  function aujourdhuiIA() {
    return typeof window.aujourdhui === 'function' ? window.aujourdhui() : new Date().toISOString().slice(0, 10);
  }
  function joursEntre(a, b) {
    return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);
  }
  function dateCourte(iso) {
    var p = String(iso).split('-');
    return p.length === 3 ? p[2] + '/' + p[1] : String(iso);
  }
  function lireQuestions() {
    var q = lireJSON('ia-questions', {}) || {};
    return { derniere: q.derniere || null, repondues: q.repondues || {}, passees: q.passees || {}, actuelle: q.actuelle || null };
  }
  function ecrireQuestions(q) {
    ecrire('ia-questions', JSON.stringify(q));
  }

  function questionsDeLArbre() {
    var arbre = preparerArbre();
    var auj = aujourdhuiIA();
    var retards = [];
    var racines = [];
    arbre.ordre.forEach(function (n) {
      if (fait(n)) return;
      if (n.deadline && n.deadline < auj && !n.ext) {
        retards.push({
          id: 'retard:' + n.id + ':' + n.deadline,
          q: '« ' + n.title + ' » devait être fait pour le ' + dateCourte(n.deadline) + ". Qu'est-ce qui a bloqué, et qu'est-ce qui t'aiderait à le finir ?",
        });
      }
      if (!arbre.parentsValides(n).length && arbre.aDesEnfants[n.id]) {
        racines.push({ id: 'pourquoi:' + n.id, q: 'Pourquoi « ' + n.title + ' » compte autant pour toi ? À quoi verras-tu que c\'est réussi ?' });
      }
    });
    return retards.slice(0, 5).concat(racines);
  }

  function candidatsQuestions() {
    return questionsDeLArbre().concat(BANQUE_QUESTIONS);
  }
  function prochaineQuestion(q, exclure) {
    var liste = candidatsQuestions()
      .filter(function (c) {
        return !q.repondues[c.id] && c.id !== exclure;
      })
      .map(function (c, i) {
        return { c: c, i: i, p: q.passees[c.id] || 0 };
      })
      .sort(function (a, b) {
        return a.p - b.p || a.i - b.i; // jamais passées d'abord, dans l'ordre
      });
    return liste.length ? liste[0].c : null;
  }
  // La question affichée reste la même tant que tu n'y as pas répondu ou que tu ne l'as pas passée.
  function questionActuelle() {
    var q = lireQuestions();
    if (q.actuelle && !q.repondues[q.actuelle]) {
      var c = candidatsQuestions().filter(function (x) {
        return x.id === q.actuelle;
      })[0];
      if (c) return c;
    }
    var n = prochaineQuestion(q, null);
    q.actuelle = n ? n.id : null;
    ecrireQuestions(q);
    return n; // null : toutes les questions prêtes ont une réponse
  }
  function questionDue() {
    if (forcerQuestion) return true;
    var jours = INTERVALLES[CONFIG.QUESTIONS];
    if (!jours) return false;
    var q = lireQuestions();
    return !q.derniere || joursEntre(q.derniere, aujourdhuiIA()) >= jours;
  }
  function majBadge() {
    if (bouton) bouton.textContent = 'Assistant IA' + (questionDue() || tachesANoter().length ? ' •' : '');
  }

  function htmlQuestion() {
    if (!questionDue()) return '';
    var c = questionActuelle();
    var h = '<div class="ia-question"><div class="lbl">Pour mieux te connaître</div>';
    if (c) {
      h += '<div class="ia-q">' + echapper(c.q) + '</div>';
      h += '<textarea class="ia-saisie" id="ia-reponse" rows="2" placeholder="Ta réponse, même courte…" style="width:100%"></textarea>';
      h +=
        '<div class="tog" style="margin-top:6px"><button class="ab g" data-ia="q-repondre">Répondre</button>' +
        '<span class="tg" data-ia="q-autre">Une autre question</span><span class="tg" data-ia="q-plus-tard">Pas maintenant</span></div>';
    } else {
      h += '<div class="hint">Tu as répondu à toutes mes questions toutes prêtes.</div>';
      h +=
        '<div class="tog" style="margin-top:6px"><button class="ab" data-ia="q-ia">L\'IA invente une nouvelle question</button>' +
        '<span class="tg" data-ia="q-plus-tard">Pas maintenant</span></div>';
    }
    return h + '</div>';
  }
  function majQuestion() {
    var el = document.getElementById('ia-question');
    if (el) el.innerHTML = htmlQuestion();
    majBadge();
  }
  function questionTraitee() {
    var q = lireQuestions();
    q.derniere = aujourdhuiIA();
    ecrireQuestions(q);
    forcerQuestion = false;
    majQuestion();
  }

  async function repondreQuestion() {
    var champ = document.getElementById('ia-reponse');
    var reponse = champ ? champ.value.trim() : '';
    var c = questionActuelle();
    if (!c || !reponse || enCours) return;
    var q = lireQuestions();
    q.repondues[c.id] = aujourdhuiIA();
    q.actuelle = null;
    ecrireQuestions(q);
    questionTraitee();
    fil.push({ id: nid(), qui: 'info', texte: 'Question : ' + c.q });
    var reussi = await envoyer(
      "Tu m'as posé cette question pour mieux me connaître : « " +
        c.q +
        ' »\nMa réponse : ' +
        reponse +
        "\n\nRetiens-en 1 à 3 faits durables et propose de les ajouter à mon profil (outil proposer_ajout_profil), chacun en une phrase courte. " +
        "Si ma réponse montre qu'un changement dans mon arbre m'aiderait, propose-le aussi. Réponds en une ou deux phrases.",
      reponse
    );
    if (!reussi) {
      // Sans IA, la réponse n'est pas perdue : elle va telle quelle dans le profil.
      ajouterAuProfil(c.q + ' → ' + reponse);
      fil.push({ id: nid(), qui: 'info', texte: 'IA indisponible : ta réponse a été ajoutée telle quelle à ton profil.' });
      rendreFil();
    }
  }
  function autreQuestion() {
    var c = questionActuelle();
    if (c) {
      var q = lireQuestions();
      q.passees[c.id] = (q.passees[c.id] || 0) + 1;
      var n = prochaineQuestion(q, c.id);
      q.actuelle = n ? n.id : null;
      ecrireQuestions(q);
    }
    majQuestion();
  }
  function questionDeLIA() {
    questionTraitee();
    envoyer(
      "Pose-moi UNE question courte et précise pour mieux me connaître, sur un point important que mon profil ne couvre pas encore (rythme, blocages, motivations, méthodes, projets). Écris seulement la question, sans utiliser d'outil.",
      'Pose-moi une nouvelle question pour mieux me connaître.'
    );
  }

  // ===================== Interface =====================
  var CSS = [
    '#ia-panel{max-height:82%}',
    '.ia-onglets{display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap}',
    '.ia-etat{font-size:11px;color:var(--i3);cursor:pointer;white-space:nowrap}',
    '.ia-alerte{border:1px solid #C0392B;color:#C0392B;border-radius:8px;padding:8px 10px;font-size:12.5px;margin-bottom:8px}',
    '.ia-alerte code{display:block;margin-top:4px;font-family:monospace;color:var(--ink)}',
    '.ia-fil{display:flex;flex-direction:column;gap:8px;max-height:40vh;overflow-y:auto;margin-bottom:8px;padding:2px}',
    '.ia-moi{align-self:flex-end;max-width:85%;background:#E6F0FA;padding:8px 10px;border-radius:10px;font-size:13px;white-space:pre-wrap}',
    '.ia-ia{align-self:flex-start;max-width:96%;background:var(--s2);padding:8px 10px;border-radius:10px;font-size:13px}',
    '.ia-ia .ia-txt{white-space:pre-wrap}',
    '.ia-info{align-self:center;font-size:11px;color:var(--i3)}',
    '.ia-carte{background:var(--s);border:1px solid var(--bd);border-radius:8px;padding:8px;margin-top:6px}',
    '.ia-carte .ia-lib{font-weight:700;margin-bottom:3px}',
    '.ia-carte ol{margin:4px 0 4px 18px}',
    '.ia-err{color:#C0392B;font-size:12px}',
    '.ia-rapides{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px}',
    '.ia-saisie{flex:1;min-width:0;padding:8px 11px;border:1px solid var(--bd);border-radius:8px;background:var(--s2);font-family:inherit;font-size:14px;color:var(--ink);resize:vertical;min-height:42px;outline:none}',
    '.ia-saisie:focus,.ia-champ:focus{border-color:var(--ac)}',
    '.ia-champ{width:100%;min-width:0;padding:8px 10px;border:1px solid var(--bd);border-radius:8px;background:var(--s2);font-family:inherit;font-size:13px;color:var(--ink);outline:none}',
    'textarea.ia-champ{resize:vertical}',
    '.ia-ligne{padding:8px 10px;background:var(--s2);border-radius:8px;margin-bottom:6px}',
    '.ia-sugg{display:flex;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid var(--bd);border-radius:8px;margin-top:5px;cursor:pointer;font-size:12.5px;background:var(--s)}',
    '.ia-sugg:hover{background:var(--bg)}',
    '.ia-reglages{display:grid;grid-template-columns:1fr 1fr;gap:8px}',
    '.ia-question{border:1px solid var(--ac);border-radius:10px;padding:9px 10px;margin-bottom:8px;background:var(--s)}',
    '.ia-q{font-size:14px;font-weight:600;margin:4px 0 6px}',
    '.ia-jour{display:grid;grid-template-columns:auto 1fr;gap:3px 10px;align-items:baseline;font-size:13px}',
    '.ia-jour .h{font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--i2)}',
    '.ia-jour .c{color:var(--i2)}',
    '.ia-jour .l{color:var(--i3);font-style:italic}',
    '.ia-jour .b{font-weight:600}',
    '.ia-jour small{color:var(--i3);font-weight:400}',
    '.ia-souv{display:flex;gap:8px;align-items:flex-start;padding:6px 8px;background:var(--s2);border-radius:8px;margin-bottom:5px;font-size:12.5px}',
    '.ia-souv span{flex:1}',
    '.ia-souv small{color:var(--i3);white-space:nowrap}',
    '.ia-x{border:0;background:none;color:var(--i3);font-size:16px;cursor:pointer;padding:0 4px;line-height:1}',
    '.ia-notice{border:1px solid var(--gr);color:var(--gr);border-radius:8px;padding:7px 10px;margin-bottom:8px;font-size:12.5px}',
  ].join('\n');

  var onglet = 'discuter';
  var jourVu = 0; // onglet Journée : 0 = aujourd'hui, 1 = demain…
  var effacerArme = false;
  var fil = [];
  var historique = [];
  var enCours = false;
  var erreur = null;
  var etat = null;
  var compteur = 0;
  var panneau, bouton;

  function nid() {
    return 'm' + Date.now() + '-' + compteur++;
  }

  function initialiser() {
    var style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    var barre = document.querySelector('.bar');
    bouton = document.createElement('button');
    bouton.className = 'bs';
    bouton.id = 'ia-btn';
    bouton.textContent = 'Assistant IA';
    bouton.onclick = function () {
      if (panneau.classList.contains('open')) fermer();
      else ouvrir();
    };
    if (barre) barre.insertBefore(bouton, document.getElementById('cats-btn') || null);
    // Dans l'APK, un bouton ramène à l'app d'habitudes (même stockage, page index.html)
    if (barre && (window.Capacitor || habitudesDispo())) {
      var versHabitudes = document.createElement('button');
      versHabitudes.className = 'bs';
      versHabitudes.id = 'ia-habitudes';
      versHabitudes.textContent = 'Habitudes';
      versHabitudes.onclick = function () {
        location.replace('index.html');
      };
      barre.insertBefore(versHabitudes, barre.firstChild);
    }
    // Page restaurée depuis le cache du navigateur : on la recharge pour relire le stockage à jour
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) location.reload();
    });
    majBadge(); // un point « • » sur le bouton quand une question t'attend
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) majBadge();
    });

    panneau = document.createElement('div');
    panneau.className = 'sheet';
    panneau.id = 'ia-panel';
    (document.querySelector('.app') || document.body).appendChild(panneau);
    panneau.addEventListener('click', surClic);
    panneau.addEventListener('input', surSaisie);
    panneau.addEventListener('change', surSaisie);
    panneau.addEventListener('keydown', function (e) {
      if (e.target && e.target.id === 'ia-saisie' && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        envoyer(e.target.value);
      }
    });

    // Quand l'app ouvre son propre panneau, le nôtre se ferme (ils occupent la même place)
    var feuille = document.getElementById('sheet');
    if (feuille && window.MutationObserver) {
      new MutationObserver(function () {
        if (feuille.classList.contains('open')) fermer();
      }).observe(feuille, { attributes: true, attributeFilter: ['class'] });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && panneau.classList.contains('open')) fermer();
    });
    installerClaude(); // « Développer avec Claude » dans le panneau de chaque objectif
    if (location.hash === '#ia') ouvrir();
  }

  function ouvrir() {
    if (typeof window.closeSheet === 'function') window.closeSheet();
    panneau.classList.add('open');
    bouton.classList.add('active');
    rendre();
    // On ne contacte Ollama et le hub qu'à l'ouverture, jamais au chargement de la page.
    if (!etat || !etat.ok) verifier();
    chargerDevoirs().then(majApresDevoirs);
    if (habitudesDispo()) chargerDonneesHub().then(majApresDevoirs);
    // Une discussion d'une session précédente pas encore résumée ? On la range dans la mémoire.
    if (!fil.length && lireJSON('ia-a-resumer', null)) {
      resumerEnAttente().then(function (n) {
        if (!n) return;
        fil.push({ id: nid(), qui: 'info', texte: "J'ai noté " + n + ' souvenir' + (n > 1 ? 's' : '') + ' de notre dernière discussion (Réglages → Mémoire).' });
        rendreFil();
      });
    }
  }

  function majApresDevoirs() {
    if (!panneau.classList.contains('open')) return;
    if (onglet === 'ranger' || (onglet === 'revisions' && !formEval)) return rendre();
    majRapides();
  }
  function majRapides() {
    var r = document.getElementById('ia-rapides');
    if (r) r.innerHTML = htmlRapides();
  }
  function fermer() {
    if (!panneau) return;
    panneau.classList.remove('open');
    bouton.classList.remove('active');
    resumerEnAttente(); // en arrière-plan ; repris à la prochaine ouverture s'il est interrompu
  }

  function verifier() {
    etat = null;
    rendreEntete();
    var enLigne = appelerHub('/api/ia/etat')
      .then(function (r) {
        etatEnLigne = r;
      })
      .catch(function () {
        etatEnLigne = null;
      });
    var local = verifierOllama()
      .then(function (r) {
        etat = r;
      })
      .catch(function (e) {
        etat = { ok: false, erreur: e.message, conseil: e.conseil };
      });
    return Promise.all([enLigne, local]).then(function () {
      rendreEntete();
      afficherErreur();
    });
  }

  function rendre() {
    var h = '<div class="sh-h"><span class="sh-dot" style="background:#1A8A8A"></span><span class="sh-t">Assistant IA</span>';
    h += '<span class="ia-etat" id="ia-etat" data-ia="verifier" title="Revérifier"></span>';
    h += '<button class="sh-x" data-ia="fermer">×</button></div>';
    h += '<div class="ia-onglets">';
    [
      ['discuter', 'Discuter'],
      ['journee', 'Journée'],
      ['revisions', 'Révisions'],
      ['ranger', 'Ranger'],
      ['reglages', 'Réglages'],
    ].forEach(function (o) {
      h += '<span class="tg' + (onglet === o[0] ? ' on' : '') + '" data-ia="onglet" data-o="' + o[0] + '">' + o[1] + '</span>';
    });
    h += '</div><div id="ia-alerte"></div><div id="ia-corps"></div>';
    panneau.innerHTML = h;
    rendreEntete();
    afficherErreur();
    var corps = document.getElementById('ia-corps');
    if (onglet === 'discuter') {
      corps.innerHTML = htmlDiscuter();
      rendreFil();
    } else if (onglet === 'ranger') {
      corps.innerHTML = htmlRanger();
    } else if (onglet === 'journee') {
      corps.innerHTML = htmlJournee();
    } else if (onglet === 'revisions') {
      corps.innerHTML = htmlRevisions();
    } else {
      corps.innerHTML = htmlReglages();
      majTokens();
    }
  }

  function rendreEntete() {
    var el = document.getElementById('ia-etat');
    if (!el) return;
    if (etat !== null && enLigneActif()) {
      el.textContent = '● en ligne · ' + String(etatEnLigne.modeles && etatEnLigne.modeles[0] ? etatEnLigne.modeles[0] : 'Groq').replace(/^.*\//, '');
      el.style.color = '#2E7D52';
      return;
    }
    el.textContent = etat === null ? '… vérification' : etat.ok ? '● ' + CONFIG.MODELE + ' prêt' : '● hors service';
    el.style.color = etat && etat.ok ? '#2E7D52' : etat ? '#C0392B' : '';
  }

  function afficherErreur() {
    var el = document.getElementById('ia-alerte');
    if (!el) return;
    var h = '';
    if (etat && !etat.ok && !enLigneActif()) {
      if (etat.erreur) h += '<div class="ia-alerte">' + echapper(etat.erreur) + '<br><small>' + echapper(etat.conseil) + '</small></div>';
      else {
        h += '<div class="ia-alerte">Modèle(s) à télécharger. Dans Termux :';
        etat.manquants.forEach(function (m) {
          h += '<code>ollama pull ' + echapper(m) + '</code>';
        });
        h += '</div>';
      }
    }
    if (erreur) {
      h += '<div class="ia-alerte">' + echapper(erreur.message) + (erreur.conseil ? '<br><small>' + echapper(erreur.conseil) + '</small>' : '');
      if (erreur.repli) h += '<div class="tog" style="margin-top:6px"><span class="tg" data-ia="repli-local">Réessayer avec l\'IA du téléphone (lent)</span></div>';
      h += '</div>';
    }
    el.innerHTML = h;
  }

  // ---------- Onglet Discuter ----------
  function htmlDiscuter() {
    var arbre = preparerArbre();
    var options = arbre.ordre
      .filter(function (n) {
        return !fait(n);
      })
      .map(function (n) {
        return '<option value="' + echapper(n.id) + '">' + echapper(n.title) + '</option>';
      })
      .join('');
    return (
      '<div id="ia-question">' +
      htmlQuestion() +
      '</div>' +
      '<div class="ia-fil" id="ia-fil"></div>' +
      '<div class="ia-rapides" id="ia-rapides">' +
      htmlRapides() +
      '</div>' +
      '<div class="ar"><select class="ia-champ" id="ia-decomp" style="flex:1"><option value="">Décomposer un objectif…</option>' +
      options +
      '</select><button class="ab" data-ia="decomposer">OK</button></div>' +
      '<div class="ar"><textarea class="ia-saisie" id="ia-saisie" rows="2" placeholder="Écris à ton assistant… (Entrée pour envoyer)"></textarea>' +
      '<button class="ab" data-ia="envoyer">Envoyer</button></div>'
    );
  }

  function evalsSansPlan() {
    return evaluationsAVenir().filter(function (ev) {
      return !ev.plan && ev.dans <= 14;
    }).length;
  }
  function htmlRapides() {
    var n = devoirsEnAttente().length;
    return (
      (n ? '<span class="tg" data-ia="rapide-devoirs">Ranger mes devoirs Pronote (' + n + ')</span>' : '') +
      '<span class="tg" data-ia="rapide-libres">Ranger les objectifs libres</span>' +
      '<span class="tg" data-ia="rapide-semaine">Proposer ma semaine</span>' +
      (habitudesDispo() ? '<span class="tg" data-ia="planifier" data-j="' + (maintenantMin() < 17 * 60 ? 0 : 1) + '">' + (maintenantMin() < 17 * 60 ? 'Planifier ma journée' : 'Planifier demain') + '</span>' : '') +
      (habitudesDispo() && evalsSansPlan() ? '<span class="tg" data-ia="rapide-revisions">Planifier mes révisions (' + evalsSansPlan() + ')</span>' : '') +
      '<span class="tg" data-ia="q-maintenant">Pose-moi une question</span>' +
      (souvenirsDepuisAffinage().length >= 8 ? '<span class="tg" data-ia="affiner">Affiner mon profil (' + souvenirsDepuisAffinage().length + ' souvenirs)</span>' : '')
    );
  }

  function rendreFil() {
    var el = document.getElementById('ia-fil');
    if (!el) return;
    var h = '';
    if (!fil.length) {
      h +=
        '<div class="hint">Exemples : « Décompose mon objectif principal », « Range mes objectifs libres », « J\'ai fini les exercices de suites », « Je bloque sur ma motivation le soir ».</div>';
    }
    fil.forEach(function (e) {
      if (e.qui === 'moi') {
        h += '<div class="ia-moi">' + echapper(e.texte) + '</div>';
        return;
      }
      if (e.qui === 'info') {
        h += '<div class="ia-info">' + echapper(e.texte) + '</div>';
        return;
      }
      h += '<div class="ia-ia"><div class="ia-txt">' + echapper(e.texte) + '</div>';
      if (e.contextePlein) h += '<div class="ia-err">Contexte presque plein : le début a pu être coupé. Raccourcis ton profil ou augmente le contexte dans Réglages.</div>';
      var enAttente = 0;
      (e.propositions || []).forEach(function (p) {
        h += '<div class="ia-carte"><div class="ia-lib">' + echapper(p.libelle) + '</div>';
        if (p.nom === 'decomposer') {
          h += '<ol>';
          listeSous(p.args).forEach(function (s) {
            h += '<li>' + echapper(s.titre) + (s.type ? ' <span class="hint">(' + echapper(s.type) + ')</span>' : '') + '</li>';
          });
          h += '</ol>';
        }
        if (p.nom === 'planifier_revision' && p.plan && p.plan.seances && !p.erreur) h += htmlSeances(p.plan.seances, false) + htmlNotes(p.plan.notes);
        if (p.raison) h += '<div class="hint">' + echapper(p.raison) + '</div>';
        if (p.erreur) h += '<div class="ia-err">Impossible à appliquer : ' + echapper(p.erreur) + '</div>';
        else if (p.statut === 'en attente') {
          enAttente++;
          h +=
            '<div class="tog" style="margin-top:6px"><button class="ab g" data-ia="valider" data-e="' +
            e.id +
            '" data-p="' +
            p.cle +
            '">Valider</button><button class="ab r" data-ia="refuser" data-e="' +
            e.id +
            '" data-p="' +
            p.cle +
            '">Refuser</button></div>';
        } else {
          h += '<div class="' + (p.statut === 'erreur' ? 'ia-err' : 'hint') + '">' + echapper(p.statut + (p.detail ? ' : ' + p.detail : '')) + '</div>';
        }
        h += '</div>';
      });
      if (enAttente > 1) h += '<div class="tog" style="margin-top:6px"><button class="ab" data-ia="tout-valider" data-e="' + e.id + '">Tout valider</button></div>';
      h += '</div>';
    });
    if (enCours) h += '<div class="hint">L\'IA réfléchit… (la première réponse est plus lente)</div>';
    el.innerHTML = h;
    el.scrollTop = el.scrollHeight;
  }

  // texte : ce qui part à l'IA ; affiche : ce qui apparaît dans la discussion (par défaut, le même).
  // opts.jours : journées à montrer à l'IA (sinon, devinées d'après le message).
  // Renvoie true si l'IA a répondu.
  async function envoyer(texte, affiche, opts) {
    opts = opts || {};
    texte = String(texte || '').trim();
    if (!texte || enCours) return false;
    if (onglet !== 'discuter') {
      onglet = 'discuter';
      rendre();
    }
    var saisie = document.getElementById('ia-saisie');
    if (saisie) saisie.value = '';
    erreur = null;
    enCours = true;
    if (!opts.dejaAffiche) fil.push({ id: nid(), qui: 'moi', texte: affiche || texte });
    rendreFil();
    afficherErreur();
    var reussi = true;
    try {
      var arbre = preparerArbre();
      arbre.blocs = {};
      arbre.journees = {};
      arbre.souvenirs = {};
      arbre.evals = {};
      var attente = devoirsEnAttente();
      attente.slice(0, 15).forEach(function (d, i) {
        arbre.devoirs['D' + (i + 1)] = d;
      });
      var ctx = await arbreUtile(arbre, texte);
      // Les journées ne sont montrées (avec leurs outils) que si le message en parle : message plus court, IA plus rapide.
      var avecJournee = habitudesDispo() && !!(opts.jours || MOTS_JOURNEE.test(texte));
      if (habitudesDispo()) {
        // emploi du temps et devoirs : pour les journées et pour repérer les évaluations
        var auj = aujourdhuiISO();
        await chargerCours(auj, J.ajouterJours(auj, HORIZON_REV));
        var tousDevoirs = await chargerTousDevoirs();
        if (avecJournee) {
          ctx.texteJournees = texteJournees(opts.jours || joursDemandes(texte), arbre);
          ctx.texteAFaire = texteAFaire(arbre, tousDevoirs);
        }
        nettoyerRevisions();
        ctx.texteEvaluations = texteEvaluations(arbre);
      }
      var souvenirs = [];
      try {
        souvenirs = await souvenirsPour(texte);
      } catch (e) {
        souvenirs = lireMemoire().slice(-2);
      }
      ctx.texteSouvenirs = texteSouvenirs(souvenirs, arbre);
      var messages = [{ role: 'system', content: promptSysteme() }]
        .concat(couperHistorique(historique, CONFIG.MESSAGES_GARDES))
        .concat([{ role: 'user', content: texteContexte(arbre, ctx) + '\n\n=== MESSAGE DE ' + P.toUpperCase() + ' ===\n' + texte }]);
      var rep = await discuter(messages, outils(attente.length > 0, avecJournee, habitudesDispo()), { moteur: opts.moteur });
      var appels = rep.message.tool_calls || [];
      var t = Date.now();
      var props = appels.map(function (a, i) {
        return Object.assign({ cle: t + '-' + i, statut: 'en attente' }, normaliser(a, arbre));
      });
      var msgA = { role: 'assistant', content: rep.message.content || '' };
      if (appels.length) msgA.tool_calls = appels;
      historique.push({ role: 'user', content: texte }, msgA);
      // La mémoire s'écrit tout de suite, sans validation (tu peux l'effacer dans Réglages)
      props.forEach(function (p) {
        var o = PAR_NOM[p.nom];
        if (!o || !o.auto || p.erreur) return;
        try {
          executer(p);
          p.statut = 'enregistré';
          historique.push({ role: 'tool', tool_name: p.nom, content: 'Enregistré.' });
        } catch (err) {
          p.statut = 'erreur';
          p.detail = err.message;
        }
      });
      fil.push({
        id: nid(),
        qui: 'ia',
        texte: (rep.message.content || '').trim() || (props.length ? 'Voici ce que je propose :' : '(pas de réponse)'),
        propositions: props,
        contextePlein: rep.contextePlein,
        moteur: rep.moteur,
      });
      noterAResumer();
    } catch (e) {
      erreur = { message: e.message, conseil: e.conseil, repli: !!e.repli && opts.moteur !== 'local', texte: texte, affiche: affiche };
      reussi = false;
    }
    enCours = false;
    rendreFil();
    afficherErreur();
    majRapides();
    return reussi;
  }

  function traiter(eid, cle, accepter) {
    var e = fil.filter(function (x) {
      return x.id === eid;
    })[0];
    if (!e) return;
    var p = e.propositions.filter(function (x) {
      return x.cle === cle;
    })[0];
    if (!p || p.statut !== 'en attente' || p.erreur) return;
    if (!accepter) {
      p.statut = 'refusée';
      historique.push({ role: 'tool', tool_name: p.nom, content: 'Refusé par ' + P + '.' });
      return;
    }
    try {
      executer(p);
      p.statut = 'appliquée';
      historique.push({ role: 'tool', tool_name: p.nom, content: 'Validé par ' + P + ' et appliqué.' });
    } catch (err) {
      p.statut = 'erreur';
      p.detail = err.message;
    }
  }

  // ---------- Onglet Journée ----------
  function htmlJournee() {
    if (!habitudesDispo()) {
      return (
        '<div class="hint">Pour que l\'IA voie et organise tes journées, ouvre l\'arbre depuis ton app d\'habitudes (onglet <b>Arbre</b>) : ' +
        'les deux apps partagent alors les mêmes données. Ici, elle ne voit que ton arbre.</div>'
      );
    }
    var auj = aujourdhuiISO();
    var iso = J.ajouterJours(auj, jourVu);
    var h = '<div class="ia-onglets">';
    for (var k = 0; k < 7; k++) {
      var lib = k === 0 ? "Aujourd'hui" : k === 1 ? 'Demain' : J.nomJour(J.ajouterJours(auj, k)).slice(0, 3) + ' ' + J.ajouterJours(auj, k).slice(8);
      h += '<span class="tg' + (jourVu === k ? ' on' : '') + '" data-ia="jour" data-j="' + k + '">' + echapper(lib) + '</span>';
    }
    h += '</div>';
    var j = composerJournee(iso);
    h = htmlTemps() + h;
    h += '<div class="lbl" style="margin-top:0">' + echapper(j.nom) + ' · semaine ' + j.parite + '</div>';
    var lignes = [];
    j.cours.forEach(function (c) {
      lignes.push({ t: c.debut, h: c.debut + '–' + c.fin, html: '<span class="c">' + echapper(c.matiere) + (c.salle ? ' <small>' + echapper(c.salle) + '</small>' : '') + (c.annule ? ' <small>(annulé)</small>' : '') + (c.controle ? ' <small>(contrôle)</small>' : '') + '</span>' });
    });
    j.blocs.forEach(function (b) {
      var detail = b.habitudes.length ? ' <small>' + echapper(b.habitudes.slice(0, 4).join(', ') + (b.habitudes.length > 4 ? '…' : '')) + '</small>' : '';
      lignes.push({ t: b.debut, h: b.debut + '–' + b.fin, html: '<span class="b">' + echapper(b.nom) + '</span>' + (b.rev ? ' <small>(révision)</small>' : b.ia ? ' <small>(IA)</small>' : '') + (b.fait ? ' <small>✓</small>' : '') + detail });
    });
    j.trous.forEach(function (tr) {
      lignes.push({ t: tr.debut, h: tr.debut + '–' + tr.fin, html: '<span class="l">libre' + (tr.lycee ? ', au lycée' : '') + ' · ' + tr.duree + ' min</span>' });
    });
    lignes.sort(function (a, b) {
      return a.t.localeCompare(b.t);
    });
    h += lignes.length
      ? '<div class="ia-jour">' + lignes.map(function (l) {
          return '<span class="h">' + l.h + '</span><span>' + l.html + '</span>';
        }).join('') + '</div>'
      : '<div class="hint">Rien de prévu ce jour-là.</div>';
    if (coursCache.ok === false) h += '<div class="hint" style="margin-top:6px">Cours Pronote inconnus : le hub ne répond pas (Termux).</div>';
    var aRendre = (devoirsTousCache.liste || []).filter(function (dv) {
      return !dv.faitPronote && dv.pourLe > iso && dv.pourLe <= J.ajouterJours(iso, 3);
    });
    if (aRendre.length) {
      h += '<div class="lbl">À rendre dans les 3 jours</div>';
      aRendre.forEach(function (dv) {
        h += '<div class="hint">' + echapper(joliMatiere(dv.matiere) + ' pour le ' + jourCourt(dv.pourLe) + ' : ' + String(dv.description || '').replace(/\s+/g, ' ').slice(0, 80)) + '</div>';
      });
    }
    h += '<div class="tog" style="margin-top:10px"><button class="ab" data-ia="planifier" data-j="' + jourVu + '">Planifier cette journée avec l\'IA</button></div>';
    h += '<div class="hint" style="margin-top:6px">Les changements ne touchent que ce jour-là. Pour les annuler, ouvre l\'éditeur de journée de ton app d\'habitudes.</div>';
    return h;
  }
  function chargerDonneesHub() {
    var auj = aujourdhuiISO();
    return Promise.all([chargerCours(auj, J.ajouterJours(auj, HORIZON_REV)), chargerTousDevoirs()]);
  }
  function chargerJournee() {
    if (!habitudesDispo()) return;
    chargerDonneesHub().then(function () {
      if (panneau.classList.contains('open') && (onglet === 'journee' || onglet === 'revisions')) rendre();
    });
  }

  // ---------- Combien de temps ça t'a pris ? (en haut de l'onglet Journée) ----------
  function htmlTemps() {
    var l = tachesANoter();
    if (!l.length) return '';
    var h = '<div class="ia-question"><div class="lbl" style="margin-top:0">Combien de temps ça t\'a pris ?</div><div class="hint">Pour que l\'app apprenne ton vrai rythme et corrige les prochaines estimations.</div>';
    l.slice(0, 3).forEach(function (b) {
      var e = b.estime || b.duree;
      var choix = [arrondi5(e * 0.7), e, arrondi5(e * 1.5), arrondi5(e * 2)].filter(function (v, i, t) {
        return v >= 5 && t.indexOf(v) === i;
      });
      var attrs = ' data-iso="' + echapper(b.iso) + '" data-id="' + echapper(b.id) + '"';
      h += '<div style="margin-top:8px"><b style="font-size:13px">' + echapper(b.nom) + '</b> <small class="hint">' + echapper(J.nomJour(b.iso)) + (b.fait ? ' · cochée' : '') + ' · estimé ' + e + ' min</small>';
      h += '<div class="tog" style="margin-top:4px;align-items:center">';
      choix.forEach(function (v) {
        h += '<span class="tg" data-ia="temps" data-m="' + v + '"' + attrs + '>' + dureeTexte(v) + '</span>';
      });
      h += '<input class="ia-champ" type="number" min="5" max="600" step="5" placeholder="min" style="width:72px" id="ia-tps-' + echapper(b.id) + '">';
      h += '<span class="tg" data-ia="temps-ok"' + attrs + '>OK</span><span class="tg" data-ia="temps" data-m="0"' + attrs + '>Pas fait</span></div></div>';
    });
    if (l.length > 3) h += '<div class="hint" style="margin-top:6px">… et ' + (l.length - 3) + ' autre' + (l.length > 4 ? 's' : '') + ' ensuite.</div>';
    return h + '</div>';
  }

  // ---------- Onglet Révisions ----------
  var apercusRev = Object.create(null); // clé d'évaluation → plan calculé, pas encore écrit
  var noticeRev = null;
  var formEval = false;
  var SOURCES_EVAL = { cours: 'emploi du temps Pronote', devoir: 'devoir Pronote', manuelle: 'ajoutée à la main', plan: 'déjà planifiée', ia: "ajoutée par l'IA" };
  function jourAbrege(iso) {
    return J.nomJour(iso).replace(/^(\S{3})\S*/, '$1.');
  }
  function htmlSeances(seances, avecEtat) {
    if (!seances.length) return '';
    return (
      '<div class="ia-jour" style="margin:6px 0">' +
      seances
        .map(function (s) {
          var e = avecEtat ? etatSeance(s) : null;
          var debut = e && e.b ? e.b.debut : s.debut;
          return (
            '<span class="h">' +
            echapper(jourAbrege(s.iso) + ' ' + debut) +
            '</span><span' +
            (e && e.classe === 'l' ? ' class="l"' : '') +
            '>' +
            echapper(NOMS_SORTES[s.sorte] + ' · ' + dureeTexte(s.duree)) +
            (s.lycee ? ' <small>(au lycée)</small>' : '') +
            (e && e.texte ? ' <small>' + echapper(e.texte) + '</small>' : '') +
            '</span>'
          );
        })
        .join('') +
      '</div>'
    );
  }
  function htmlNotes(notes) {
    return (notes || [])
      .map(function (n) {
        return '<div class="hint">' + echapper(n) + '</div>';
      })
      .join('');
  }
  function evalParCle(cle) {
    return evaluationsAVenir().filter(function (x) {
      return x.cle === cle;
    })[0] || null;
  }
  function htmlRevisions() {
    if (!habitudesDispo()) {
      return '<div class="hint">Pour planifier tes révisions dans tes journées, ouvre l\'arbre depuis ton app d\'habitudes (onglet <b>Arbre</b>).</div>';
    }
    nettoyerRevisions();
    var evs = evaluationsAVenir();
    var h =
      '<div class="hint" style="margin-bottom:8px">Le code étale tes révisions : une séance pour apprendre tôt, puis des séances où tu te testes sans regarder, et la veille un court auto-test fini avant ' +
      echapper(CONFIG.REV_FIN_VEILLE) +
      '. La taille de l\'évaluation fixe le temps total.</div>';
    if (noticeRev) h += '<div class="ia-notice">' + echapper(noticeRev) + '</div>';
    if (coursCache.ok === false) h += '<div class="hint" style="margin-bottom:8px">Hub Pronote injoignable : seules les évaluations ajoutées à la main apparaissent.</div>';
    if (!evs.length) h += '<div class="hint" style="margin-bottom:8px">Aucune évaluation repérée pour les 3 prochaines semaines' + (coursCache.ok ? ' (contrôles de l\'emploi du temps, devoirs qui parlent d\'interro, de DS, d\'évaluation…)' : '') + '.</div>';
    evs.forEach(function (ev) {
      h += htmlEval(ev);
    });
    h += formEval ? htmlFormEval() : '<div class="tog" style="margin-top:6px"><span class="tg" data-ia="ev-form">+ Ajouter une évaluation</span></div>';
    return h;
  }
  function htmlEval(ev) {
    var c = echapper(ev.cle);
    var manuelle = ev.sources.indexOf('manuelle') >= 0;
    var h =
      '<div class="ia-ligne"><div style="display:flex;gap:6px;align-items:baseline"><b style="flex:1;font-size:13px">' +
      echapper(ev.matiere + ' · ' + J.nomJour(ev.date) + (ev.heure ? ' à ' + ev.heure : '')) +
      '</b><small class="hint">dans ' +
      ev.dans +
      ' j</small><button class="ia-x" data-ia="ev-ignorer" data-cle="' +
      c +
      '" title="' +
      (manuelle ? 'Supprimer' : 'Ignorer') +
      '">×</button></div>';
    h +=
      '<div class="hint">' +
      echapper(ev.titre) +
      ' · ' +
      echapper(
        ev.sources
          .map(function (x) {
            return SOURCES_EVAL[x] || x;
          })
          .join(', ')
      ) +
      '</div>';
    h += '<div class="tog" style="margin:6px 0 2px">';
    Object.keys(TAILLES).forEach(function (t) {
      h += '<span class="tg' + (ev.taille === t ? ' on' : '') + '" data-ia="ev-taille" data-cle="' + c + '" data-t="' + t + '">' + TAILLES[t].nom + ' · ' + dureeTexte(minutesTaille(t)) + '</span>';
    });
    h += '</div>';
    var ap = apercusRev[ev.cle];
    if (ap) {
      if (ap.erreur) h += '<div class="ia-err">' + echapper(ap.erreur) + '</div>';
      else h += htmlSeances(ap.seances, false) + htmlNotes(ap.notes);
      h += '<div class="tog" style="margin-top:6px">';
      if (!ap.erreur && ap.seances.length) h += '<button class="ab g" data-ia="ev-ajouter" data-cle="' + c + '">Ajouter ' + ap.seances.length + ' séance' + (ap.seances.length > 1 ? 's' : '') + ' à mes habitudes</button>';
      h += '<button class="ab" data-ia="ev-annuler" data-cle="' + c + '">Annuler</button></div>';
    } else if (ev.plan) {
      var tot = ev.plan.seances.reduce(function (a, x) {
        return a + x.duree;
      }, 0);
      h += '<div class="hint" style="margin-top:4px">Révisions prévues : ' + ev.plan.seances.length + ' séance' + (ev.plan.seances.length > 1 ? 's' : '') + ', ' + dureeTexte(tot) + '</div>' + htmlSeances(ev.plan.seances, true);
      if (ev.plan.taille !== ev.taille) h += '<div class="hint">Taille changée : replanifie pour l\'appliquer.</div>';
      h += '<div class="tog" style="margin-top:4px"><span class="tg" data-ia="ev-planifier" data-cle="' + c + '">Replanifier</span><span class="tg" data-ia="ev-retirer" data-cle="' + c + '">Retirer les séances à venir</span></div>';
    } else {
      h += '<div class="tog" style="margin-top:6px"><button class="ab" data-ia="ev-planifier" data-cle="' + c + '">Planifier les révisions</button></div>';
    }
    return h + '</div>';
  }
  function matieresConnues() {
    var m = Object.create(null);
    (coursCache.cours || []).forEach(function (c) {
      m[joliMatiere(c.matiere)] = 1;
    });
    (devoirsTousCache.liste || []).forEach(function (d) {
      m[joliMatiere(d.matiere)] = 1;
    });
    Object.keys(lireMatieres()).forEach(function (x) {
      m[joliMatiere(x)] = 1;
    });
    return Object.keys(m).sort();
  }
  function htmlFormEval() {
    var demain = J.ajouterJours(aujourdhuiISO(), 1);
    var h = '<div class="ia-ligne"><div class="lbl" style="margin-top:0">Nouvelle évaluation</div><div class="ia-reglages">';
    h += '<label class="hint">Matière<input class="ia-champ" id="ev-matiere" list="ev-matieres" autocomplete="off"></label>';
    h +=
      '<datalist id="ev-matieres">' +
      matieresConnues()
        .map(function (x) {
          return '<option value="' + echapper(x) + '">';
        })
        .join('') +
      '</datalist>';
    h += '<label class="hint">Date<input class="ia-champ" id="ev-date" type="date" min="' + demain + '"></label></div>';
    h += '<label class="hint">Sur quoi ?<input class="ia-champ" id="ev-titre" placeholder="Chapitre 11 : la génétique"></label>';
    h += '<label class="hint">Taille<select class="ia-champ" id="ev-taille">';
    Object.keys(TAILLES).forEach(function (t) {
      h += '<option value="' + t + '"' + (t === 'ds' ? ' selected' : '') + '>' + TAILLES[t].nom + ' (' + dureeTexte(minutesTaille(t)) + ')</option>';
    });
    h += '</select></label><div id="ev-err"></div>';
    h += '<div class="tog" style="margin-top:6px"><button class="ab g" data-ia="ev-nouvelle">Ajouter</button><button class="ab" data-ia="ev-form-fermer">Annuler</button></div></div>';
    return h;
  }
  function ajouterEvalManuelle() {
    var val = function (id) {
      var el = document.getElementById(id);
      return el ? String(el.value || '').trim() : '';
    };
    var mat = val('ev-matiere');
    var date = val('ev-date');
    var taille = TAILLES[val('ev-taille')] ? val('ev-taille') : 'ds';
    var err = !mat ? 'Indique la matière.' : !dateValide(date) ? 'Indique la date.' : date <= aujourdhuiISO() ? "La date doit être après aujourd'hui." : '';
    if (err) {
      var z = document.getElementById('ev-err');
      if (z) z.innerHTML = '<div class="ia-err">' + echapper(err) + '</div>';
      return;
    }
    mat = joliMatiere(mat);
    var cle = cleEval(mat, date);
    var perso = lireEvalsPerso();
    if (!evalParCle(cle)) perso.manuelles.push({ cle: cle, matiere: mat, titre: val('ev-titre').slice(0, 70) || 'Évaluation', date: date, taille: taille });
    perso.reglages[cle] = Object.assign({}, perso.reglages[cle], { taille: taille, ignore: false });
    ecrireEvalsPerso(perso);
    formEval = false;
    var ev = evalParCle(cle);
    if (ev) apercusRev[cle] = planRevision(ev); // aperçu tout de suite
    rendre();
  }
  function planifier(decalage) {
    var iso = J.ajouterJours(aujourdhuiISO(), decalage);
    var quand = decalage === 0 ? "d'aujourd'hui" : decalage === 1 ? 'de demain' : 'du ' + J.nomJour(iso);
    return envoyer(
      'Aide-moi à organiser ma journée ' +
        quand +
        ". Regarde mes cours, mes blocs, les créneaux libres et ce que j'ai à faire bientôt. S'il te manque une information essentielle, pose-moi UNE question courte. " +
        'Sinon, propose directement : réserve du temps pour ce qui est prioritaire (placer_tache), ajuste mes blocs si nécessaire, et explique tes choix en une ou deux phrases.',
      'Planifie ma journée ' + quand + '.',
      { jours: [iso] }
    );
  }

  // ---------- Onglet Ranger ----------
  function htmlDevoirs() {
    var h = '<div class="lbl" style="margin-top:0">Devoirs Pronote</div>';
    if (hubEtat === null) return h + '<div class="hint" style="margin-bottom:10px">Chargement…</div>';
    if (!hubEtat.ok) {
      return (
        h +
        '<div class="hint" style="margin-bottom:10px">Hub Pronote injoignable : vérifie qu\'il tourne dans Termux (<code>bash ~/hub-pronote/demarrer.sh</code>). <span class="tg" data-ia="recharger-devoirs">Réessayer</span></div>'
      );
    }
    if (!hubEtat.connecte) h += '<div class="hint">Le hub n\'est pas connecté à Pronote : ouvre <b>http://localhost:8765</b> dans Chrome.</div>';
    else if (hubEtat.erreur) h += '<div class="ia-err">' + echapper(hubEtat.erreur) + '</div>';
    var att = devoirsEnAttente();
    if (!att.length && hubEtat.connecte) h += '<div class="hint">Aucun devoir à ranger.</div>';
    att.forEach(function (d) {
      h +=
        '<div class="ia-ligne"><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><b style="flex:1;font-size:13px">' +
        echapper(joliMatiere(d.matiere)) +
        ' · pour le ' +
        echapper(jourCourt(d.pourLe)) +
        '</b><span class="tg" data-ia="suggerer-devoir" data-id="' +
        echapper(d.id) +
        '">Suggérer</span><span class="tg" data-ia="ignorer-devoir" data-id="' +
        echapper(d.id) +
        '">Ignorer</span></div><div class="hint">' +
        echapper(String(d.description || '').slice(0, 200)) +
        '</div><div id="ia-sd-' +
        echapper(d.id) +
        '"></div></div>';
    });
    if (att.length > 1) {
      h += '<div class="tog" style="margin:6px 0 4px"><span class="tg" data-ia="rapide-devoirs">Demander à l\'IA de ranger tous les devoirs</span></div>';
    }
    return h + '<div style="height:10px"></div>';
  }

  async function suggererDevoir(id) {
    var d = devoirsEnAttente().filter(function (x) {
      return x.id === id;
    })[0];
    var zone = document.getElementById('ia-sd-' + id);
    if (!d || !zone) return;
    zone.innerHTML = '<div class="hint" style="margin-top:5px">Calcul…</div>';
    try {
      var s = await suggererPourDevoir(d);
      zone.innerHTML = s.length
        ? s
            .map(function (x) {
              return (
                '<div class="ia-sugg" data-ia="ranger-devoir" data-id="' +
                echapper(id) +
                '" data-parent="' +
                echapper(x.id) +
                '"><span>' +
                echapper(x.chemin) +
                (x.habituel ? ' <b>(habituel)</b>' : '') +
                '</span><span class="hint">' +
                (x.score == null ? '' : Math.round(Math.max(0, x.score) * 100) + ' %') +
                '</span></div>'
              );
            })
            .join('')
        : '<div class="hint" style="margin-top:5px">Aucune branche où le ranger.</div>';
    } catch (e) {
      zone.innerHTML = '';
      erreur = { message: e.message, conseil: e.conseil };
      afficherErreur();
    }
  }

  function rangerDevoir(id, parentId) {
    var d = devoirsEnAttente().filter(function (x) {
      return x.id === id;
    })[0];
    var arbre = preparerArbre();
    if (!d || !arbre.parId[parentId]) return;
    try {
      creerNoeudDevoir(d, parentId);
      enregistrerEtRedessiner();
      fil.push({ id: nid(), qui: 'info', texte: 'Devoir « ' + titreDevoir(d) + ' » rangé sous « ' + arbre.parId[parentId].title + ' ».' });
    } catch (e) {
      erreur = { message: e.message };
    }
    rendre();
  }

  function htmlRanger() {
    var libres = objectifsLibres(preparerArbre());
    var h =
      htmlDevoirs() +
      '<div class="lbl">Objectifs libres</div>' +
      '<div class="hint" style="margin-bottom:8px">Objectifs ajoutés avec « + Objectif » et pas encore rattachés. « Suggérer » compare le sens de leur titre à celui de chaque branche : tu choisis parmi les 3 plus proches.</div>';
    if (!libres.length) h += '<div class="hint">Aucun objectif libre : tout est rangé.</div>';
    libres.forEach(function (n) {
      h +=
        '<div class="ia-ligne"><div style="display:flex;gap:8px;align-items:center"><b style="flex:1;font-size:13px">' +
        echapper(n.title) +
        '</b><span class="tg" data-ia="suggerer" data-id="' +
        echapper(n.id) +
        '">Suggérer</span></div><div id="ia-s-' +
        echapper(n.id) +
        '"></div></div>';
    });
    if (libres.length) {
      h += '<div class="tog" style="margin-top:6px"><span class="tg" data-ia="rapide-libres">Demander à l\'IA de tout ranger (plus lent, plus fin)</span></div>';
    }
    return h;
  }

  async function suggerer(id, el) {
    var zone = document.getElementById('ia-s-' + id);
    if (!zone) return;
    zone.innerHTML = '<div class="hint" style="margin-top:5px">Calcul…</div>';
    try {
      var s = await suggererBranches(id, 3);
      if (!s.length) {
        zone.innerHTML = '<div class="hint" style="margin-top:5px">Aucune branche où le ranger.</div>';
        return;
      }
      zone.innerHTML = s
        .map(function (x) {
          return (
            '<div class="ia-sugg" data-ia="ranger-sous" data-id="' +
            echapper(id) +
            '" data-parent="' +
            echapper(x.id) +
            '"><span>' +
            echapper(x.chemin) +
            '</span><span class="hint">' +
            Math.round(Math.max(0, x.score) * 100) +
            ' %</span></div>'
          );
        })
        .join('');
    } catch (e) {
      zone.innerHTML = '';
      erreur = { message: e.message, conseil: e.conseil };
      afficherErreur();
    }
  }

  function rangerSous(id, parentId) {
    var arbre = preparerArbre();
    var p = normaliser(
      { function: { name: 'rattacher', arguments: { element: arbre.idVersRef[id], parent: arbre.idVersRef[parentId] } } },
      arbre
    );
    try {
      executer(p);
      fil.push({ id: nid(), qui: 'info', texte: p.libelle + ' : fait.' });
    } catch (e) {
      erreur = { message: e.message };
    }
    rendre();
  }

  // ---------- Onglet Réglages ----------
  function texteEnLigne() {
    if (!etatEnLigne) return 'Hub injoignable : seule l\'IA du téléphone est utilisable.';
    if (!etatEnLigne.cle) return 'Pas de clé Groq : ajoute-la sur http://localhost:8765.';
    var u = etatEnLigne.aujourdhui || { tokens: 0, requetes: 0 };
    return 'Groq prêt. Aujourd\'hui : ' + u.requetes + ' message(s), ' + Math.round((u.tokens / (etatEnLigne.limiteJour || 200000)) * 100) + ' % de la limite gratuite.';
  }
  function htmlReglages() {
    var h = '<div class="lbl">Ton profil (l\'IA le relit à chaque question)</div>';
    h += '<textarea class="ia-champ" id="ia-profil" rows="12">' + echapper(profil) + '</textarea>';
    var nbReponses = Object.keys(lireQuestions().repondues).length;
    h += '<div class="lbl">Questions pour mieux te connaître</div><div class="ia-reglages">';
    h += '<label class="hint">Une question<select class="ia-champ" id="ia-questions">';
    [
      ['jour', 'chaque jour'],
      ['3jours', 'tous les 3 jours'],
      ['semaine', 'chaque semaine'],
      ['jamais', 'jamais'],
    ].forEach(function (o) {
      h += '<option value="' + o[0] + '"' + (CONFIG.QUESTIONS === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    });
    h += '</select></label>';
    h += '<div class="hint" style="align-self:end">' + nbReponses + ' réponse' + (nbReponses > 1 ? 's' : '') + ' déjà donnée' + (nbReponses > 1 ? 's' : '') + '</div></div>';
    h += htmlReglagesJournee() + htmlReglagesRevisions() + htmlMemoire();
    h += '<div class="lbl">Comment fonctionne l\'application (pour l\'IA)</div>';
    h += '<textarea class="ia-champ" id="ia-guide" rows="8">' + echapper(guide) + '</textarea>';
    h += '<div class="lbl">Quelle IA ?</div><div class="ia-reglages">';
    h += '<label class="hint">IA utilisée<select class="ia-champ" id="ia-moteur">';
    [
      ['auto', 'en ligne si possible (rapide)'],
      ['local', 'toujours le téléphone (lent)'],
    ].forEach(function (o) {
      h += '<option value="' + o[0] + '"' + (CONFIG.MOTEUR === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    });
    h += '</select></label><div class="hint" style="align-self:end">' + echapper(texteEnLigne()) + '</div></div>';
    h += '<div class="lbl">Modèle du téléphone</div><div class="ia-reglages">';
    h += '<label class="hint">Modèle de discussion<input class="ia-champ" id="ia-modele" value="' + echapper(CONFIG.MODELE) + '"></label>';
    h += '<label class="hint">Contexte (tokens)<select class="ia-champ" id="ia-contexte">';
    [8192, 16384, 32768].forEach(function (v) {
      h += '<option value="' + v + '"' + (Number(CONFIG.CONTEXTE) === v ? ' selected' : '') + '>' + v + '</option>';
    });
    h += '</select></label>';
    h += '<label class="hint">Réflexion<select class="ia-champ" id="ia-reflexion">';
    [
      ['false', 'non (plus rapide)'],
      ['true', 'oui (plus fin)'],
      ['null', 'ne rien envoyer'],
    ].forEach(function (o) {
      h += '<option value="' + o[0] + '"' + (String(CONFIG.REFLEXION) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
    });
    h += '</select></label>';
    h += '<label class="hint">Température (0 à 1)<input class="ia-champ" id="ia-temp" type="number" min="0" max="1" step="0.1" value="' + echapper(CONFIG.TEMPERATURE) + '"></label>';
    h += '</div>';
    h += '<div class="hint" id="ia-tokens" style="margin-top:8px"></div>';
    h += '<div class="tog" style="margin-top:8px"><span class="tg" data-ia="verifier">Vérifier la connexion</span></div>';
    return h;
  }

  function htmlReglagesJournee() {
    var h = '<div class="lbl">Tes journées (pour chercher les créneaux libres)</div><div class="ia-reglages">';
    h += '<label class="hint">Journée de<input class="ia-champ" id="ia-j-debut" type="time" value="' + echapper(CONFIG.JOURNEE_DEBUT) + '"></label>';
    h += '<label class="hint">à<input class="ia-champ" id="ia-j-fin" type="time" value="' + echapper(CONFIG.JOURNEE_FIN) + '"></label>';
    h += '<label class="hint">Trajet du lycée (min)<input class="ia-champ" id="ia-j-trajet" type="number" min="0" max="120" step="5" value="' + echapper(CONFIG.TRAJET_MIN) + '"></label>';
    h += '</div>';
    return h;
  }
  var effacerTempsArme = false;
  function htmlReglagesRevisions() {
    var h = '<div class="lbl">Révisions (temps total par évaluation)</div><div class="ia-reglages">';
    [
      ['petite', 'Petite interro'],
      ['ds', 'DS'],
      ['gros', 'Gros examen'],
    ].forEach(function (t) {
      h += '<label class="hint">' + t[1] + ' (min)<input class="ia-champ" id="ia-rev-' + t[0] + '" type="number" min="15" max="900" step="15" value="' + minutesTaille(t[0]) + '"></label>';
    });
    h += '<label class="hint">La veille, finir avant<input class="ia-champ" id="ia-rev-veille" type="time" value="' + echapper(CONFIG.REV_FIN_VEILLE) + '"></label></div>';
    var mesures = lireTemps().filter(function (x) {
      return x.reel > 0;
    }).length;
    var r = rythme('');
    h +=
      '<div class="hint" style="margin-top:6px">' +
      (mesures >= 3
        ? 'Ton rythme : ' + texteFacteur(r.facteur) + ' le temps estimé (médiane de tes ' + mesures + ' mesures). Les durées des tâches placées par l\'IA sont corrigées avec ça.'
        : 'Ton rythme : pas encore assez de mesures (' + mesures + '/3). Après chaque tâche placée par l\'IA, dis combien de temps elle t\'a pris (en haut de l\'onglet Journée).') +
      '</div>';
    if (lireTemps().length) h += '<div class="tog" style="margin-top:6px"><span class="tg" data-ia="temps-effacer">' + (effacerTempsArme ? 'Confirmer : effacer mes mesures' : 'Effacer mes mesures de temps') + '</span></div>';
    return h;
  }
  function htmlMemoire() {
    var l = lireMemoire();
    var h = '<div class="lbl">Mémoire de l\'IA (' + l.length + ' souvenir' + (l.length > 1 ? 's' : '') + ')</div>';
    h += '<div class="hint" style="margin-bottom:6px">Ce dont vous avez parlé. L\'IA l\'écrit seule ; efface ce qui est faux ou inutile.</div>';
    if (!l.length) h += '<div class="hint">Aucun souvenir pour l\'instant.</div>';
    l.slice()
      .reverse()
      .slice(0, 40)
      .forEach(function (x) {
        h += '<div class="ia-souv"><small>' + echapper(jourCourt(x.date)) + '</small><span>' + echapper(x.texte) + '</span><button class="ia-x" data-ia="oublier" data-id="' + echapper(x.id) + '" title="Effacer">×</button></div>';
      });
    if (l.length > 40) h += '<div class="hint">… et ' + (l.length - 40) + ' plus anciens.</div>';
    h += '<div class="tog" style="margin-top:6px">';
    if (souvenirsDepuisAffinage().length) h += '<span class="tg" data-ia="affiner">Affiner mon profil avec mes souvenirs</span>';
    if (l.length) h += '<span class="tg" data-ia="effacer-memoire">' + (effacerArme ? 'Confirmer : tout effacer' : 'Tout effacer') + '</span>';
    h += '</div>';
    return h;
  }

  function majTokens() {
    var el = document.getElementById('ia-tokens');
    if (!el) return;
    var arbre = preparerArbre();
    var partiel = arbre.texte.length > Number(CONFIG.BUDGET_ARBRE) * 3.5;
    var sansArbre = construirePrompt(arbre, { texteArbre: '' }).length;
    var arbreEnvoye = partiel ? Number(CONFIG.BUDGET_ARBRE) * 3.5 : arbre.texte.length;
    var total = Math.round((sansArbre + arbreEnvoye + JSON.stringify(outils(true, habitudesDispo(), habitudesDispo())).length) / 3.5);
    var max = Number(CONFIG.CONTEXTE);
    el.textContent =
      'Place utilisée avant discussion : ≈ ' +
      total +
      ' tokens sur ' +
      max +
      '.' +
      (partiel ? ' Ton arbre est grand : l\'IA ne recevra que les branches utiles à chaque demande.' : '') +
      (total > max * 0.7 ? ' Trop : raccourcis ton profil ou augmente le contexte.' : '');
    el.style.color = total > max * 0.7 ? '#C0392B' : '';
  }

  function surSaisie(e) {
    var t = e.target;
    if (!t || !t.id) return;
    if (t.id === 'ia-profil') {
      profil = t.value;
      ecrire('ia-profil', profil);
    } else if (t.id === 'ia-guide') {
      guide = t.value;
      ecrire('ia-guide-app', guide);
    } else if (t.id === 'ia-modele') {
      CONFIG.MODELE = t.value.trim() || DEFAUTS.MODELE;
      etat = null;
    } else if (t.id === 'ia-contexte') CONFIG.CONTEXTE = Number(t.value);
    else if (t.id === 'ia-moteur') {
      CONFIG.MOTEUR = t.value === 'local' ? 'local' : 'auto';
      rendreEntete();
      afficherErreur();
    }
    else if (t.id === 'ia-questions') {
      CONFIG.QUESTIONS = INTERVALLES[t.value] || t.value === 'jamais' ? t.value : DEFAUTS.QUESTIONS;
      majBadge();
    } else if (t.id === 'ia-j-debut' || t.id === 'ia-j-fin') {
      if (!/^\d{2}:\d{2}$/.test(t.value)) return;
      CONFIG[t.id === 'ia-j-debut' ? 'JOURNEE_DEBUT' : 'JOURNEE_FIN'] = t.value;
    } else if (t.id === 'ia-j-trajet') {
      var tr = parseInt(t.value, 10);
      if (isNaN(tr)) return;
      CONFIG.TRAJET_MIN = Math.max(0, Math.min(120, tr));
    } else if (/^ia-rev-(petite|ds|gros)$/.test(t.id)) {
      var mv = parseInt(t.value, 10);
      if (isNaN(mv)) return;
      CONFIG['REV_' + t.id.slice(7).toUpperCase()] = Math.max(15, Math.min(900, mv));
    } else if (t.id === 'ia-rev-veille') {
      if (!/^\d{2}:\d{2}$/.test(t.value)) return;
      CONFIG.REV_FIN_VEILLE = t.value;
    } else if (t.id === 'ia-reflexion') CONFIG.REFLEXION = t.value === 'null' ? null : t.value === 'true';
    else if (t.id === 'ia-temp') {
      var v = parseFloat(t.value);
      if (!isNaN(v)) CONFIG.TEMPERATURE = Math.max(0, Math.min(1, v));
    } else return;
    enregistrerConfig();
    majTokens();
  }

  function surClic(e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-ia]') : null;
    if (!el) return;
    var a = el.getAttribute('data-ia');
    if (a === 'fermer') return fermer();
    if (a === 'verifier') return verifier();
    if (a === 'repli-local' && erreur && erreur.texte) {
      // même message, sans le réafficher, avec l'IA du téléphone
      return envoyer(erreur.texte, erreur.affiche, { moteur: 'local', dejaAffiche: true });
    }
    if (a === 'onglet') {
      onglet = el.getAttribute('data-o');
      effacerArme = false;
      effacerTempsArme = false;
      noticeRev = null;
      rendre();
      if (onglet === 'ranger') chargerDevoirs().then(majApresDevoirs);
      if (onglet === 'journee' || onglet === 'revisions') chargerJournee();
      return;
    }
    if (a === 'jour') {
      jourVu = Number(el.getAttribute('data-j')) || 0;
      return rendre();
    }
    if (a === 'planifier') return planifier(Number(el.getAttribute('data-j')) || 0);
    if (a === 'affiner') return affinerProfil();
    if (a === 'oublier') {
      supprimerSouvenir(el.getAttribute('data-id'));
      return rendre();
    }
    if (a === 'effacer-memoire') {
      if (!effacerArme) {
        effacerArme = true;
        return rendre();
      }
      effacerArme = false;
      ecrireMemoire([]);
      ecrireVecteursMemoire({});
      localStorage.removeItem('ia-memoire-meta');
      return rendre();
    }
    if (a === 'envoyer') {
      var s = document.getElementById('ia-saisie');
      return envoyer(s ? s.value : '');
    }
    if (a === 'decomposer') {
      var sel = document.getElementById('ia-decomp');
      var n = sel && sel.value ? preparerArbre().parId[sel.value] : null;
      if (n) envoyer('Décompose « ' + n.title + ' » en sous-objectifs.');
      return;
    }
    if (a === 'rapide-libres') return envoyer('Range mes objectifs LIBRES : propose un rattachement pour chacun, sous l\'objectif le plus précis qui lui correspond.');
    if (a === 'rapide-semaine') {
      return envoyer(
        'Propose-moi quoi mettre dans « Cette semaine » pour remplir les places libres, en tenant compte des dates limites, de l\'importance et de mes priorités.'
      );
    }
    if (a === 'valider' || a === 'refuser') {
      traiter(el.getAttribute('data-e'), el.getAttribute('data-p'), a === 'valider');
      rendreFil();
      return majRapides();
    }
    if (a === 'tout-valider') {
      var eid = el.getAttribute('data-e');
      var entree = fil.filter(function (x) {
        return x.id === eid;
      })[0];
      if (entree) {
        entree.propositions.forEach(function (p) {
          if (p.statut === 'en attente' && !p.erreur) traiter(eid, p.cle, true);
        });
      }
      rendreFil();
      return majRapides();
    }
    if (a === 'suggerer') return suggerer(el.getAttribute('data-id'), el);
    if (a === 'ranger-sous') return rangerSous(el.getAttribute('data-id'), el.getAttribute('data-parent'));
    if (a === 'suggerer-devoir') return suggererDevoir(el.getAttribute('data-id'));
    if (a === 'ranger-devoir') return rangerDevoir(el.getAttribute('data-id'), el.getAttribute('data-parent'));
    if (a === 'ignorer-devoir') {
      marquerDevoir(el.getAttribute('data-id'), 'ignore');
      return rendre();
    }
    if (a === 'recharger-devoirs') {
      hubEtat = null;
      rendre();
      return chargerDevoirs().then(majApresDevoirs);
    }
    if (a === 'q-repondre') return repondreQuestion();
    if (a === 'q-autre') return autreQuestion();
    if (a === 'q-plus-tard') return questionTraitee();
    if (a === 'q-ia') return questionDeLIA();
    if (a === 'q-maintenant') {
      forcerQuestion = true;
      return majQuestion();
    }
    if (a === 'rapide-devoirs') {
      return envoyer('Range mes devoirs Pronote : pour chacun, propose où le mettre dans mon arbre (outil importer_devoir).');
    }
    if (a === 'rapide-revisions') {
      return envoyer(
        "Planifie les révisions de mes évaluations à venir qui n'ont pas encore de séances : une proposition planifier_revision par évaluation. Garde la taille indiquée, sauf si le titre montre clairement autre chose.",
        'Planifie mes révisions.'
      );
    }
    // ----- onglet Révisions -----
    var cle = el.getAttribute('data-cle');
    if (a === 'ev-taille') {
      reglerEval(cle, { taille: el.getAttribute('data-t') });
      if (apercusRev[cle]) {
        var evT = evalParCle(cle);
        if (evT) apercusRev[cle] = planRevision(evT);
      }
      return rendre();
    }
    if (a === 'ev-planifier') {
      var evP = evalParCle(cle);
      noticeRev = null;
      if (evP) apercusRev[cle] = planRevision(evP);
      return rendre();
    }
    if (a === 'ev-annuler') {
      delete apercusRev[cle];
      return rendre();
    }
    if (a === 'ev-ajouter') {
      var evA = evalParCle(cle);
      var plan = apercusRev[cle];
      if (!evA || !plan) return;
      try {
        var res = appliquerPlanRevision(evA, plan);
        noticeRev = '✓ ' + res.poses + ' séance' + (res.poses > 1 ? 's' : '') + ' de ' + evA.matiere + ' ajoutée' + (res.poses > 1 ? 's' : '') + ' à tes habitudes.' + (res.rates ? ' ' + res.rates + " n'a plus trouvé de place (ton planning a changé) : replanifie." : '');
      } catch (err) {
        noticeRev = err.message;
      }
      delete apercusRev[cle];
      majBadge();
      return rendre();
    }
    if (a === 'ev-retirer') {
      var nb = retirerSeancesRevision(cle);
      noticeRev = nb + ' séance' + (nb > 1 ? 's' : '') + ' retirée' + (nb > 1 ? 's' : '') + ' de tes habitudes (celles déjà faites restent).';
      return rendre();
    }
    if (a === 'ev-ignorer') {
      retirerSeancesRevision(cle);
      delete apercusRev[cle];
      var perso = lireEvalsPerso();
      var avant = perso.manuelles.length;
      perso.manuelles = perso.manuelles.filter(function (m) {
        return m.cle !== cle;
      });
      if (perso.manuelles.length === avant) perso.reglages[cle] = Object.assign({}, perso.reglages[cle], { ignore: true });
      ecrireEvalsPerso(perso);
      noticeRev = null;
      return rendre();
    }
    if (a === 'ev-form' || a === 'ev-form-fermer') {
      formEval = a === 'ev-form';
      return rendre();
    }
    if (a === 'ev-nouvelle') return ajouterEvalManuelle();
    // ----- temps réels -----
    if (a === 'temps' || a === 'temps-ok') {
      var m = a === 'temps' ? Number(el.getAttribute('data-m')) : Number((document.getElementById('ia-tps-' + el.getAttribute('data-id')) || {}).value);
      if (a === 'temps-ok' && !(m >= 1 && m <= 600)) return;
      noterTemps(el.getAttribute('data-iso'), el.getAttribute('data-id'), m);
      majBadge();
      return rendre();
    }
    if (a === 'temps-effacer') {
      if (!effacerTempsArme) {
        effacerTempsArme = true;
        return rendre();
      }
      effacerTempsArme = false;
      ecrireTemps([]);
      return rendre();
    }
  }

  // ===================== Démarrage =====================
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialiser);
  else initialiser();

  // Poignée pour les tests et le dépannage (console du navigateur)
  window.assistantIA = {
    CONFIG: CONFIG,
    preparerArbre: preparerArbre,
    normaliser: normaliser,
    executer: executer,
    outils: outils,
    construirePrompt: construirePrompt,
    ouvrir: ouvrir,
    fermer: fermer,
    envoyer: envoyer,
    suggererBranches: suggererBranches,
    arbreUtile: arbreUtile,
    chargerDevoirs: chargerDevoirs,
    questions: { actuelle: questionActuelle, due: questionDue, lire: lireQuestions },
    journee: { composer: composerJournee, jours: joursDemandes, texte: texteJournees, creneau: creneauPour, cours: function () {
      return coursCache;
    }, planifier: planifier },
    revisions: { evaluations: evaluationsAVenir, plan: planRevision, appliquer: appliquerPlanRevision, retirer: retirerSeancesRevision, taille: tailleDepuisTexte, repartir: repartirMinutes, texte: texteEvaluations },
    temps: { aNoter: tachesANoter, noter: noterTemps, rythme: rythme, ajuster: ajusterDuree },
    claude: { texte: texteClaude, lire: lireListe, plan: planAjout, appliquer: appliquerAjout, annuler: annulerAjout },
    memoire: { lire: lireMemoire, ajouter: ajouterSouvenir, pour: souvenirsPour, resumer: resumerEnAttente, noter: noterAResumer, affiner: affinerProfil },
    etat: function () {
      return { fil: fil, historique: historique, onglet: onglet };
    },
  };
})();
