# notion-local

**Quitter Notion sans perdre Notion.**
Tu exportes tes espaces une fois. Tu obtiens un site sur ton ordi qui ressemble à Notion et marche comme lui : barre latérale, bases en tableau et en Kanban, recherche dans tout le texte, équations, code, vidéos. Et tu peux **modifier** tes pages. Tes notes restent de simples fichiers Markdown et CSV. Pas de compte, pas de cloud, pas d'abonnement.

🇬🇧 [English version](README.md)

![Page d'accueil de l'espace d'exemple](docs/home.jpg)

Je l'ai construit avec [Claude Code](https://claude.com/claude-code) pour sortir 5 espaces Notion de mon abonnement : 4 677 pages, 160 bases, 8 Go de fichiers. Tout le process est ci-dessous.

## Ce que tu obtiens

- **Barre latérale** comme Notion : espaces, arbre des pages, ⌘\\ pour la masquer.
- **Bases** en tableau (colonnes typées, étiquettes en couleur, relations) ou en Kanban, avec les tris enregistrés dans Notion.
- **Recherche** (⌘K) dans les titres *et* le texte : extraits, aperçu, filtres (espace, dans une page, type, année), `"expression exacte"`, `-mot` pour exclure, fautes de frappe corrigées.
- **Fiches** avec leurs propriétés en haut, comme dans Notion.
- **Équations** (KaTeX), **code** coloré avec bouton Copier, **vidéos**, PDF, fichiers joints, signets, encadrés, cases à cocher, liens entrants.
- Thème clair et sombre.
- Marche **hors ligne en simples fichiers**, ou par un petit serveur local pour **modifier**.

![Vue Kanban](docs/board.jpg)
![Recherche](docs/search.jpg)

## Essayer avec l'exemple

```bash
git clone https://github.com/MattiooFR/notion-local.git
cd notion-local && npm install

cp -R example/notion-export /tmp/mon-archive          # un faux export Notion de 2 espaces
for w in /tmp/mon-archive/*/; do python3 scripts/clean_export.py "$w"; done
node build.mjs /tmp/mon-archive                       # site en lecture seule
open "/tmp/mon-archive/Ouvrir comme Notion.html"

node serve.mjs /tmp/mon-archive                       # ou modifiable, sur http://127.0.0.1:3018
```

Il faut Node 20+ et Python 3.

## Sortir ton propre Notion

**1. Exporte chaque espace.** Dans Notion : *Paramètres → Général → Exporter*. Choisis **Markdown & CSV**, active **Inclure les pages privées** et **Créer des dossiers pour les sous-pages**. Le lien de téléchargement arrive dans la **boîte de réception de Notion** (dans l'appli, pas forcément par email). Il expire au bout de 7 jours.

**2. Dézippe sans casser les accents.** Sur Mac, `unzip` abîme les noms accentués. Utilise :

```bash
mkdir -p ~/ArchiveNotion/"Mon espace"
ditto -x -k "Export-xxxx.zip" ~/ArchiveNotion/"Mon espace"
```

Garde les zips quelque part : c'est ton original intact.

**3. Nettoie chaque espace.** Notion met un identifiant de 32 caractères dans chaque nom de fichier et chaque lien. Le script les retire, réécrit les liens et recrée les pages d'index de base que Notion oublie parfois :

```bash
python3 scripts/clean_export.py ~/ArchiveNotion/"Mon espace"
python3 scripts/check_links.py  ~/ArchiveNotion/"Mon espace"   # doit dire 0 cassé, ou expliquer chacun
```

**4. Construis et ouvre.**

```bash
node build.mjs ~/ArchiveNotion
open ~/ArchiveNotion/"Ouvrir comme Notion.html"
```

Le site va dans `~/ArchiveNotion/_site/`. Il est refait à partir des Markdown à chaque fois : environ 2 secondes pour 4 700 pages.

Le dossier est aussi un **coffre Obsidian** valide, et Claude Code peut le lire et y chercher directement : c'est du texte.

## Modifier

```bash
node serve.mjs ~/ArchiveNotion          # http://127.0.0.1:3018
```

![Éditeur](docs/editor.jpg)

- **✎ Modifier** (⌘E) ouvre la source de la page à côté d'un aperçu en direct. ⌘S enregistre. ⌘B, ⌘I, ⌘K mettent en forme. Les listes continuent sur Entrée.
- **＋** à côté d'une page dans la barre latérale crée une sous-page. Sur une base, ça crée une fiche avec une ligne vide par propriété.
- Sur une fiche, les lignes `Propriété : valeur` en haut sont recopiées dans le CSV de la base. Le tableau et le Kanban restent à jour.
- **Chaque enregistrement garde la version d'avant** dans `_historique/`. Le menu *Versions* la ramène dans l'éditeur.
- Un enregistrement est **refusé si le fichier a changé sur le disque** depuis l'ouverture. Rien n'est écrasé en silence.
- Le serveur n'écoute que `127.0.0.1` et refuse les requêtes venues d'autres sites.

## Ce que l'export de Notion ne contient pas

Perdu par l'export de Notion, pas par cet outil :

- les **filtres** des vues, les **types de vue** autres que tableau (galerie, calendrier…), l'ordre des colonnes et les vraies **couleurs** des étiquettes ;
- les **icônes et couvertures** des pages, sauf un emoji au début du titre ;
- les **blocs dépliables** (exportés en listes), les **colonnes**, les **couleurs** de texte, les légendes d'images.

## Licence

MIT. marked (MIT), KaTeX (MIT) et highlight.js (BSD-3-Clause) gardent leur licence.
Notion est une marque de Notion Labs, Inc. Ce projet n'est pas lié à Notion.
