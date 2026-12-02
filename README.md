# Picture2Complexe
Complex image transformation studio with adaptive rendering, localized AI upscaling and GPU acceleration.

## Branche expérimentale · Rendu Rust et WebAssembly

Cette branche fait tourner les boucles de rendu direct et inverse dans le
navigateur via un module WebAssembly compilé en Rust. Le parseur TypeScript
valide les expressions et transmet leurs instructions à Rust. Les
compositions, les filtres, la transparence et le préfiltrage sont pris en
charge. Les chemins TypeScript restent disponibles comme référence et
secours si le module est absent ou indisponible.

Avec Node.js 24 et Rust via rustup, construis la cible déclarée dans
`rust-toolchain.toml`, puis lance le studio et la suite de tests.

```powershell
npm run build:wasm
node --test
node scripts/serve.mjs
```

Le serveur fournit le module WebAssembly. Les pixels restent dans le
navigateur. Le planificateur multirésolution, les commandes du studio et
l’export restent en TypeScript/JavaScript. La suite compare les deux rendus
sur les mêmes images. Elle signale les tests WebAssembly comme ignorés si
le module n’a pas encore été construit.

Les raccourcis incluent `z²`, `sqrt(z)`, `ln(z)`, `sin(z)`, `cos(z)`,
`exp(z)` et `1/z`. Dans le champ libre, écris `z^2` pour une puissance.
`ln` est un alias de `log`. Les noms des PNG indiquent la date et l’heure
locales du téléchargement, la formule du dernier rendu et le mode utilisé.

## Assemblage de fonctions

Coche **Assembler des fonctions**. La première ligne initialise la
formule. Les liaisons suivantes combinent les lignes de gauche à droite.
**Composer** applique la fonction de la ligne au résultat précédent ;
**En exposant de** élève ce résultat à la puissance donnée par la ligne.
**Suite** termine un enchaînement sur la dernière ligne.

Coche **Parenthèse** sur la ligne qui ferme un groupe et sélectionne sa
ligne d’ouverture. Les groupes peuvent s’imbriquer. La case **Modifier
la formule** permet une saisie libre à partir de la formule affichée ;
décocher la case revient à la formule des lignes.

L’inverse accepte un numérateur `a` et un coefficient `b` au dénominateur.
Le sinus, le cosinus, le logarithme et les fonctions apparentées acceptent
un coefficient `a` devant la fonction et un coefficient `b` dans son
argument. Le champ `p` règle la puissance de l’argument. Les préréglages
Carré, Cube et Puissance suivent la forme `a*z^(p*b)`, avec un exposant de
base de 2, 3 et 2 respectivement. La sauvegarde locale conserve les
liaisons, les groupes et les paramètres de chaque ligne.

## Import SVG

Les tracés et formes simples d’un SVG sont déformés en coordonnées
vectorielles. Le moteur approxime les courbes par subdivision adaptative.
**Télécharger le SVG** conserve les tracés modifiables. **Télécharger le
PNG** dessine ces mêmes tracés à la taille choisie pour l’export.
La définition de l’aperçu règle uniquement le nombre de pixels affichés.

Les dégradés simples sont recalés sur les formes déformées. Une coupure
sépare les traits. Quand un remplissage ou des subdivisions manquent,
**Télécharger le SVG partiel** conserve les tracés disponibles.
Les éléments non pris en charge (par exemple texte, masques et filtres)
sont affichés via le moteur de pixels avec un message explicite.

## Format et centrage de l’export PNG

Choisis le format d’origine, 1:1, 16:9, 9:16 ou une largeur et une hauteur
personnalisées. Les formats prédéfinis visent le plus grand côté du rendu,
dans la limite des dimensions disponibles. Les proportions de l’image
sont conservées et les marges restent transparentes.

