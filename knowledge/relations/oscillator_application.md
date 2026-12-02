---
id: oscillator_application
title: Гармонический осциллятор как пример
relation_type: application
sources:
- mechanics.natural_lagrangian
- mechanics.euler_lagrange
- mechanics.hamilton_equations
targets:
- mechanics.oscillator
conditions:
- V=kx²/2, m>0, k>0
---

Выбираем \(L=m\dot x^2/2-kx^2/2\). Тогда \(p=m\dot x\), \(H=p^2/(2m)+kx^2/2\). Уравнения Гамильтона дают \(\dot x=p/m,\dot p=-kx\), откуда \(\ddot x+(k/m)x=0\).
