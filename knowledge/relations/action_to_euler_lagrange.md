---
id: action_to_euler_lagrange
title: Вывод уравнений Эйлера — Лагранжа из принципа стационарности действия
relation_type: derivation
sources:
  - mechanics.action
  - mechanics.stationary_action
  - math.variational_calculus
targets:
  - mechanics.euler_lagrange
conditions:
  - Лагранжиан достаточно гладкий
  - Вариации координат на концах интервала равны нулю
  - Обобщённые координаты независимы
---

## Шаг 1. Записываем действие

\[
S[q]=\int_{t_1}^{t_2}L(q,\dot q,t)\,dt.
\]

Рассмотрим малую вариацию траектории:

\[
q_i(t)\rightarrow q_i(t)+\varepsilon\eta_i(t),
\]

где \(\eta_i(t_1)=\eta_i(t_2)=0\).

## Шаг 2. Вычисляем первую вариацию

\[
\delta S =
\int_{t_1}^{t_2}
\sum_i
\left(
\frac{\partial L}{\partial q_i}\delta q_i+
\frac{\partial L}{\partial \dot q_i}
\delta\dot q_i
\right)dt.
\]

Поскольку \(\delta\dot q_i=d(\delta q_i)/dt\), получаем

\[
\delta S =
\sum_i\int_{t_1}^{t_2}
\left(
\frac{\partial L}{\partial q_i}\delta q_i+
\frac{\partial L}{\partial \dot q_i}
\frac{d}{dt}\delta q_i
\right)dt.
\]

## Шаг 3. Интегрируем по частям

Для второго слагаемого:

\[
\int_{t_1}^{t_2}
\frac{\partial L}{\partial \dot q_i}
\frac{d}{dt}\delta q_i\,dt
=
\left[
\frac{\partial L}{\partial \dot q_i}\delta q_i
\right]_{t_1}^{t_2}
-
\int_{t_1}^{t_2}
\frac{d}{dt}
\left(\frac{\partial L}{\partial \dot q_i}\right)
\delta q_i\,dt.
\]

Граничный член равен нулю из-за фиксированных концов траектории.

## Шаг 4. Собираем выражение

\[
\delta S =
\sum_i\int_{t_1}^{t_2}
\left[
\frac{\partial L}{\partial q_i}
-
\frac{d}{dt}
\left(\frac{\partial L}{\partial \dot q_i}\right)
\right]\delta q_i\,dt.
\]

## Шаг 5. Используем произвольность вариаций

По принципу стационарности действия \(\delta S=0\). Поскольку вариации \(\delta q_i\) независимы и произвольны внутри интервала, коэффициенты при них должны обращаться в ноль:

\[
\boxed{
\frac{d}{dt}\frac{\partial L}{\partial \dot q_i}
-
\frac{\partial L}{\partial q_i}=0
}
\]

Получаем уравнения Эйлера — Лагранжа.

## Что важно не потерять

Это вывод уравнений движения из вариационного принципа, а не доказательство самого принципа стационарности действия. Последний выступает физическим постулатом в данной формулировке механики.
