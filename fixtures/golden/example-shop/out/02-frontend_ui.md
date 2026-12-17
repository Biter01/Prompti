---
task: "frontend_ui"
model: "claude-sonnet-5-5"
depends_on: ["backend_api"]
needs: ["Backend.restapi"]
connections: ["Frontend.LoginButton -> Backend.restapi via HTTP"]
---

# Aufgabe: frontend_ui

## Rahmenbedingungen

- Bereits vorhanden, React 19 mit TypeScript _(aus: Frontend)_

## Umzusetzen

### Frontend — Web-Frontend

- **Programmiersprache:** TypeScript

### Frontend.LoginButton — Login-Button

- **Verhalten:** Wird rot, wenn der User ohne Eingabe klickt
- **Fertig, wenn:** Klick ruft POST /login auf und speichert das JWT
- **Benötigt:** `Backend.restapi`
- **Programmiersprache:** TypeScript _(aus: Frontend)_
- **design:** Primärfarbe aus theme.ts

## Schnittstellen (nicht ändern)

### Backend.restapi — REST-Schnittstelle

- **Rahmenbedingungen:** Bestehende Postgres-Datenbank, Schema siehe db/schema.sql _(aus: Aufgabe backend_api)_
- **Verhalten:**
  POST /login nimmt { email, password } entgegen.
  Bei Erfolg: 200 mit JWT, sonst 401 ohne Details.
- **Programmiersprache:** Python 3.12 mit FastAPI _(aus: Backend)_
- **Sicherheitsanforderungen:** Passwörter nur gehasht speichern (argon2) _(aus: Backend)_

## Verbindungen

- `Frontend.LoginButton` → `Backend.restapi` über **HTTP**: POST /login mit JSON { email, password }, Antwort JWT

## Feldbedeutungen

- **Programmiersprache:** Sprache, in der implementiert wird
- **Sicherheitsanforderungen:** Muss vom Agent zwingend eingehalten werden

## Regeln

- Ändere nur die Komponenten unter „Umzusetzen“.
- Die Komponenten unter „Schnittstellen (nicht ändern)“ sind festgelegt. Wenn sie nicht passen, melde das Problem, statt sie zu ändern.
- Die Aufgabe ist erst erledigt, wenn alle „Fertig, wenn“-Kriterien erfüllt sind.