**Centrer automatiquement le PNG** ajuste la position du motif avant
l’export à partir de ses limites transformées. Le calcul reprend l’image
source et peut récupérer des zones hors du cadre de l’aperçu. Si le motif
dépasse le format choisi, il est réduit uniformément pour y tenir. La
navigation reste indépendante du téléchargement.

## Aperçu expérimental · Maillage adaptatif

Ajoute `?mesh=1` à l’adresse du studio local, après avoir reconstruit le
module WebAssembly. Le maillage transforme des cellules de l’image source,
puis échantillonne l’image dans les triangles projetés. Les rendus inverses
des préréglages restent accessibles. En cas de limite du rasteriseur, le
studio indique le retour au transport direct.

Le statut distingue les pixels couverts par la géométrie approchée, ceux
qui sont couverts et transparents, et les cellules source incertaines.
Si le rasteriseur refuse les dimensions du rendu, le studio essaie une
fois à demi-définition avant le retour au transport direct. Un aperçu de
maillage réduit ou incomplet n’est pas proposé à l’export.

## V0.2.3 · Planification multirésolution

`planImageResolution` estime la demande locale en pixels à partir de la
fonction et partage l’image source en tuiles. Les niveaux proposés sont
×1, ×2 et ×4. Le plan sonde jusqu’à neuf points par tuile et affine
lorsque les mesures varient ou combinent des points valides et indéfinis.
Les dimensions visées sont de 16 à 128 pixels. Le plafond de planification
est de 2 048 tuiles jusqu’à 3 mégapixels et de 1 024 jusqu’à 12 mégapixels.
Au-delà, il suit la grille nécessaire pour rester à 128 pixels par axe,
dans la limite du format 8K DCI. Pour une image 8K UHD de 7 680 × 4 320
pixels, la grille contient 2 040 tuiles (60 × 34).

Le budget de temps de cette étape est de 333 ms. Il passe à 500 ms à partir
du nombre de pixels de la 8K UHD. Les sondes et subdivisions s’arrêtent à
l’approche de l’échéance, avec une marge pour restituer la
géométrie. Un plan interrompu conserve la couverture de l’image et signale
les tuiles à affiner ou à sonder. Les mesures en cours se terminent avant
la vérification suivante. Les demandes inconnues ou au-delà de ×4 restent
signalées.

```typescript
import { compileExpression } from "./src/expression/index.ts";
import { planImageResolution } from "./src/render/plan-image.ts";

const { tiles } = planImageResolution(compileExpression("z^2"), 1600, 1200);
```

Le plan est disponible pour les étapes suivantes du moteur. L’aperçu et
l’export utilisent les filtres de la V0.2.2. Les tests de rendu incluent des
motifs périodiques et des bordures à alpha partiel.

## V0.2.2 · Préfiltrage à la réduction

Le préréglage **Réduction ×0,5** garde les dimensions du fichier et réduit
l’image autour de son centre. Avec un filtre inverse, **Préfiltrer la
réduction** est activé au départ. Chaque pixel de sortie couvre alors
deux pixels source par axe. Le mode **Plus proche (inverse)** utilise dans
ce cas une moyenne surfacique. Les autres modes élargissent leur noyau en
fonction de cette empreinte. Les contributions hors image restent
transparentes et la moyenne est calculée en lumière linéaire avec alpha
prémultiplié.

Décoche **Préfiltrer la réduction** pour voir le rendu du même filtre
sans correction de la minification. Les rotations et l’identité gardent
leur empreinte d’un pixel, et les expressions libres utilisent toujours
le transport direct.

## V0.2.1 · Filtres d’interpolation

Choisis **Identité**, **Rotation +90°** ou **Rotation +30°**, puis un filtre.
Les modes **Plus proche**, **Bilinéaire**, **Bicubique** (Catmull–Rom) et
**Lanczos** (rayon 3) échantillonnent l’image source avec l’inverse connu
du préréglage. La rotation de 30° permet de voir la différence entre les
filtres. Tu peux alterner les filtres en gardant le même zoom et cadrage
d’aperçu. L’export PNG correspond au dernier rendu affiché.

