---
id: hamilton_to_lagrange
title: Обратный переход к уравнениям Лагранжа
relation_type: equivalence
sources:
- mechanics.hamilton_equations
- mechanics.hamiltonian
- mechanics.canonical_momentum
- mechanics.regular_lagrangian
targets:
- mechanics.euler_lagrange
conditions:
- H получен из данного регулярного L преобразованием Лежандра
---

Из канонических уравнений и тождеств преобразования Лежандра следует

\[
\frac{d}{dt}\frac{\partial L}{\partial\dot q_i}=\dot p_i=-\frac{\partial H}{\partial q_i}=\frac{\partial L}{\partial q_i}.
\]

Первое каноническое уравнение обеспечивает связь скорости и импульса.
