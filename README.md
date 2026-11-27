# HB Power Spy

Extension de navigateur (Chrome, Edge, Brave) pour la Bibliothèque publicitaire Meta :
enregistrer des publicités, des pages et des filtres, télécharger les vidéos, et suivre une liste de boutiques par pays.

## Télécharger

**[HB-Power-Spy-extension.zip](https://github.com/lauriskimm1-beep/hb-power-spy/raw/main/dist/HB-Power-Spy-extension.zip)** (dernière version)

## Installer

1. Décompresser le zip dans un dossier qui ne bougera plus.
2. Ouvrir `edge://extensions` (ou `chrome://extensions`) et activer **Mode développeur**.
3. Cliquer **Charger l'élément décompressé** et choisir le dossier `hb-power-spy` (celui qui contient `manifest.json`).
4. Ouvrir la Bibliothèque publicitaire : une ligne avec le bouton mauve **Options** apparaît au-dessus de chaque publicité.

Pour passer à une nouvelle version : décompresser par-dessus le même dossier, puis cliquer sur le bouton de rechargement
de l'extension. Les données enregistrées sont gardées.

## Ce qui se met à jour tout seul

- **La liste des pages** (`data/pages.json`) : l'extension la relit toutes les 6 heures. Rien à faire.
- **L'extension elle-même** : elle affiche un bandeau quand une nouvelle version est publiée ici, avec le lien.
  Le remplacement des fichiers reste manuel tant que l'extension n'est pas publiée sur un store.

## Contenu du dépôt

| Dossier | Contenu |
|---|---|
| `extension/` | Le code de l'extension (Manifest V3, sans dépendance) |
| `data/pages.json` | La liste des pages suivies, par pays, avec le nombre de publicités actives au dernier comptage |
| `dist/` | Le zip prêt à installer |

Les données viennent de la Bibliothèque publicitaire Meta, qui est publique. L'extension ne collecte rien toute seule :
elle n'enregistre que ce sur quoi l'utilisateur clique, et garde tout dans le navigateur.

Drapeaux : [flag-icons](https://github.com/lipis/flag-icons), licence MIT (`extension/flags/LICENSE.txt`).
