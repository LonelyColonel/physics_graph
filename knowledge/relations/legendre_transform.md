---
id: legendre_transform
title: Преобразование Лежандра
relation_type: construction
sources:
- mechanics.lagrangian
- mechanics.canonical_momentum
- mechanics.regular_lagrangian
targets:
- mechanics.hamiltonian
- mechanics.phase_space
conditions:
- Локальная обратимость отображения скоростей в импульсы
---

По теореме об обратной функции выражаем скорости через \((q,p,t)\). Определяем

\[
H=\sum_i p_i\dot q_i-L.
\]

Дифференцируя и сокращая слагаемые с \(d\dot q_i\), получаем

\[
dH=\sum_i\left(\dot q_i\,dp_i-\frac{\partial L}{\partial q_i}\,dq_i\right)-\frac{\partial L}{\partial t}\,dt.
\]

Таким образом, естественными аргументами \(H\) становятся канонические координаты и импульсы.
