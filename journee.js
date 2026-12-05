/* Journee : lit et modifie les journées de l'app « Habitudes Atomiques ».
 *
 * Les deux apps sont dans le même APK, donc elles partagent le même stockage (localStorage).
 * L'app d'habitudes y garde tout sous la clé « habitudes_atomiques » (schéma 17).
 * Ce fichier refait EXACTEMENT ses calculs (version 18.0) :
 *   - une journée = ses groupes du jour (selon la semaine paire/impaire)
 *     + les groupes ajoutés ce jour-là (extras) + les blocs express (adhoc) ;
 *   - les changements d'un jour vont dans dayPlans["AAAA-MM-JJ"] : ils ne touchent pas
 *     le planning habituel, comme l'éditeur de journée de l'app.
 * Aucune fonction n'écrit sans qu'on lui demande : lire() et les calculs sont purs,
 * les modifications renvoient une COPIE des données, que l'appelant enregistre avec ecrire().
 */
(function () {
  'use strict';

  var CLE = 'habitudes_atomiques';
  var NOMS_JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  var COURTS = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];

  // ---------- Dates et heures ----------
  function deux(n) {
    return String(n).padStart(2, '0');
  }
  function dateISO(d) {
    d = d ? new Date(d) : new Date();
    return d.getFullYear() + '-' + deux(d.getMonth() + 1) + '-' + deux(d.getDate());
  }
  function versDate(iso) {
    var p = String(iso).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }
  function ajouterJours(iso, n) {
    var d = versDate(iso);
    d.setDate(d.getDate() + n);
    return dateISO(d);
  }
  // 0 = lundi … 6 = dimanche (comme l'app)
  function jourSemaine(iso) {
    return (versDate(iso).getDay() + 6) % 7;
  }
  // Semaine ISO paire ou impaire (même calcul que l'app)
  function parite(iso) {
    var d = versDate(iso);
    var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
    var debutAnnee = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    var semaine = Math.ceil(((t - debutAnnee) / 864e5 + 1) / 7);
    return semaine % 2 === 0 ? 'paire' : 'impaire';
  }
  function nomJour(iso) {
    var p = String(iso).split('-');
    return NOMS_JOURS[jourSemaine(iso)] + ' ' + p[2] + '/' + p[1];
  }
  function min(hhmm) {
    var p = String(hhmm || '00:00').split(':').map(Number);
    return (p[0] || 0) * 60 + (p[1] || 0);
  }
  function hhmm(m) {
    var t = ((Math.round(m) % 1440) + 1440) % 1440;
    return deux(Math.floor(t / 60)) + ':' + deux(t % 60);
  }
  function heureValide(h) {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(h || ''));
  }

  // ---------- Lecture / écriture ----------
  function lire() {
    try {
      var brut = localStorage.getItem(CLE);
      if (!brut) return null;
      var d = JSON.parse(brut);
      return d && typeof d === 'object' && Array.isArray(d.habits) ? d : null;
    } catch (e) {
      return null;
    }
  }
  function ecrire(d) {
    localStorage.setItem(CLE, JSON.stringify(d));
  }
  function dispo() {
    var d = lire();
    return !!(d && ((d.groups || []).length || (d.habits || []).length));
  }
  function copie(d) {
    return JSON.parse(JSON.stringify(d));
  }

  // ---------- Les calculs de l'app ----------
  function planVide() {
    return { removedGroups: [], addedGroups: [], times: {}, durations: {}, removedHabits: [], addedHabits: {}, adhoc: [], modele: null, exprItems: {}, extras: [], alarms: [] };
  }
  function plan(d, iso) {
    return Object.assign(planVide(), (d.dayPlans || {})[iso] || {});
  }
  function joursGroupe(g, par) {
    var r = g.daysByParity;
    return r && Array.isArray(r[par]) ? r[par] : Array.isArray(g.days) ? g.days : [];
  }
  function debutGroupe(g, par, jour) {
    var s = g.schedule && g.schedule[par];
    return (s && s[jour]) || g.startTime || '07:00';
  }
  function dureeGroupe(g) {
    return Math.max(5, g.fixedDurationMin || 60);
  }
  function parites(g) {
    return Array.isArray(g.weekParities) ? g.weekParities : ['paire', 'impaire'];
  }
  function trierHabitudes(liste) {
    return liste.slice().sort(function (a, b) {
      var x = typeof a.orderIndex === 'number' ? a.orderIndex : null;
      var y = typeof b.orderIndex === 'number' ? b.orderIndex : null;
      if (x !== null && y !== null) return x - y;
      if (x !== null) return -1;
      if (y !== null) return 1;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
  }
  function nomsItems(items) {
    return (items || []).map(function (i) {
      return i.name;
    });
  }

  // Les blocs d'une journée, triés par heure de début.
  function blocs(d, iso) {
    if (!d) return [];
    var jour = jourSemaine(iso);
    var par = parite(iso);
    var p = plan(d, iso);
    var retires = new Set(p.removedGroups || []);
    var ajoutes = new Set(p.addedGroups || []);
    var habRetirees = new Set(p.removedHabits || []);
    var groupes = d.groups || [];
    // (l'app ne garde que les habitudes « à construire » dans les groupes, mais toutes dans les blocs ajoutés)
    var toutes = (d.habits || []).filter(function (h) {
      return !habRetirees.has(h.id);
    });
    var habitudes = toutes.filter(function (h) {
      return h.type === 'build';
    });
    var duJour = groupes.filter(function (g) {
      if (retires.has(g.id)) return false;
      if (ajoutes.has(g.id)) return true;
      if (joursGroupe(g, par).indexOf(jour) < 0) return false;
      var w = parites(g);
      return w.length === 2 || w.indexOf(par) >= 0;
    });
    var ids = new Set(duJour.map(function (g) {
      return g.id;
    }));
    (p.extras || []).forEach(function (e) {
      if (groupes.some(function (g) {
        return g.id === e.groupId;
      })) ids.add(e.id);
    });
    (p.adhoc || []).forEach(function (a) {
      ids.add(a.id);
    });
    var deplacees = new Map();
    Object.keys(p.addedHabits || {}).forEach(function (bid) {
      if (ids.has(bid)) (p.addedHabits[bid] || []).forEach(function (hid) {
        deplacees.set(hid, bid);
      });
    });
    var expr = p.exprItems || {};
    var res = [];
    duJour.forEach(function (g) {
      var hs = trierHabitudes(habitudes.filter(function (h) {
        var ailleurs = deplacees.get(h.id);
        return ailleurs ? ailleurs === g.id : h.groupId === g.id;
      }));
      res.push({
        id: g.id,
        sorte: 'groupe',
        nom: g.name || 'Groupe',
        debut: p.times[g.id] || debutGroupe(g, par, jour),
        duree: (p.durations || {})[g.id] || dureeGroupe(g),
        habitudes: hs.map(function (h) {
          return h.name;
        }).concat(nomsItems(expr[g.id])),
        couleur: g.color,
      });
    });
    (p.extras || []).forEach(function (e) {
      var g = groupes.filter(function (x) {
        return x.id === e.groupId;
      })[0];
      if (!g) return;
      var hs = trierHabitudes(toutes.filter(function (h) {
        return ((p.addedHabits || {})[e.id] || []).indexOf(h.id) >= 0;
      }));
      res.push({
        id: e.id,
        sorte: 'extra',
        nom: g.name || 'Groupe',
        debut: p.times[e.id] || e.start || debutGroupe(g, par, jour),
        duree: (p.durations || {})[e.id] || e.dur || dureeGroupe(g),
        habitudes: hs.map(function (h) {
          return h.name;
        }).concat(nomsItems(expr[e.id])),
        couleur: g.color,
      });
    });
    (p.adhoc || []).forEach(function (a) {
      var hs = trierHabitudes(toutes.filter(function (h) {
        return ((p.addedHabits || {})[a.id] || []).indexOf(h.id) >= 0;
      }));
      res.push({
        id: a.id,
        sorte: 'bloc',
        nom: a.name || 'Bloc',
        debut: p.times[a.id] || a.start || '12:00',
        duree: (p.durations || {})[a.id] || a.dur || 60,
        habitudes: hs.map(function (h) {
          return h.name;
        }).concat(nomsItems(a.items)),
        couleur: a.color || 'blue',
        ia: !!a.ia,
        fait: !!a.done || ((a.items || []).length > 0 && a.items.every(function (i) {
          return i.etat === 'fait' || (!i.etat && i.done);
        })),
        rev: a.rev || null, // séance de révision (clé de l'évaluation)
        estime: a.estime || null, // durée estimée au départ, avant correction par ton rythme
        matiere: a.matiere || null,
      });
    });
    res.forEach(function (b) {
      b.fin = hhmm(min(b.debut) + b.duree);
    });
    return res.sort(function (a, b) {
      return String(a.debut).localeCompare(String(b.debut));
    });
  }

  // ---------- Créneaux ----------
  // occupations : [{debut, fin}] en "HH:MM" ; renvoie les trous d'au moins minDuree minutes.
  function libres(occupations, de, a, minDuree) {
    var bornes = (occupations || [])
      .map(function (o) {
        return [min(o.debut), min(o.fin) <= min(o.debut) ? 1440 : min(o.fin)];
      })
      .sort(function (x, y) {
        return x[0] - y[0];
      });
    var res = [];
    var t = min(de);
    var fin = min(a);
    bornes.forEach(function (b) {
      if (b[0] > t) res.push([t, Math.min(b[0], fin)]);
      t = Math.max(t, b[1]);
    });
    if (t < fin) res.push([t, fin]);
    return res
      .filter(function (r) {
        return r[1] - r[0] >= (minDuree || 15);
      })
      .map(function (r) {
        return { debut: hhmm(r[0]), fin: hhmm(r[1]), duree: r[1] - r[0] };
      });
  }
  function chevauchements(occupations, debut, duree, ignorerId) {
    var a = min(debut);
    var b = a + duree;
    return (occupations || []).filter(function (o) {
      if (ignorerId && o.id === ignorerId) return false;
      var x = min(o.debut);
      var y = min(o.fin) <= x ? 1440 : min(o.fin);
      return x < b && a < y;
    });
  }
  // Fenêtres nommées pour placer une tâche
  var FENETRES = {
    'au plus tôt': ['00:00', '23:59'],
    matin: ['06:00', '12:00'],
    midi: ['11:30', '14:00'],
    'après-midi': ['13:30', '18:30'],
    soir: ['18:00', '23:00'],
  };
  function normFenetre(m) {
    var s = String(m || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    if (!s || /tot|plus vite|des que/.test(s)) return 'au plus tôt';
    if (/apres/.test(s)) return 'après-midi';
    if (/midi|dejeuner/.test(s)) return 'midi';
    if (/matin/.test(s)) return 'matin';
    if (/soir|nuit/.test(s)) return 'soir';
    return null;
  }
  // Premier créneau libre de la bonne durée dans la fenêtre (null s'il n'y en a pas).
  function trouverCreneau(trous, duree, fenetre, apres) {
    var f = FENETRES[fenetre] || FENETRES['au plus tôt'];
    var de = Math.max(min(f[0]), apres ? min(apres) : 0);
    var a = min(f[1]);
    for (var i = 0; i < trous.length; i++) {
      var x = Math.max(min(trous[i].debut), de);
      var y = Math.min(min(trous[i].fin), a);
      if (y - x >= duree) return hhmm(Math.ceil(x / 5) * 5 + duree <= y ? Math.ceil(x / 5) * 5 : x);
    }
    return null;
  }

  // ---------- Historique des habitudes ----------
  function stats(d, iso, n) {
    n = n || 14;
    var dates = [];
    for (var i = 0; i < n; i++) dates.push(ajouterJours(iso, -i));
    var r = {};
    (d.habits || []).forEach(function (h) {
      var faits = 0;
      var non = 0;
      dates.forEach(function (j) {
        var v = h.logs ? h.logs[j] : undefined;
        if (v === true) faits++;
        else if (v === false) non++;
      });
      r[h.id] = { faits: faits, non: non };
    });
    return r;
  }
  function joursTexte(liste) {
    var l = (liste || []).slice().sort();
    if (!l.length) return 'aucun jour';
    if (l.length === 7) return 'tous les jours';
    if (l.join() === '0,1,2,3,4') return 'lun–ven';
    if (l.join() === '5,6') return 'week-end';
    var suite = l.every(function (x, i) {
      return i === 0 || x === l[i - 1] + 1;
    });
    if (suite && l.length >= 3) return COURTS[l[0]] + '–' + COURTS[l[l.length - 1]];
    return l.map(function (x) {
      return COURTS[x];
    }).join(', ');
  }
  // Résumé compact pour l'IA : groupes, habitudes, réussite sur 14 jours.
  function resume(d, iso, maxCar) {
    if (!d) return '';
    maxCar = maxCar || 1400;
    var st = stats(d, iso, 14);
    var groupes = (d.groups || []).slice().sort(function (a, b) {
      return min(a.startTime) - min(b.startTime);
    });
    var lignes = [];
    groupes.forEach(function (g) {
      var hs = trierHabitudes((d.habits || []).filter(function (h) {
        return h.type === 'build' && h.groupId === g.id;
      }));
      var p = joursGroupe(g, 'paire');
      var im = joursGroupe(g, 'impaire');
      var w = parites(g);
      var jours = p.join() === im.join() ? joursTexte(p) : 'paire : ' + joursTexte(p) + ' ; impaire : ' + joursTexte(im);
      if (w.length === 1) jours += ' (semaines ' + w[0] + 's)';
      var variable = g.schedule && Object.keys(g.schedule).some(function (k) {
        return Object.keys(g.schedule[k] || {}).length;
      });
      var habs = hs.map(function (h) {
        var s = st[h.id] || { faits: 0, non: 0 };
        var rep = s.faits + s.non;
        return h.name + (rep ? ' ' + s.faits + '/' + rep : '');
      });
      lignes.push(
        '- ' + (g.name || 'Groupe') + ' (' + (g.startTime || '07:00') + (variable ? ' ou variable' : '') + ', ' + dureeGroupe(g) + ' min, ' + jours + ')' + (habs.length ? ' : ' + habs.join(', ') : ' : (vide)')
      );
    });
    var texte = '';
    for (var i = 0; i < lignes.length; i++) {
      if ((texte + lignes[i]).length > maxCar) {
        texte += '- … et ' + (lignes.length - i) + ' autre(s) groupe(s)\n';
        break;
      }
      texte += lignes[i] + '\n';
    }
    return texte.trim();
  }

  // ---------- Modifications d'une journée (renvoient une copie) ----------
  function modifierPlan(d, iso, fn) {
    var c = copie(d);
    c.dayPlans = c.dayPlans || {};
    c.dayPlans[iso] = fn(plan(c, iso));
    return c;
  }
  function deplacer(d, iso, id, debut) {
    if (!heureValide(debut)) throw new Error('Heure invalide : ' + debut);
    return modifierPlan(d, iso, function (p) {
      p.times = Object.assign({}, p.times);
      p.times[id] = debut;
      return p;
    });
  }
  function changerDuree(d, iso, id, minutes) {
    var m = Math.max(15, Math.min(600, Math.round(Number(minutes) || 0)));
    return modifierPlan(d, iso, function (p) {
      p.durations = Object.assign({}, p.durations);
      p.durations[id] = m;
      return p;
    });
  }
  function retirer(d, iso, id) {
    return modifierPlan(d, iso, function (p) {
      if ((p.extras || []).some(function (e) {
        return e.id === id;
      })) {
        p.extras = p.extras.filter(function (e) {
          return e.id !== id;
        });
      } else if ((p.adhoc || []).some(function (a) {
        return a.id === id;
      })) {
        p.adhoc = p.adhoc.filter(function (a) {
          return a.id !== id;
        });
        p.times = Object.assign({}, p.times);
        delete p.times[id];
        p.durations = Object.assign({}, p.durations);
        delete p.durations[id];
      } else {
        p.removedGroups = (p.removedGroups || []).filter(function (x) {
          return x !== id;
        }).concat([id]);
        p.addedGroups = (p.addedGroups || []).filter(function (x) {
          return x !== id;
        });
      }
      return p;
    });
  }
  // Ajoute un bloc express (comme le bouton « + » de l'éditeur de journée).
  function ajouter(d, iso, o) {
    if (!heureValide(o.debut)) throw new Error('Heure invalide : ' + o.debut);
    var id = 'x_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    var c = modifierPlan(d, iso, function (p) {
      p.adhoc = (p.adhoc || []).concat([
        {
          id: id,
          name: String(o.nom || 'Bloc').trim().slice(0, 80),
          start: o.debut,
          dur: Math.max(15, Math.min(600, Math.round(Number(o.duree) || 30))),
          color: o.couleur || 'violet',
          alarm: !!o.alarme,
          sound: 'bip',
          ia: true,
          noeudId: o.noeudId || undefined,
          rev: o.rev || undefined,
          estime: o.estime || undefined,
          matiere: o.matiere || undefined,
          // étapes cochables dans le bloc, comme les éléments d'un groupe express
          items: (o.etapes || []).length
            ? o.etapes.map(function (nom, k) {
                return { id: 'i_' + Date.now() + '_' + k + Math.random().toString(36).slice(2, 5), name: String(nom).slice(0, 80), dur: Math.max(5, Math.round((Number(o.duree) || 30) / o.etapes.length)), etat: 'vide', done: false };
              })
            : undefined,
        },
      ]);
      return p;
    });
    return { donnees: c, id: id };
  }

  window.Journee = {
    CLE: CLE,
    lire: lire,
    ecrire: ecrire,
    dispo: dispo,
    dateISO: dateISO,
    ajouterJours: ajouterJours,
    jourSemaine: jourSemaine,
    parite: parite,
    nomJour: nomJour,
    NOMS_JOURS: NOMS_JOURS,
    min: min,
    hhmm: hhmm,
    heureValide: heureValide,
    plan: plan,
    blocs: blocs,
    libres: libres,
    chevauchements: chevauchements,
    FENETRES: FENETRES,
    normFenetre: normFenetre,
    trouverCreneau: trouverCreneau,
    stats: stats,
    resume: resume,
    deplacer: deplacer,
    changerDuree: changerDuree,
    retirer: retirer,
    ajouter: ajouter,
  };
})();
