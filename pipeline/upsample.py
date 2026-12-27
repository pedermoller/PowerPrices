"""Gennemsnitsbevarende opsampling med "maximum smoothness"-spline.

Implementerer metoden i Benth, Koekebakker & Ollmar (2007): "Extracting and
applying smooth forward curves from average-based commodity contracts with
seasonal variation" (afsnit 3.2). Kurven f(t) = s(t) + eps(t), hvor eps er en
4.-grads polynomiel spline der minimerer  int eps''(t)^2 dt  under bibetingelser:

  * eps, eps' og eps'' er kontinuerte i knudepunkterne        (3.3)-(3.5)
  * eps'(t_n) = 0  (vandret i højre ende)                       (3.6)
  * gennemsnittet af f over hvert interval = observeret værdi    (3.7)

Her er "kontrakterne" ikke-overlappende timer, og vi opdeler hver time i
`sub` lige store delintervaller (fx 4 kvarterer). Gennemsnittet af
delintervallerne er pr. konstruktion præcis lig timens værdi.

Vi parametriserer hvert polynomium lokalt, eps_j(u) = a u^4 + b u^3 + c u^2 + d u + e
med u = t - t_j i [0, 1] (tid målt i intervallængder). Det er matematisk
ækvivalent med artiklens globale parametrisering men numerisk langt bedre
konditioneret. Med Delta = 1 bliver blokken h_j i artiklens H-matrix
    [[144/5, 18, 8], [18, 12, 6], [8, 6, 4]]  for (a, b, c).
KKT-systemet (3.9)  [2H A^T; A 0][x; lambda] = [0; b]  løses som sparse system.
"""
from __future__ import annotations

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

_HBLOCK = np.array([[144 / 5, 18, 8], [18, 12, 6], [8, 6, 4]], dtype=float)


def _solve_coeffs(F: np.ndarray, prior_mean: np.ndarray | None = None) -> np.ndarray:
    """Returnér (n, 5) koefficienter [a, b, c, d, e] for eps på hvert interval."""
    F = np.asarray(F, dtype=float)
    n = len(F)
    target = F - (prior_mean if prior_mean is not None else 0.0)
    nx = 5 * n
    rows, cols, vals, rhs = [], [], [], []
    r = 0

    def add(row, col, val):
        rows.append(row); cols.append(col); vals.append(val)

    # (3.3)-(3.5): kontinuitet af eps, eps', eps'' i u=1 for j og u=0 for j+1
    for j in range(n - 1):
        a, b, c, d, e = (5 * j + k for k in range(5))
        a2, b2, c2, d2, e2 = (5 * (j + 1) + k for k in range(5))
        for col, v in ((a, 1), (b, 1), (c, 1), (d, 1), (e, 1), (e2, -1)):
            add(r, col, v)
        rhs.append(0.0); r += 1
        for col, v in ((a, 4), (b, 3), (c, 2), (d, 1), (d2, -1)):
            add(r, col, v)
        rhs.append(0.0); r += 1
        for col, v in ((a, 12), (b, 6), (c, 2), (c2, -2)):
            add(r, col, v)
        rhs.append(0.0); r += 1
    # (3.6): eps'(t_n) = 0
    j = n - 1
    for k, v in enumerate((4, 3, 2, 1)):
        add(r, 5 * j + k, v)
    rhs.append(0.0); r += 1
    # (3.7): int_0^1 eps_j(u) du = a/5 + b/4 + c/3 + d/2 + e = F_j - mean(s)
    for j in range(n):
        for k, v in enumerate((1 / 5, 1 / 4, 1 / 3, 1 / 2, 1)):
            add(r, 5 * j + k, v)
        rhs.append(target[j]); r += 1

    A = sp.csr_matrix((vals, (rows, cols)), shape=(r, nx))
    # 2H som blokdiagonal (kun a, b, c indgår)
    hb = np.zeros((5, 5)); hb[:3, :3] = 2 * _HBLOCK
    H2 = sp.block_diag([sp.csr_matrix(hb)] * n, format="csr")
    K = sp.bmat([[H2, A.T], [A, None]], format="csc")
    sol = spla.spsolve(K, np.concatenate([np.zeros(nx), rhs]))
    return sol[:nx].reshape(n, 5)


def _poly_integral(coef: np.ndarray, u0: float, u1: float) -> np.ndarray:
    """int_{u0}^{u1} eps_j(u) du for alle j (coef: (n,5))."""
    a, b, c, d, e = coef.T
    P = lambda u: a * u**5 / 5 + b * u**4 / 4 + c * u**3 / 3 + d * u**2 / 2 + e * u
    return P(u1) - P(u0)


def upsample(F: np.ndarray, sub: int = 4, chunk: int = 24 * 92) -> np.ndarray:
    """Opsampl en serie af intervalgennemsnit (fx timeværdier) til `sub` delintervaller.

    Returnerer et array af længde len(F)*sub med delintervallernes gennemsnit;
    for hvert oprindeligt interval er middelværdien af dets delintervaller = F.
    Lange serier løses i blokke (`chunk` intervaller) for at begrænse
    systemstørrelsen; blokkene overlapper med 48 intervaller som kasseres, så
    der ikke opstår kunstige knæk ved blokgrænserne.
    """
    F = np.asarray(F, dtype=float)
    n = len(F)
    out = np.empty(n * sub)
    pad = 48
    start = 0
    while start < n:
        stop = min(start + chunk, n)
        lo, hi = max(0, start - pad), min(n, stop + pad)
        coef = _solve_coeffs(F[lo:hi])
        parts = [_poly_integral(coef, k / sub, (k + 1) / sub) * sub for k in range(sub)]
        block = np.stack(parts, axis=1)  # (m, sub)
        out[start * sub:stop * sub] = block[start - lo:stop - lo].ravel()
        start = stop
    return out


if __name__ == "__main__":
    # Hurtig selvtest: gennemsnit bevares og kurven er glat
    rng = np.random.default_rng(0)
    t = np.arange(24 * 10)
    F = 3000 + 600 * np.sin(2 * np.pi * (t - 6) / 24) + rng.normal(0, 30, len(t))
    q = upsample(F, 4, chunk=100)
    err = np.abs(q.reshape(-1, 4).mean(axis=1) - F).max()
    print(f"max afvigelse i timegennemsnit: {err:.2e}")
    print("første 8 kvarterer:", np.round(q[:8], 1), "timer:", np.round(F[:2], 1))