Le **Transport direct** est le réglage initial et s’applique aussi aux
expressions libres et aux compositions. Les filtres gardent le cadre de
sortie. Ils interpolent les couleurs sRGB en lumière linéaire avec alpha
prémultiplié. Les contributions hors de l’image sont transparentes. Le
préfiltrage pour la réduction et l’antialiasing adaptatif suivent en V0.2.2.

## V0.2.0 · Demande de résolution locale

`measureDemandAt` dans `src/math/resolution.ts` estime le jacobien réel de
la fonction dans les axes complexes, puis applique le rapport des échelles
destination/source. `min` et `max` sont les facteurs le long des deux
directions principales, en pixels destination par pixel source. `area` est le
facteur d’aire absolu et `orientation` le signe du déterminant.

```typescript
import { compileExpression } from "./src/expression/index.ts";
import { measureDemandAt } from "./src/math/resolution.ts";

const demande = measureDemandAt(compileExpression("z^2"), { re: 0.4, im: 0.3 }, 320, 400);
// min ≈ max ≈ 1.25, area ≈ 1.5625, orientation = 1
```

L’estimation travaille par différences finies. Elle renvoie `null` si les
échelles sont invalides ou si la dérivée ne peut pas être estimée de façon
cohérente. Les tests couvrent des coupures et des pôles connus. Les mesures
sont disponibles dans le moteur. L’aperçu et le PNG utilisent toujours le
transport direct de la V0.1.

## V0.1.9 · Stabilisation du transport

Les tests de rendu couvrent les deux côtés des coupures de `log` et `sqrt`,
la transparence aux pôles et la priorité du premier pixel visible lors des
superpositions. L’historique sépare la saisie d’un coefficient de l’action
qui suit dans la chaîne.

## V0.1.8 · Historique de composition

**Annuler** et **Rétablir** reviennent sur les ajouts, retraits, déplacements
et changements de coefficients. L’historique garde jusqu’à 64 états de la
chaîne, état courant compris. Une nouvelle modification après une annulation
efface la suite qu’on pouvait rétablir. Les images restent en dehors de
l’historique. Clique sur **Transformer** pour appliquer la chaîne restaurée.

**Tout effacer** vide la chaîne en une étape que tu peux annuler.
**Enregistrer** garde la dernière composition valide dans ce navigateur,
avec les paramètres de chaque occurrence. **Charger** la restaure, même
après rechargement de la page. Seule la composition est enregistrée.

## V0.1.7 · Occurrences et coefficients

**Répéter** insère une copie juste après l’étape choisie. **Retirer**
supprime cette occurrence. Les quatre coefficients de chaque transformation
de Möbius sont indépendants. Utilise des expressions complexes constantes
comme `1+i`. Le déterminant `ad − bc` doit être non nul.

## V0.1.6 · Réorganisation de la chaîne

Glisse une fonction sur une autre pour changer sa position. Les boutons
**Monter** et **Descendre** offrent le même contrôle au clavier et au tactile.
La numérotation et la formule suivent immédiatement le nouvel ordre. Clique
sur **Transformer** pour actualiser le résultat.

## V0.1.5 · Composition de fonctions

Active **Composer des fonctions**, puis sélectionne les fonctions dans l’ordre
où tu veux les appliquer. Une seconde sélection retire la fonction et la
chaîne est renumérotée. La formule est mise à jour avant **Transformer**.
Par exemple, exponentielle, tangente, Möbius puis sinus donnent
`sin(mobius(tan(exp(z)), 1, 0, 0, 1))`.

Le préréglage de Möbius représente l’identité avec ses coefficients par défaut.
La chaîne vide représente aussi l’identité. Le moteur applique toute la
chaîne aux coordonnées et rasterise une seule fois. Désactive la composition
pour revenir à ton expression libre. Le mode composition évalue les étapes
séparément. Une formule composée très longue ou imbriquée peut dépasser les
limites du champ d’expression libre si tu la recopies.

