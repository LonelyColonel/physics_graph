---
id: newton_to_momentum_theorem
title: Из второго закона Ньютона следует теорема об изменении импульса
relation_type: derivation
sources:
  - mechanics.newton_second_law
  - mechanics.momentum
targets:
  - mechanics.momentum_theorem
conditions:
  - Инерциальная система отсчёта
  - Материальная точка
---

## Вывод

Из определения импульса для материальной точки постоянной массы:

\[
\mathbf p=m\mathbf v.
\]

Дифференцируем по времени:

\[
\frac{d\mathbf p}{dt}
=
m\frac{d\mathbf v}{dt}
=
m\mathbf a.
\]

По второму закону Ньютона:

\[
\mathbf F=m\mathbf a.
\]

Следовательно,

\[
\frac{d\mathbf p}{dt}=\mathbf F.
\]

Интегрируя по времени от \(t_1\) до \(t_2\), получаем:

\[
\mathbf p(t_2)-\mathbf p(t_1)
=
\int_{t_1}^{t_2}\mathbf F(t)\,dt.
\]

Это и есть теорема об изменении импульса.

## Комментарий

Здесь использована форма второго закона Ньютона для постоянной массы. В более общей постановке соотношение \(d\mathbf p/dt=\mathbf F\) берётся непосредственно как импульсная форма закона.
