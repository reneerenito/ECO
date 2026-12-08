"""Genera referencias.json para estadistica.test.ts.

Uso (desde supabase/functions/auditoria/):
  ~/.cache/eco-auditoria-venv/bin/python pruebas/generar_referencias.py > pruebas/referencias.json

Los valores binomiales son exactos (Fraction + Decimal); scipy se usa como verificacion cruzada.
"""
import json
import sys
from decimal import Decimal, getcontext
from fractions import Fraction
from math import comb

import numpy as np
from scipy.special import gammaln
from scipy.stats import binom
from statsmodels.stats.multitest import multipletests

getcontext().prec = 80


def ln_exacto(fr):
    if fr == 0:
        return float("-inf")
    return float(Decimal(fr.numerator).ln() - Decimal(fr.denominator).ln())


def cola_exacta(k, n, p):
    pf = Fraction(p).limit_denominator(10**60) if p < 1e-3 else Fraction(p)
    total = Fraction(0)
    for i in range(k, n + 1):
        total += comb(n, i) * pf**i * (1 - pf) ** (n - i)
    return total


p0s = [1e-25, 1.65e-21, 1e-15, 1e-9, 1e-6, 1e-3, 0.01, 0.1, 0.3, 0.5]
ns = [1, 2, 3, 5, 10, 20, 30, 50]
binomial = []
for p in p0s:
    for n in ns:
        ks = sorted({0, 1, 2, n // 2, n - 1, n, n + 1})
        for k in ks:
            if k < 0 or k > n + 1:
                continue
            ex = ln_exacto(cola_exacta(k, n, p)) if k <= n else float("-inf")
            sp = float(binom.logsf(k - 1, n, p)) if 1 <= k <= n else None
            if sp is not None and np.isfinite(ex) and np.isfinite(sp) and abs(ex) > 1e-6:
                assert abs(ex - sp) <= 1e-7 * abs(ex), (k, n, p, ex, sp)
            binomial.append({"k": k, "n": n, "p": p, "log_cola": None if ex == float("-inf") else ex})

gamma = []
for x in [0.1, 0.5, 1, 1.5, 2, 3, 5, 10.5, 25, 51, 100, 171, 500, 1000.5]:
    gamma.append({"x": x, "lgamma": float(gammaln(x))})

familias_p = [
    [1e-21, 0.5, 0.02, 0.2, 1.0],
    [0.01, 0.01, 0.01, 0.04, 0.5, 1.0, 1.0],
    [1e-30, 1e-30, 1.0, 1.0, 1.0, 1.0],
    [0.5, 0.5, 0.5],
    [1.0],
    [0.003, 0.0001, 0.2, 0.04, 0.049, 0.05, 0.9, 0.0001],
]
holm = []
for fam in familias_p:
    aj = multipletests(fam, alpha=0.05, method="holm")[1]
    holm.append({"p": fam, "log_p": [float(np.log(x)) for x in fam],
                 "log_p_ajustado": [float(np.log(x)) for x in aj]})

json.dump({"binomial": binomial, "gammaln": gamma, "holm": holm}, sys.stdout, indent=1, allow_nan=False)
sys.stdout.write("\n")
