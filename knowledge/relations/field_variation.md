---
id: field_variation
title: Вариация действия поля
relation_type: derivation
sources:
- field.action
- mechanics.stationary_action
- math.variational_calculus
targets:
- field.euler_lagrange
conditions:
- Вариация поля равна нулю на границе области
- Достаточная гладкость
---

\[
\delta S=\int d^4x\left(\frac{\partial\mathcal L}{\partial\phi}\delta\phi+\frac{\partial\mathcal L}{\partial(\partial_\mu\phi)}\partial_\mu\delta\phi\right).
\]

Интегрируем по частям. Граничный член исчезает, а из произвольности вариации внутри области следует полевое уравнение Эйлера — Лагранжа.
