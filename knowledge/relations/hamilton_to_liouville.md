---
id: hamilton_to_liouville
title: Гамильтонов поток и уравнение Лиувилля
relation_type: derivation
sources:
- mechanics.hamilton_equations
- mechanics.poisson_bracket
- mechanics.phase_space
targets:
- stat.liouville
conditions:
- Сохраняющий число систем ансамбль
- Гладкий гамильтониан и плотность
---

Уравнение непрерывности в фазовом пространстве имеет вид \(\partial_t\rho+\nabla_{q,p}\cdot(\rho\dot z)=0\), где \(z=(q,p)\). Для гамильтонова потока

\[
\nabla_{q,p}\cdot\dot z=\sum_i(H_{q_ip_i}-H_{p_iq_i})=0.
\]

Подстановка канонических уравнений в оставшийся конвективный член даёт \(\partial_t\rho+\{\rho,H\}=0\).
