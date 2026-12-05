# Arbre des objectifs

Mon arbre d'objectifs, installable comme une application sur téléphone et sur PC, avec un assistant IA qui tourne sur mon Xiaomi 14 (Ollama dans Termux), sans Internet.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | l'application (inchangée, plus 11 lignes pour l'installation et l'IA) |
| `ia.js` | l'assistant IA : discussion, devoirs Pronote, rangement des objectifs libres, questions pour mieux me connaître, réglages |
| `journee.js` | lit et modifie tes journées de l'app d'habitudes (seulement quand l'arbre est ouvert dans l'APK d'habitudes) |
| `pont.js` | à mettre dans l'APK d'habitudes : ajoute l'onglet « Arbre » à sa barre du bas |
| `manifest.webmanifest` | nom, couleurs et icônes de l'application installée |
| `sw.js` | garde une copie de l'app pour l'ouvrir sans connexion |
| `icons/` | les icônes |

## Publier sur GitHub Pages

1. Crée un dépôt **public** sur GitHub (GitHub Pages est gratuit pour les dépôts publics).
2. Dans le dépôt : **Add file → Upload files**, glisse tout le contenu de ce dossier (pas le dossier lui-même), puis **Commit changes**.
3. **Settings → Pages**, puis sous « Build and deployment » : **Source = Deploy from a branch**, branche **main**, dossier **/ (root)**, **Save**.
4. Après une ou deux minutes, l'app est en ligne à l'adresse `https://<ton-pseudo>.github.io/<nom-du-dépôt>/`.

Le code est public, mais **pas tes objectifs** : ils restent dans ton navigateur (localStorage). Ne mets jamais ton fichier d'export `.json` dans le dépôt.

## Récupérer tes objectifs

Chaque adresse a sa propre mémoire : la nouvelle adresse démarre avec un arbre vide.
Sur l'ancienne version : **Exporter**. Sur la nouvelle : **Importer** le fichier `.json`.
Fais pareil sur chaque appareil (PC, téléphone).

## Installer l'application

- **Chrome sur PC** : icône d'installation à droite de la barre d'adresse.
- **Android (Chrome)** : menu ⋮ → Installer l'application (ou Ajouter à l'écran d'accueil).
- **iPhone (Safari)** : bouton Partager → Sur l'écran d'accueil.

## Assistant IA

La version complète (habitudes, journées, mémoire) tourne dans l'APK d'habitudes : voir `INSTALLER-DANS-L-APK.md` dans `assemblage-apk.zip`. Ouvert depuis GitHub Pages, l'arbre garde l'assistant, mais sans les journées.

L'IA tourne sur le Xiaomi 14, dans Termux (Ollama + hub Pronote) : voir `hub-pronote/LISEZMOI.md` et le mode d'emploi.
Chrome demandera l'autorisation d'accéder aux appareils du réseau local : accepte.

- **Elle propose, tu valides** : chaque changement de l'arbre attend ton clic sur « Valider ». Elle n'a aucun outil pour supprimer.
- **Questions pour mieux te connaître** : une question à la fois (chaque jour par défaut, réglable dans Réglages). Un point « • » sur le bouton *Assistant IA* signale qu'une question t'attend. Ta réponse part à l'IA, qui propose d'en garder l'essentiel dans ton profil, dans la section « Ce que l'IA a appris sur moi ». Les objectifs en retard et tes grands objectifs donnent aussi des questions.

- **Développer avec Claude** : dans le panneau d'un objectif, « Copier pour Claude » puis « Coller la réponse » ; un aperçu avant tout ajout, et « Annuler cet ajout ».
- **Révisions** (dans l'APK) : l'onglet *Révisions* repère tes évaluations dans Pronote (contrôles de l'emploi du temps, devoirs qui parlent d'interro, de DS, de bac blanc) ; tu peux aussi en ajouter à la main. Le code étale les séances (apprendre tôt, se tester plusieurs fois, court auto-test la veille avant 21 h) selon la taille de l'évaluation, et les écrit dans tes habitudes après un aperçu.
- **Ton vrai rythme** (dans l'APK) : après une tâche placée par l'IA, l'onglet *Journée* te demande combien de temps elle t'a pris ; l'app corrige ensuite les durées estimées (médiane, par matière dès 3 mesures).

## Mettre à jour

Remplace les fichiers modifiés dans le dépôt (**Add file → Upload files**). La nouvelle version arrive à la prochaine ouverture avec connexion.
