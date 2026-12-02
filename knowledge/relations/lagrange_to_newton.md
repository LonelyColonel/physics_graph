---
id: lagrange_to_newton
title: Обратный переход к механике Ньютона
relation_type: equivalence
sources:
- mechanics.euler_lagrange
- mechanics.natural_lagrangian
- mechanics.configuration
targets:
- mechanics.newton_second_law
conditions:
- Свободные частицы в декартовых координатах, без связей
- Постоянные массы и потенциальные силы
---

Для декартовых координат \(\mathbf r_a\), \(L=\sum_a m_a\dot{\mathbf r}_a^2/2-V\), поэтому

\[
\frac{\partial L}{\partial\dot{\mathbf r}_a}=m_a\dot{\mathbf r}_a,\qquad \frac{\partial L}{\partial\mathbf r_a}=-\nabla_a V.
\]

Уравнения Эйлера — Лагранжа дают \(m_a\ddot{\mathbf r}_a=-\nabla_a V=\mathbf F_a\). В случае идеальных связей необходимо восстановить реакции отдельно.
