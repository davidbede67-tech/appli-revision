/*
  Format : "Matière": { "Chapitre": [ { q: "Question", a: "Réponse" }, ... ] }
  Pour ajouter du contenu : copie un bloc, change les textes, enregistre, puis recharge l'app.
  Les nouveaux chapitres et cartes s'ajoutent tout seuls, sans doublons.
*/
const DEFAULT_PACKS = {
  "Maths": {
    "Dérivation et Primitives": [
      { q: "Dérivée de x²", a: "2x" },
      { q: "Dérivée de xⁿ", a: "n·xⁿ⁻¹" },
      { q: "Dérivée de 1/x (x ≠ 0)", a: "-1/x²" },
      { q: "Dérivée de √x (x > 0)", a: "1/(2√x)" },
      { q: "Dérivée de ln(x) (x > 0)", a: "1/x" },
      { q: "Dérivée de e^(kx)", a: "k·e^(kx)" },
      { q: "Dérivée de sin(x)", a: "cos(x)" },
      { q: "Dérivée de cos(x)", a: "-sin(x)" },
      { q: "Dérivée d'un produit (u·v)'", a: "u'v + uv'" },
      { q: "Dérivée d'un quotient (u/v)'", a: "(u'v - uv') / v²" },
      { q: "Dérivée d'une composée u(v(x))", a: "v'(x) · u'(v(x))" },
      { q: "Primitive de cos(x)", a: "sin(x)" },
      { q: "Primitive de sin(x)", a: "-cos(x)" },
      { q: "Primitive de 1/x (x > 0)", a: "ln(x)" },
      { q: "Primitive de xⁿ (n ≠ -1)", a: "xⁿ⁺¹ / (n+1)" }
    ],
    "Nombres Complexes": [
      { q: "Valeur de i²", a: "-1" },
      { q: "Module de z = a + ib", a: "√(a² + b²)" },
      { q: "Conjugué de z = a + ib", a: "a - ib" },
      { q: "Valeur de z · z̄", a: "a² + b² = |z|²" },
      { q: "Forme exponentielle d'un complexe", a: "z = r·e^(iθ)" },
      { q: "Formule d'Euler", a: "e^(iθ) = cos θ + i sin θ" },
      { q: "Module d'un produit |z₁·z₂|", a: "|z₁| · |z₂|" },
      { q: "Argument d'un produit arg(z₁·z₂)", a: "arg(z₁) + arg(z₂)" },
      { q: "Formule de Moivre", a: "(cos θ + i sin θ)ⁿ = cos(nθ) + i sin(nθ)" }
    ],
    "Limites": [
      { q: "Limite de (1/x) quand x tend vers +∞", a: "0" },
      { q: "Limite de sin(x)/x quand x tend vers 0", a: "1" },
      { q: "Limite de (eˣ - 1)/x quand x tend vers 0", a: "1" },
      { q: "Limite de ln(1+x)/x quand x tend vers 0", a: "1" },
      { q: "Limite de ln(x)/x quand x tend vers +∞", a: "0" },
      { q: "Limite de eˣ/xⁿ quand x tend vers +∞", a: "+∞" },
      { q: "Limite de x·eˣ quand x tend vers -∞", a: "0" }
    ],
    "Suites numériques": [
      { q: "Terme général d'une suite arithmétique (raison r)", a: "uₙ = u₀ + n·r" },
      { q: "Terme général d'une suite géométrique (raison q)", a: "uₙ = u₀ · qⁿ" },
      { q: "Somme 1 + q + q² + … + qⁿ (q ≠ 1)", a: "(1 - qⁿ⁺¹) / (1 - q)" },
      { q: "Somme des n premiers entiers 1 + 2 + … + n", a: "n(n+1)/2" },
      { q: "Une suite géométrique converge vers 0 quand…", a: "|q| < 1" },
      { q: "Une suite croissante et majorée est…", a: "convergente" }
    ],
    "Trigonométrie": [
      { q: "Relation fondamentale", a: "cos²(x) + sin²(x) = 1" },
      { q: "sin(2a)", a: "2·sin(a)·cos(a)" },
      { q: "cos(2a)", a: "cos²(a) - sin²(a)" },
      { q: "cos(a + b)", a: "cos a·cos b - sin a·sin b" },
      { q: "sin(a + b)", a: "sin a·cos b + cos a·sin b" },
      { q: "Valeur de cos(π/3)", a: "1/2" },
      { q: "Valeur de sin(π/6)", a: "1/2" }
    ]
  },

  "Physique-Chimie": {
    "Ondes mécaniques": [
      { q: "Relation entre célérité v, longueur d'onde λ et période T", a: "v = λ / T" },
      { q: "Relation entre fréquence f et période T", a: "f = 1 / T" },
      { q: "Une onde mécanique transporte…", a: "de l'énergie, sans transport de matière" }
    ],
    "Mécanique": [
      { q: "Deuxième loi de Newton", a: "ΣF = m·a" },
      { q: "Poids d'un objet", a: "P = m·g" },
      { q: "Énergie cinétique", a: "Ec = ½·m·v²" },
      { q: "Énergie potentielle de pesanteur", a: "Ep = m·g·h" }
    ],
    "Électricité": [
      { q: "Loi d'Ohm", a: "U = R·I" },
      { q: "Puissance électrique", a: "P = U·I" },
      { q: "Énergie électrique", a: "E = P·t" }
    ],
    "Chimie": [
      { q: "Quantité de matière à partir de la masse", a: "n = m / M" },
      { q: "Concentration molaire", a: "c = n / V" },
      { q: "Définition du pH", a: "pH = -log[H₃O⁺]" }
    ]
  },

  "Français": {
    "Figures de style": [
      { q: "Comparaison", a: "Rapprochement avec un outil de comparaison (comme, tel, semblable à)" },
      { q: "Métaphore", a: "Comparaison sans outil de comparaison" },
      { q: "Hyperbole", a: "Exagération pour frapper l'esprit" },
      { q: "Litote", a: "Dire peu pour suggérer beaucoup" },
      { q: "Antithèse", a: "Opposition de deux idées proches dans la phrase" },
      { q: "Oxymore", a: "Deux mots contradictoires associés" },
      { q: "Personnification", a: "Donner des traits humains à un objet ou une idée" }
    ]
  },

  "Anglais": {
    "Grammaire de base": [
      { q: "Formation du present perfect", a: "have / has + participe passé" },
      { q: "Formation du present continuous", a: "am / is / are + verbe en -ing" },
      { q: "Formation du prétérit des verbes réguliers", a: "verbe + -ed" },
      { q: "Futur avec will", a: "will + verbe à l'infinitif sans to" }
    ],
    "Verbes irréguliers": [
      { q: "go (prétérit, participe passé)", a: "went, gone" },
      { q: "see (prétérit, participe passé)", a: "saw, seen" },
      { q: "take (prétérit, participe passé)", a: "took, taken" },
      { q: "write (prétérit, participe passé)", a: "wrote, written" },
      { q: "buy (prétérit, participe passé)", a: "bought, bought" },
      { q: "know (prétérit, participe passé)", a: "knew, known" }
    ]
  }
};