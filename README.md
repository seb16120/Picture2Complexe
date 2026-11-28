# Picture2Complexe
Complex image transformation studio with adaptive rendering, localized AI upscaling and GPU acceleration.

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