## V0.1.4 · Comparateur avant/après

Après une transformation, **Comparer avant/après** superpose le résultat à
l’image source. **Avant** est à gauche du séparateur, **Après** à droite.
Déplace la poignée à la souris ou au doigt. Au clavier, les flèches déplacent
la séparation et les touches Début et Fin affichent une vue entière.

Le zoom et le déplacement sont communs dans le comparateur. Quitter ce mode
restaure les cadrages individuels si la synchronisation était désactivée.
Les zones transparentes du résultat restent sur le damier. Le séparateur
agit sur l’affichage, et **Télécharger le PNG** garde le rendu entier.

## V0.1.3 · Export PNG

Après la transformation, **Télécharger le PNG** enregistre le résultat sur
l’appareil. Les dimensions indiquées au-dessus du résultat sont celles du
fichier téléchargé. Le PNG conserve la transparence et le cadrage du rendu.
Le zoom, le déplacement et la synchronisation ne changent pas le fichier.

## V0.1.2 · Navigation dans les aperçus

Les deux aperçus se déplacent indépendamment au départ. Utilise la molette
autour du pointeur ou pince autour du milieu des doigts pour zoomer. Glisse à
la souris ou avec un doigt pour déplacer l’image. La page reste défilable en
dehors des aperçus.

Les boutons `+` et `−` zooment autour du centre de l’aperçu, de ×1 (image
entière) à ×8. Le bouton **Réinitialiser** revient à l’image entière. Avec
l’aperçu au clavier, utilise `+`, `-`, les flèches et `0` pour le recentrer.

**Synchroniser les aperçus** reprend le zoom et le centre relatif du dernier
aperçu manipulé. Tant que l’option est active, chaque geste ou réinitialisation
agit sur les deux cadres. Le zoom et le déplacement agissent uniquement sur
l’affichage. Le rendu garde ses dimensions et son cadrage. Un nouvel import
recentre les aperçus. Une nouvelle formule conserve la position d’inspection.

## V0.1.1 · Premier rendu local

