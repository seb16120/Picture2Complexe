# Avancement de Picture2Complexe

## Versions publiées

| Version | Contenu | Référence |
| --- | --- | --- |
| V0.1.0 | Moteur mathématique des fonctions complexes | [eff865a](https://github.com/seb16120/Picture2Complexe/commit/eff865aa76d2c4392a9b11614adc02871a4d18f3) |
| V0.1.1 | Import local et premier transport direct de pixels | [2c87d21](https://github.com/seb16120/Picture2Complexe/commit/2c87d21accd4c97849445fc9114fe6f9bdabcba5) |
| V0.1.2 | Zoom, déplacement et synchronisation des aperçus | [e07009e](https://github.com/seb16120/Picture2Complexe/commit/e07009e9c0f747570d6312dc5734fb287f79b62e) |

La V0.1.2 est la dernière version validée par le porteur du projet. Ses 30 tests automatisés passent.

## Versions préparées localement

| Version | Contenu | Commit local | Tests réussis |
| --- | --- | --- | --- |
| V0.1.3 | Export PNG aux dimensions du rendu, avec transparence | `68aa707` | 32 |
| V0.1.4 | Comparateur source et résultat avec séparateur mobile et vue commune | `02874a5` | 34 |
| V0.1.5 | Composition de fonctions numérotées et affichage de la formule | `dd13b2c` | 41 |
| V0.1.6 | Réorganisation de la chaîne à la souris et au clavier | `a25f364` | 43 |
| V0.1.7 | Occurrences répétées et coefficients de Möbius indépendants | `3e8bdaf` | 49 |
| V0.1.8 | Annulation et rétablissement des réglages de composition | `1c9e63a` | 54 |
| V0.1.9 | Stabilisation des coupures, des pôles, des superpositions et de l’historique | `1485e78` | 58 |
| V0.2.0 | Estimation du jacobien et de la demande de résolution locale | `9e9e76e` | 79 |

Chrome a aussi vérifié l’interaction avec le comparateur, la composition,
l’historique et le téléchargement PNG. La V0.2.0 ajoute une mesure dans
le moteur. L’aperçu et l’export utilisent toujours le transport direct.

## Prochaine décision

Pour la V0.2.1, valider le périmètre de l’interpolation classique. La
proposition est de commencer par les transformations à inverse explicite,
en gardant le transport direct pour les expressions libres et les fonctions
non injectives. Le maillage adaptatif pourra être traité séparément.

Les images sont traitées sur l’appareil. Le rendu V0.1 utilise un cadre fixe
et la navigation agit sur l’affichage.
