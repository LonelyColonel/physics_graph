---
id: newton_lagrange_equivalence
title: Связь ньютоновского и лагранжева описаний
relation_type: equivalence
sources:
- mechanics.newton_second_law
- mechanics.natural_lagrangian
- mechanics.configuration
targets:
- mechanics.euler_lagrange
conditions:
- Идеальные голономные связи и независимые координаты
- Потенциальные активные силы
- Постоянные массы, инерциальная система
---

## Вывод: Ньютон → Лагранж

Пусть \(\mathbf r_a=\mathbf r_a(q,t)\), \(T=\sum_a m_a v_a^2/2\). Умножаем уравнения Ньютона на \(\partial\mathbf r_a/\partial q_i\) и суммируем по частицам. Реакции идеальных связей не дают виртуальной работы:

\[
\sum_a m_a\dot{\mathbf v}_a\cdot\frac{\partial\mathbf r_a}{\partial q_i}=Q_i.
\]

Используем тождества \(\partial\mathbf v_a/\partial\dot q_i=\partial\mathbf r_a/\partial q_i\) и \(\partial\mathbf v_a/\partial q_i=d(\partial\mathbf r_a/\partial q_i)/dt\). Тогда

\[
\frac{d}{dt}\frac{\partial T}{\partial\dot q_i}-\frac{\partial T}{\partial q_i}=\sum_a m_a\dot{\mathbf v}_a\cdot\frac{\partial\mathbf r_a}{\partial q_i}.
\]

Для потенциальных сил \(Q_i=-\partial V/\partial q_i\). Подставляя \(L=T-V\), получаем

\[
\frac{d}{dt}\frac{\partial L}{\partial\dot q_i}-\frac{\partial L}{\partial q_i}=0.
\]

Обратное направление записано отдельным выводом. При наличии связей уравнения определяют движение, но не явно реакции связей.