Avec Node.js 24, lance `node scripts/serve.mjs` et ouvre
[http://127.0.0.1:4173](http://127.0.0.1:4173). Choisis une image à
transformer, puis saisis une expression ou utilise un préréglage. Le navigateur
décode et transforme l’image sur l’appareil. Le serveur local fournit les
fichiers de l’interface et du moteur.

Sous Windows, si PowerShell ne trouve pas `node`, indique le chemin complet
du `node.exe` fourni avec Codex et celui de `scripts/serve.mjs`. Remplace les
deux chemins d’exemple par ceux de ton PC.

```powershell
& "C:\chemin\vers\node.exe" "C:\chemin\vers\Picture2Complexe\scripts\serve.mjs"
```

Garde la fenêtre PowerShell ouverte pendant l’aperçu. `Ctrl+C` arrête le serveur.

- Pour une image de largeur `W` et de hauteur `H`, le centre est
  `((W-1)/2, (H-1)/2)`, y compris entre deux pixels. Une unité complexe vaut
  `max(W, H)/2` pixels sur chaque axe. L’axe réel pointe vers la droite et
  l’axe imaginaire vers le haut.
- Le centre de chaque pixel visible devient un point `z`. On évalue `f(z)`
  et on dépose les quatre composantes RGBA dans la case de sortie la plus
  proche. À égale distance, on choisit la droite ou le bas. La sortie garde
  la largeur et la hauteur d’origine. Avec `i*z`, un pixel à droite du centre
  passe au-dessus du centre, dans le sens antihoraire.
- Les points invalides et hors cadre sont ignorés et comptés. En cas de
  collision, le premier pixel dont l’alpha est non nul gagne, dans l’ordre
  des lignes de haut en bas et de gauche à droite. Les cases vides restent
  transparentes. Un agrandissement peut laisser des trous et la rotation
  d’un rectangle peut rogner une partie de l’image.

`node --test` vérifie le moteur et la géométrie du rendu sur des images
synthétiques.

## V0.1.0 · Moteur mathématique

Le moteur compile une expression en arbre syntaxique (AST), puis évalue la
fonction `f(z)` autant de fois que nécessaire. Il s’exécute localement avec
Node.js 24 et ne requiert aucune dépendance externe.

```powershell
node --test
```

```typescript
import { compileExpression } from "./src/expression/index.ts";

const rotation = compileExpression("i*z");
rotation.evaluate({ re: 2, im: 3 }); // { re: -3, im: 2 }
```

Une expression mal formée déclenche une `ExpressionSyntaxError`. Son attribut
`offset` donne la position à partir de zéro, tandis que le message compte à
partir de un. Une expression valide renvoie `null` si elle est indéfinie ou
si un calcul dépasse la plage numérique au point donné. Le même objet compilé
peut alors servir sur d’autres points.

### Syntaxe

| Élément | Exemple |
| --- | --- |
| Variable et constantes | `z`, `i`, `pi`, `e` |
| Nombres réels | `2`, `0.5`, `1e-3` |
| Opérations | `2*z + 3*i`, `1/z`, `z^2`, `z^3` |
| Fonctions | `exp(z)`, `log(z)`, `sqrt(z)`, `sin(z)`, `cos(z)`, `tan(z)`, `conj(z)`, `abs(z)` |
| Möbius | `mobius(z, a, b, c, d)` avec quatre expressions pour les coefficients |

La multiplication s’écrit avec `*`. Le point sépare les décimales et la virgule
sépare les arguments. Les noms sont sensibles à la casse. Les puissances se
lisent de droite à gauche. Ainsi, `2^3^2` vaut `2^(3^2)`, `-z^2` vaut
`-(z^2)` et `z^-2` vaut `z^(-2)`.

### Conventions mathématiques

- `z = re + i*im`. L’axe imaginaire positif pointe vers le haut dans le plan
  complexe. Le moteur retourne une coordonnée complexe. Le passage aux
  coordonnées pixel et la règle de transport ou d’échantillonnage relèvent
  du rendu V0.1.1.
- L’argument principal appartient à `(-pi, pi]`. Sur l’axe réel négatif,
  le bord supérieur de la coupure est retenu, même si la partie imaginaire
  vaut `-0`. Par exemple, `log(-2) = ln(2) + i*pi` et `sqrt(-4) = 2*i`.
- Une puissance complexe utilise la branche principale du logarithme.
  Les exposants entiers représentables exactement dans la plage des entiers
  sûrs sont traités par produits et réciproques. À zéro, une puissance
  réelle strictement positive vaut zéro. `0^0`, les exposants négatifs et
  les exposants de partie imaginaire non nulle donnent `null` à zéro.
- Möbius calcule `(a*z + b)/(c*z + d)`. Un déterminant `a*d - b*c` nul
  ou un dénominateur nul donne `null`. La tangente détecte ses pôles
  réels si la valeur absolue de l’angle correspond exactement à un multiple
  entier impair de `pi/2` en double précision, dans la plage des entiers sûrs.
  Une valeur réelle proche du pôle peut rester finie.

### Journal des décisions V0.1.0

- **Moteur.** TypeScript modulaire, syntaxe explicite et fonctions autorisées
  par liste fermée. L’analyse est limitée à 2 048 caractères, 256 jetons et
  32 niveaux de récursion syntaxique. L’évaluateur interprète l’AST sans
  exécuter la saisie comme du JavaScript.
- **Précision.** Les composantes utilisent la double précision de JavaScript.
  Les calculs extrêmes et les déterminants proches de zéro peuvent subir
  des arrondis ou des sous-dépassements.
- **Validation.** Tests avec `node --test`. La vérification statique des
  types reste à outiller séparément.
