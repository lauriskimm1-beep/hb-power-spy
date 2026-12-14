# HB Power Spy

Extension de navigateur (Chrome, Edge, Brave) pour la Bibliothèque publicitaire Meta :
enregistrer des publicités, des pages et des filtres, télécharger les vidéos, et suivre une liste de boutiques par pays.

## Télécharger

**[HB-Power-Spy-extension.zip](https://github.com/lauriskimm1-beep/hb-power-spy/raw/main/dist/HB-Power-Spy-extension.zip)** (dernière version)

## Accès

L'extension s'ouvre avec un nom d'utilisateur et un mot de passe personnels, donnés par l'administrateur.

- **Équipe** : consulter les listes de boutiques, ouvrir leurs publicités et leur page produit, enregistrer et
  télécharger des publicités, enregistrer des filtres. Les listes, les données et les réglages ne peuvent pas être
  modifiés.
- **Administrateur** : tout.

Chaque personne a son propre accès, qui peut être retiré sans toucher aux autres ni rien réinstaller
(`data/access.json` ne contient que des empreintes, ni les noms ni les mots de passe). Un accès retiré cesse de
fonctionner dans les heures qui suivent.

## Installer sur Mac, avec mise à jour automatique (recommandé)

1. Ouvrir l'application **Terminal**, coller cette ligne et appuyer sur Entrée :

   ```
   curl -fsSL https://raw.githubusercontent.com/lauriskimm1-beep/hb-power-spy/main/install-mac.sh | bash
   ```

   Elle met l'extension dans le dossier `HB-Power-Spy/hb-power-spy` de votre dossier personnel et installe une petite
   tâche qui regarde toutes les 30 minutes si une nouvelle version est publiée ici.
2. Ouvrir `edge://extensions` (ou `chrome://extensions`), activer **Mode développeur**, retirer l'ancienne
   HB Power Spy si elle est là.
3. Cliquer **Charger l'élément décompressé** et choisir le dossier `HB-Power-Spy/hb-power-spy`.

C'est tout, et c'est la dernière fois : à chaque nouvelle version, les fichiers sont remplacés et l'extension se
recharge toute seule. Les données enregistrées sont gardées.

Pour enlever la mise à jour automatique :

```
launchctl unload ~/Library/LaunchAgents/com.hbpowerspy.update.plist
rm -rf ~/Library/LaunchAgents/com.hbpowerspy.update.plist ~/HB-Power-Spy
```

## Installer à la main (Windows, ou sans mise à jour automatique)

1. Décompresser le zip dans un dossier qui ne bougera plus.
2. Ouvrir `edge://extensions` (ou `chrome://extensions`) et activer **Mode développeur**.
3. Cliquer **Charger l'élément décompressé** et choisir le dossier `hb-power-spy` (celui qui contient `manifest.json`).
4. Ouvrir la Bibliothèque publicitaire : une ligne avec le bouton mauve **Options** apparaît au-dessus de chaque publicité.

Pour passer à une nouvelle version : décompresser par-dessus le même dossier. L'extension se recharge toute seule dans
les deux minutes. Les données enregistrées sont gardées.

## Ce qui se met à jour tout seul

- **La liste des pages** (`data/pages.json`) : l'extension la relit toutes les 6 heures. Rien à faire.
- **L'extension elle-même** : toute seule sur un Mac installé avec la commande ci-dessus. Ailleurs, elle affiche un
  bandeau quand une nouvelle version est publiée ici, avec le lien.

## Contenu du dépôt

| Dossier | Contenu |
|---|---|
| `extension/` | Le code de l'extension (Manifest V3, sans dépendance) |
| `data/pages.json` | Les pages suivies avec leur nombre de publicités actives au dernier comptage : boutiques à paiement à la livraison par pays (`pages`), gros dropshippers à paiement par carte (`dropshippers`) et vendeurs de graines dans tous les pays (`seeds`, onglet Seeds Spy) |
| `data/access.json` | Les empreintes des accès valides (jamais les noms ni les mots de passe) |
| `dist/` | Le zip prêt à installer |
| `install-mac.sh` | L'installation avec mise à jour automatique pour Mac |

Les données viennent de la Bibliothèque publicitaire Meta, qui est publique. L'extension ne collecte rien toute seule :
elle n'enregistre que ce sur quoi l'utilisateur clique, et garde tout dans le navigateur.

Drapeaux : [flag-icons](https://github.com/lipis/flag-icons), licence MIT (`extension/flags/LICENSE.txt`).
