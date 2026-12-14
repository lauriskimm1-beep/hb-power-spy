# HB Power Spy - Ad Library Saver (v0.13.1)

Extension Chrome pour la Bibliothèque publicitaire Meta (facebook.com/ads/library).

## Ce qu'elle fait
- Une ligne au-dessus de chaque publicité : l'état (**Active**), deux boutons côte à côte : **Pub** (mauve : enregistre cette publicité dans l'onglet
  **Publicités** ; cliquer encore la retire) et **Page** (vert : enregistre la page de l'annonceur dans
  **Mes pages** en un clic, pendant que vous faites défiler ; cliquer encore la retire), **Télécharger** (la flèche à côté choisit vidéo, image ou tout) et le bouton **Options** (enregistrer la page, voir toutes ses pubs, ouvrir la page ou le site, copier le lien ou le texte, ouvrir le dashboard).
- Sous cette ligne, **depuis combien de jours la publicité tourne** et sa date de début (« 10 jours actifs · depuis le 03/12/2026 »), lues sur les dates que Meta affiche. Meta ne publie pas le budget dépensé : il n'est donc pas affiché.
- Un panneau « HB Power Spy » en bas à gauche : **enregistrer le filtre en cours** (pays, mot-clé, statut, média, dates) et le rouvrir en un clic.
- Un **dashboard** (icône de l'extension → « Ouvrir le dashboard ») : publicités enregistrées avec miniature, texte, CTA, domaine, tags et notes ; **Mes pages** (les pages enregistrées avec le bouton « Page », la dernière en premier, pour y revenir et voir leurs publicités) ; filtres ; export / import.
- Les fichiers téléchargés vont dans `Téléchargements/HB_Power_Spy/<Page>_<ID>.mp4`.

## Liste des pages (mise à jour automatique)
L'onglet **Pages** du dashboard contient les boutiques suivies : Zambie, Zimbabwe, Afrique du Sud, Tanzanie, Kenya, Ouganda.
- Filtre **pays** : les pages de ce pays, triées par publicités actives.
- Une page active dans plusieurs pays apparaît dans chacun, avec une pastille par pays : le drapeau et le nombre de
  publicités actives. Cliquer sur une pastille ouvre ses publicités actives de ce pays dans Meta.
- Colonne « Paiement à la livraison » : **Oui** (écrit dans la plupart de ses publicités), **En partie** (dans une partie
  seulement), **À vérifier** (boutique locale, pas écrit dans ses publicités).
- Bouton « Ouvrir dans Ad Library » : toutes les publicités actives de la page (du pays filtré, ou tous pays).
- **Mise à jour automatique** : la liste en ligne est relue toutes les 6 heures et à l'ouverture du dashboard.
  Les nouvelles boutiques portent la pastille « Nouveau », les chiffres sont rafraîchis, vos notes sont gardées.
  Rien à installer, aucun compte à connecter.
- Onglet **Seeds Spy** (sous Dropshippers) : les pages qui vendent des graines dans tous les pays (Afrique, Europe,
  Amériques, Golfe & Moyen-Orient, Asie, Océanie) et les dropshippers mondiaux qui en vendent, avec leurs publicités
  actives dans leurs pays et en Afrique, leurs pubs graines et paiement à la livraison, le lien de la publicité où
  chaque page a été trouvée et le bouton « Ouvrir dans Ad Library ». Filtres par zone, par pays et par type.
  La recherche continue tous les jours : les nouvelles pages trouvées portent la pastille « Nouveau ».
- Quand une nouvelle version de l'extension existe, un bandeau jaune l'annonce avec le lien de téléchargement.
- En secours : Paramètres → « Importer une liste à la main ».

## Installation (chaque membre de l'équipe)
1. Décompresser le fichier zip dans un dossier qui ne bougera plus.
2. Ouvrir `chrome://extensions`, activer **Mode développeur** (en haut à droite).
3. Cliquer **Charger l'extension non empaquetée** et choisir le dossier `hb-power-spy`.
4. Ouvrir la Bibliothèque publicitaire : une ligne avec le bouton mauve **Options** apparaît au-dessus de chaque publicité.

Fonctionne aussi sur Edge et Brave (même procédure).

## Partager avec l'équipe
Les données restent dans le navigateur de chacun (rien n'est envoyé sur un serveur).
Dashboard → **Export / Import** → « Tout (JSON) » : envoyez le fichier à un collègue, qui l'importe. L'import ajoute sans rien écraser.

## À savoir
- Les liens des vidéos Meta **expirent** au bout de quelques jours : téléchargez la vidéo au moment où vous enregistrez la publicité
  (ou activez « Télécharger automatiquement » dans Paramètres).
- Si « Télécharger » ne trouve pas la vidéo, lancez la lecture de la vidéo puis recliquez.
- L'extension ne fait défiler ni ne collecte rien toute seule : elle n'enregistre que ce sur quoi vous cliquez.
- Meta change régulièrement la structure de ses pages. Si la ligne n'apparaît plus, il faudra mettre à jour `content.js`.
