---
id: lagrange_to_noether
title: Вывод теоремы Нётер
relation_type: derivation
sources:
- mechanics.euler_lagrange
- mechanics.canonical_momentum
targets:
- mechanics.noether
conditions:
- Вариация при фиксированном времени
- Симметрия действия с граничным членом B
---

Варьируем лагранжиан:

\[
\frac{\delta L}{\varepsilon}=\sum_i\left(\frac{\partial L}{\partial q_i}\xi_i+p_i\dot\xi_i\right).
\]

Вдоль решения \(\partial L/\partial q_i=\dot p_i\), поэтому правая часть равна \(d(\sum_i p_i\xi_i)/dt\). По условию симметрии она же равна \(dB/dt\). Следовательно,

\[
\frac{d}{dt}\left(\sum_i p_i\xi_i-B\right)=0.
\]
