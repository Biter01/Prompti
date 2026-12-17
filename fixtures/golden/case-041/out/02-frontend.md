---
task: "frontend"
model: "m-small"
depends_on: ["backend"]
needs: ["Backend.api"]
---

# Aufgabe: frontend

## Rahmenbedingungen

- React _(aus: Frontend)_

## Umzusetzen

### Frontend — Web-Frontend

### Frontend.Button — Button

- **Fertig, wenn:** klickbar
- **Benötigt:** `Backend.api`

## Schnittstellen (nicht ändern)

### Backend.api — API

- **Rahmenbedingungen:** Postgres _(aus: Aufgabe backend)_
- **Verhalten:** POST /login
- **Sprache:** Python _(aus: Backend)_

## Feldbedeutungen

- **Sprache:** Implementierungssprache

## Regeln

- Ändere nur die Komponenten unter „Umzusetzen“.
- Die Komponenten unter „Schnittstellen (nicht ändern)“ sind festgelegt. Wenn sie nicht passen, melde das Problem, statt sie zu ändern.
- Die Aufgabe ist erst erledigt, wenn alle „Fertig, wenn“-Kriterien erfüllt sind.
